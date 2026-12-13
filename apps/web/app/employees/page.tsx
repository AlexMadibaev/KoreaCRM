'use client';

import { TypedInput } from '@koreacrm/ui';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { SearchCaption } from '../../components/search-caption';
import { CatalogShell } from '../../components/catalog-shell';
import { EmployeeRewardPercent } from '../../components/employee-reward-percent';
import { EmployeeActivity } from '../../components/employee-activity';
import { EmployeePosCodesCard, type EmployeePosCodes } from '../../components/employee-pos-codes';
import { PosBadgeConfirmation } from '../../components/pos-badge-confirmation';
import { changePosBadge, showPosBadge, type PosBadgeAction } from '../../lib/pos-badge-actions';
import { api, queryString, type Page } from '../../lib/api';
import { revealSection } from '../../lib/reveal';

type Me = { userId: string; role: string; permissions: string[]; allStores: boolean; storeIds: string[] };
type Store = { id: string; name: string; code: string };
type Role = { id: string; code: string; name: string; system: boolean; permissions: { permission: { code: string } }[] };
type Employee = { id: string; name: string; login: string; active: boolean; allStores: boolean; primaryStoreId: string | null; rewardPercent: string; createdAt: string; roleId: string; role: Role; stores: { storeId: string }[] };
type EmployeeDraft = { id?: string; name: string; login: string; password: string; pin: string; roleId: string; allStores: boolean; storeIds: string[]; primaryStoreId: string; rewardPercent: string; active: boolean };
type RoleDraft = { id?: string; code: string; name: string; permissions: string[] };
type DeleteTarget = { kind: 'employee' | 'role'; id: string; name: string };
type BadgeView = { employee: Employee; codes: EmployeePosCodes | null; hasCodes: boolean };
const roleLabel: Record<string, string> = { SUPERUSER: 'Суперпользователь', OWNER: 'Владелец', DIRECTOR: 'Директор', MANAGER: 'Менеджер', ADMIN: 'Администратор', ACCOUNTANT: 'Бухгалтер', WAREHOUSE: 'Кладовщик', CASHIER: 'Кассир', SELLER: 'Продавец' };
const emptyEmployee = (roleId = '', storeId = ''): EmployeeDraft => ({ name: '', login: '', password: '', pin: '', roleId, allStores: false, storeIds: storeId ? [storeId] : [], primaryStoreId: storeId, rewardPercent: '', active: true });
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Не удалось выполнить действие';
const staffRoleTitle: Record<string, string> = { OWNER: 'Владельцев', SUPERUSER: 'Суперпользователей', ADMIN: 'Администраторов', MANAGER: 'Управляющих', CASHIER: 'Кассиров', WAREHOUSE: 'Кладовщиков', ACCOUNTANT: 'Бухгалтеров' };
const roleCodes = (role: Role) => role.permissions.map(item => item.permission.code);
const roleDisplay = (role: Role) => role.name !== role.code ? role.name : roleLabel[role.code] ?? role.name;
const permissionAreas: Record<string, string> = { stores: 'Магазины', products: 'Товары', brands: 'Бренды', categories: 'Категории', inventory: 'Остатки и инвентаризация', sales: 'Продажи', customers: 'Клиенты', employees: 'Сотрудники', suppliers: 'Поставщики', purchases: 'Закупки', transfers: 'Перемещения', finance: 'Финансы', reports: 'Отчёты', settings: 'Настройки', giftcards: 'Гифт-карты' };
const permissionActions: Record<string, string> = { view: 'просмотр', create: 'создание', edit: 'изменение', archive: 'архивирование', return: 'возврат', adjust: 'корректировка', start: 'начало', count: 'подсчёт', complete: 'завершение', cancel: 'отмена', submit: 'отправка', receive: 'приёмка', request: 'запрос', approve: 'согласование', send: 'отправка', cash: 'кассовые операции', cash_view: 'просмотр кассы', supplier_pay: 'оплата поставщикам', customer_pay: 'оплата клиентов' };
const permissionTitle = (code: string) => { const [area = '', ...rest] = code.split('.'); const action = rest.join('.'); return `${permissionAreas[area] ?? area}: ${permissionActions[action] ?? (action === 'discount.edit' ? 'персональная скидка' : action === 'discount.manual' ? 'ручная скидка на кассе' : action === 'discount.unlimited' ? 'скидка без лимита' : action === 'manage' ? 'выпуск и блокировка' : action)}`; };

export default function EmployeesPage() {
  const [me, setMe] = useState<Me | null>(null);
  const [stores, setStores] = useState<Store[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [permissionCodes, setPermissionCodes] = useState<string[]>([]);
  const [employees, setEmployees] = useState<Page<Employee> | null>(null);
  const [tab, setTab] = useState<'employees' | 'roles'>('employees');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [employeeDraft, setEmployeeDraft] = useState<EmployeeDraft | null>(null);
  const [activityEmployee, setActivityEmployee] = useState<{ id: string; name: string } | null>(null);
  const [badgeView, setBadgeView] = useState<BadgeView | null>(null);
  const [badgeAction, setBadgeAction] = useState<{ employee: Employee; action: PosBadgeAction } | null>(null);
  const badgeRequestBusy = useRef(false);
  const [roleDraft, setRoleDraft] = useState<RoleDraft | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const can = (permission: string) => me?.permissions.includes(permission) ?? false;
  const canManagePosCodes = (employee: Employee) => can('employees.edit') && roleCodes(employee.role).every(code => me?.permissions.includes(code)) && (me?.allStores || !employee.allStores && employee.stores.length > 0 && employee.stores.every(item => me?.storeIds.includes(item.storeId)));
  const assignableRoles = roles.filter(role => (role.code !== 'SUPERUSER' || me?.role === 'SUPERUSER') && roleCodes(role).every(code => me?.permissions.includes(code)));

  const refreshOptions = useCallback(async () => {
    const [profile, locations, availableRoles, availablePermissions] = await Promise.all([
      api<Me>('/auth/me'), api<Store[]>('/stores'), api<Role[]>('/roles'), api<{ code: string }[]>('/roles/permissions'),
    ]);
    setMe(profile); setStores(locations); setRoles(availableRoles); setPermissionCodes(availablePermissions.map(item => item.code));
  }, []);
  useEffect(() => { refreshOptions().catch(caught => setError(errorText(caught))); }, [refreshOptions]);
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      setLoading(true);
      api<Page<Employee>>(`/employees?${queryString({ search: search.trim(), page, limit: 20 })}`).then(result => { if (active) setEmployees(result); }).catch(caught => { if (active) setError(errorText(caught)); }).finally(() => { if (active) setLoading(false); });
    }, search ? 250 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [search, page, notice]);

  const editEmployee = (employee: Employee) => { setError(''); setBadgeView(null); setActivityEmployee(null); setEmployeeDraft({ id: employee.id, name: employee.name, login: employee.login, password: '', pin: '', roleId: employee.roleId, allStores: employee.allStores, storeIds: employee.stores.map(item => item.storeId), primaryStoreId: employee.primaryStoreId ?? '', rewardPercent: employee.rewardPercent, active: employee.active }); setTab('employees'); revealSection('employee-editor'); };
  const toggleStore = (id: string) => setEmployeeDraft(current => { if (!current) return current; const storeIds = current.storeIds.includes(id) ? current.storeIds.filter(value => value !== id) : [...current.storeIds, id]; return { ...current, storeIds, primaryStoreId: storeIds.includes(current.primaryStoreId) ? current.primaryStoreId : storeIds[0] ?? '' }; });
  async function saveEmployee(event: FormEvent) {
    event.preventDefault();
    if (!employeeDraft) return;
    setError(''); setNotice(''); setBusy(true);
    try {
      const { id, ...draft } = employeeDraft;
      const body = { rewardPercent: draft.rewardPercent === '' ? (roles.find(role => role.id === draft.roleId)?.code === 'MANAGER' ? '3' : '0') : draft.rewardPercent, name: draft.name.trim(), login: draft.login.trim(), roleId: draft.roleId, allStores: draft.allStores, storeIds: draft.allStores ? [] : draft.storeIds, primaryStoreId: draft.primaryStoreId || null, ...(draft.password ? { password: draft.password } : {}), ...(draft.pin ? { pin: draft.pin } : {}), ...(id ? { active: draft.active } : {}) };
      await api<Employee>(id ? `/employees/${id}` : '/employees', { method: id ? 'PATCH' : 'POST', body: JSON.stringify(body) });
      setEmployeeDraft(null); setNotice(id ? 'Данные сотрудника сохранены' : 'Сотрудник создан'); setPage(1);
    } catch (caught) { setError(errorText(caught)); }
    finally { setBusy(false); }
  }
  async function showPosCodes(employee: Employee) {
    if (busy || badgeRequestBusy.current) return;
    badgeRequestBusy.current = true;
    setError(''); setNotice(''); setBusy(true); setBadgeView(null);
    try {
      const result = await showPosBadge(api, `/employees/${employee.id}/pos-codes`);
      setEmployeeDraft(null); setActivityEmployee(null);
      setBadgeView({ employee, codes: result.available ? result : null, hasCodes: result.available || result.hasCodes });
      revealSection('employee-pos-codes');
    } catch (caught) { setError(errorText(caught)); }
    finally { badgeRequestBusy.current = false; setBusy(false); }
  }
  async function confirmBadgeChange() {
    if (!badgeAction || busy || badgeRequestBusy.current) return;
    const { employee, action } = badgeAction;
    badgeRequestBusy.current = true;
    setError(''); setNotice(''); setBusy(true);
    setBadgeView(current => current?.employee.id === employee.id ? null : current);
    try {
      const result = await changePosBadge(api, `/employees/${employee.id}/pos-codes`, action, true);
      setEmployeeDraft(null); setActivityEmployee(null);
      setBadgeView({ employee, codes: result.revoked ? null : result.codes, hasCodes: !result.revoked });
      setNotice(result.revoked ? `Коды входа для ${employee.name} отключены` : action === 'replace' ? `Бейдж для ${employee.name} заменён. Раздайте новый PDF вместо прежнего.` : `Действующий бейдж для ${employee.name} готов`);
      revealSection('employee-pos-codes');
    } catch (caught) { setError(`${errorText(caught)} Перед повторным изменением нажмите «Показать бейдж» и проверьте текущие коды.`); }
    finally { badgeRequestBusy.current = false; setBadgeAction(null); setBusy(false); }
  }
  async function saveRole(event: FormEvent) {
    event.preventDefault();
    if (!roleDraft) return;
    setError(''); setNotice(''); setBusy(true);
    try {
      const { id, ...draft } = roleDraft;
      await api<Role>(id ? `/roles/${id}` : '/roles', { method: id ? 'PATCH' : 'POST', body: JSON.stringify({ ...draft, code: draft.code.trim().toUpperCase(), name: draft.name.trim() }) });
      await refreshOptions(); setRoleDraft(null); setNotice(id ? 'Роль сохранена' : 'Роль создана');
    } catch (caught) { setError(errorText(caught)); }
    finally { setBusy(false); }
  }

  async function removeSelected() {
    if (!deleteTarget) return;
    setError(''); setNotice(''); setBusy(true);
    try {
      await api<{ success: boolean }>(`/${deleteTarget.kind === 'employee' ? 'employees' : 'roles'}/${deleteTarget.id}`, { method: 'DELETE' });
      if (deleteTarget.kind === 'role') await refreshOptions();
      else { setEmployees(current => current ? { ...current, items: current.items.filter(item => item.id !== deleteTarget.id), total: Math.max(0, current.total - 1) } : current); setPage(1); }
      setNotice(deleteTarget.kind === 'employee' ? `Сотрудник ${deleteTarget.name} удалён` : `Роль ${deleteTarget.name} удалена`);
      setDeleteTarget(null);
    } catch (caught) { setError(errorText(caught)); setDeleteTarget(null); }
    finally { setBusy(false); }
  }

  return <CatalogShell><div className="crm-screen ">
    <div className="crm-page-head"><div><span className="crm-eyebrow">КОМАНДА И ДОСТУП</span><h1>Сотрудники и роли</h1><p>Управляйте учётными записями, магазинами и правами команды.</p></div><div className="crm-page-actions">{tab === 'employees' && can('employees.create') && <button type="button" className="ks-button ks-button--primary crm-primary-button" onClick={() => { setError(''); setActivityEmployee(null); setEmployeeDraft(emptyEmployee(assignableRoles[0]?.id, stores[0]?.id)); revealSection('employee-editor'); }}>+ Добавить сотрудника</button>}{tab === 'roles' && can('settings.edit') && <button type="button" className="ks-button ks-button--primary crm-primary-button" onClick={() => { setError(''); setRoleDraft({ code: '', name: '', permissions: [] }); revealSection('role-editor'); }}>+ Создать роль</button>}</div></div>
    {error && <p role="alert" className="crm-alert">{error}</p>}{notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    {employees && <p className="crm-staff-summary" aria-live="polite">Всего {employees.total} {employees.total % 10 === 1 && employees.total % 100 !== 11 ? 'сотрудник' : [2, 3, 4].includes(employees.total % 10) && ![12, 13, 14].includes(employees.total % 100) ? 'сотрудника' : 'сотрудников'}{employees.items.length === employees.total && Object.entries(employees.items.reduce<Record<string, number>>((counts, item) => ({ ...counts, [staffRoleTitle[item.role.code] ?? item.role.name]: (counts[staffRoleTitle[item.role.code] ?? item.role.name] ?? 0) + 1 }), {})).map(([name, count]) => <span key={name}>{name}: <strong>{count}</strong></span>)}</p>}
    <div className="flex gap-2 border-b border-slate-200"><button type="button" className={["ks-control", `px-4 py-3 text-sm font-semibold ${tab === 'employees' ? 'border-b-2 border-violet-600 text-violet-700' : 'text-slate-500'}`].filter(Boolean).join(" ")} aria-pressed={tab === 'employees'} onClick={() => setTab('employees')}>Сотрудники</button><button type="button" className={["ks-control", `px-4 py-3 text-sm font-semibold ${tab === 'roles' ? 'border-b-2 border-violet-600 text-violet-700' : 'text-slate-500'}`].filter(Boolean).join(" ")} aria-pressed={tab === 'roles'} onClick={() => setTab('roles')}>Роли и права</button></div>
    {tab === 'employees' && <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_370px]">
      <section className="crm-panel overflow-hidden"><div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5"><div><h2 className="font-semibold">Команда</h2><p className="mt-1 text-xs text-slate-500">{employees?.total ?? 0} сотрудников в доступной области</p></div><label className="text-xs text-slate-600"><SearchCaption text="Поиск по имени или логину" /><input className="mt-1 block w-full rounded-lg border border-slate-200 p-2 text-sm" value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} placeholder="Введите имя или логин" /></label></div>
{loading ? <p className="p-6 text-sm text-slate-500">Загружаем сотрудников…</p> : <div className="divide-y divide-slate-100">{employees?.items.map(employee => <article key={employee.id} className="flex flex-wrap items-center justify-between gap-3 p-4"><div className="flex min-w-0 items-center gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-violet-100 font-bold text-violet-700">{employee.name.slice(0, 1).toUpperCase()}</span><div><strong className="text-sm text-slate-800">{employee.name}</strong><p className="mt-1 text-xs text-slate-500">@{employee.login} · {roleLabel[employee.role.code] ?? employee.role.name}</p><p className="mt-1 text-xs text-slate-500">{employee.allStores ? 'Все магазины' : `${employee.stores.length} магазинов`}</p></div></div><div className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className={`rounded-full px-2 py-1 text-xs ${employee.active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>{employee.active ? 'Активен' : 'Отключён'}</span>{(me?.allStores || !employee.allStores && employee.stores.every(item => me?.storeIds.includes(item.storeId))) && <button type="button" className="ks-button ks-button--ghost ks-button--sm" onClick={() => { setEmployeeDraft(null); setBadgeView(null); setActivityEmployee({ id: employee.id, name: employee.name }); revealSection('employee-activity'); }}>История</button>}{canManagePosCodes(employee) && employee.active && roleCodes(employee.role).includes('sales.create') && <button type="button" disabled={busy} className="ks-button ks-button--ghost ks-button--sm" onClick={() => void showPosCodes(employee)}>Показать бейдж</button>}{canManagePosCodes(employee) && <button type="button" disabled={busy} className="ks-button ks-button--ghost ks-button--sm ks-button--danger-text" onClick={() => setBadgeAction({ employee, action: 'revoke' })}>Отключить бейдж…</button>}{can('employees.edit') && employee.id !== me?.userId && <button type="button" className="ks-button ks-button--ghost ks-button--sm" onClick={() => editEmployee(employee)}>Изменить</button>}{can('employees.edit') && employee.id !== me?.userId && <button type="button" disabled={busy} className="ks-button ks-button--ghost ks-button--sm ks-button--danger-text" onClick={() => setDeleteTarget({ kind: 'employee', id: employee.id, name: employee.name })}>Удалить</button>}</div></article>)}{!employees?.items.length && <p className="p-8 text-center text-sm text-slate-500">Сотрудники не найдены</p>}</div>}
        {employees && employees.total > 20 && <div className="flex items-center justify-between border-t border-slate-100 p-4 text-xs text-slate-500"><button disabled={page === 1} className="ks-button ks-button--secondary" onClick={() => setPage(value => value - 1)}>Назад</button><span>Страница {page} из {Math.ceil(employees.total / 20)}</span><button disabled={page * 20 >= employees.total} className="ks-button ks-button--secondary" onClick={() => setPage(value => value + 1)}>Далее</button></div>}
      </section>
      {employeeDraft && <section id="employee-editor" className="crm-panel p-5" aria-label="Редактор сотрудника"><div className="flex items-center justify-between"><h2 className="font-semibold">{employeeDraft.id ? 'Изменить сотрудника' : 'Новый сотрудник'}</h2><button className="ks-button ks-button--ghost ks-button--icon" type="button" aria-label="Закрыть редактор" onClick={() => setEmployeeDraft(null)}>✕</button></div><form onSubmit={saveEmployee} className="mt-4 space-y-3 text-sm"><label className="block">ФИО<input required minLength={2} maxLength={150} className="mt-1 block w-full rounded-lg border p-2" value={employeeDraft.name} onChange={event => setEmployeeDraft({ ...employeeDraft, name: event.target.value })} /></label><label className="block">Логин<input required minLength={3} maxLength={60} pattern="[a-zA-Z0-9._-]+" autoCapitalize="none" autoCorrect="off" spellCheck={false} className="mt-1 block w-full rounded-lg border p-2" value={employeeDraft.login} onChange={event => setEmployeeDraft({ ...employeeDraft, login: event.target.value })} /></label><label className="block">Пароль {employeeDraft.id && <small className="text-slate-500">(оставьте пустым, чтобы сохранить)</small>}<input required={!employeeDraft.id} minLength={12} type="password" autoComplete="new-password" className="mt-1 block w-full rounded-lg border p-2" value={employeeDraft.password} onChange={event => setEmployeeDraft({ ...employeeDraft, password: event.target.value })} /></label><label className="block">PIN <small className="text-slate-500">(необязательно, 4–8 цифр)</small><TypedInput pattern="[0-9]{4,8}" type="password" maxLength={8} inputMode="numeric" autoComplete="off" className="mt-1 block w-full rounded-lg border p-2" value={employeeDraft.pin} onChange={event => setEmployeeDraft({ ...employeeDraft, pin: event.target.value })} /></label><label className="block">Роль<select required className="mt-1 block w-full rounded-lg border p-2" value={employeeDraft.roleId} onChange={event => setEmployeeDraft({ ...employeeDraft, roleId: event.target.value })}><option value="">Выберите роль</option>{assignableRoles.map(role => <option key={role.id} value={role.id}>{roleDisplay(role)}</option>)}</select></label><EmployeeRewardPercent value={employeeDraft.rewardPercent === '' ? (roles.find(role => role.id === employeeDraft.roleId)?.code === 'MANAGER' ? '3' : '0') : employeeDraft.rewardPercent} onChange={rewardPercent => setEmployeeDraft({ ...employeeDraft, rewardPercent })} /><div><span className="font-medium">Доступ к магазинам</span>{me?.allStores && <label className="mt-2 flex items-center gap-2"><input type="checkbox" checked={employeeDraft.allStores} onChange={event => setEmployeeDraft({ ...employeeDraft, allStores: event.target.checked })} /> Все магазины</label>}{!employeeDraft.allStores && <div className="mt-2 max-h-32 space-y-2 overflow-y-auto rounded-lg border p-3">{stores.map(store => <label key={store.id} className="flex items-center gap-2"><input type="checkbox" checked={employeeDraft.storeIds.includes(store.id)} onChange={() => toggleStore(store.id)} />{store.name}</label>)}</div>}</div><label className="block">Основной магазин<select className="mt-1 block w-full rounded-lg border p-2" value={employeeDraft.primaryStoreId} onChange={event => setEmployeeDraft({ ...employeeDraft, primaryStoreId: event.target.value })}><option value="">Не выбран</option>{stores.filter(store => employeeDraft.allStores || employeeDraft.storeIds.includes(store.id)).map(store => <option key={store.id} value={store.id}>{store.name}</option>)}</select><small className="text-slate-500">Касса выберет его при входе сотрудника.</small></label>{employeeDraft.id && <label className="flex items-center gap-2"><input type="checkbox" checked={employeeDraft.active} onChange={event => setEmployeeDraft({ ...employeeDraft, active: event.target.checked })} />Учётная запись активна</label>}<button type="submit" disabled={busy || !employeeDraft.roleId || (!employeeDraft.allStores && !employeeDraft.storeIds.length)} className="ks-button ks-button--primary w-full">{busy ? 'Сохраняем…' : employeeDraft.id ? 'Сохранить изменения' : 'Создать сотрудника'}</button></form></section>}
      {badgeView && <aside className="h-fit space-y-3">
        {badgeView.codes ? <EmployeePosCodesCard codes={badgeView.codes} onClose={() => setBadgeView(null)} /> : <section id="employee-pos-codes" className="crm-panel p-5"><div className="flex items-center justify-between gap-3"><h2 className="font-semibold">Бейдж: {badgeView.employee.name}</h2><button type="button" className="ks-button ks-button--secondary" onClick={() => setBadgeView(null)}>Закрыть</button></div><p className="mt-3 text-sm leading-6 text-slate-600">{badgeView.hasCodes ? 'Бейдж уже есть, но его коды сейчас нельзя показать повторно. Если прежний бейдж работает, продолжайте использовать его. Новый выпуск нужен только для замены.' : 'У сотрудника ещё нет действующего бейджа для входа в кассу.'}</p></section>}
        <div className="crm-panel p-5 print:hidden"><p className="text-sm text-slate-600">Просмотр и скачивание PDF не меняют коды. Перевыпуск заменит оба кода во всех прежних бейджах.</p><div className="mt-3 flex flex-wrap gap-3">{badgeView.employee.active && roleCodes(badgeView.employee.role).includes('sales.create') && <button type="button" disabled={busy} className="ks-button ks-button--secondary" onClick={() => setBadgeAction({ employee: badgeView.employee, action: badgeView.hasCodes ? 'replace' : 'issue' })}>{badgeView.hasCodes ? 'Перевыпустить бейдж…' : 'Выпустить бейдж…'}</button>}{badgeView.hasCodes && <button type="button" disabled={busy} className="ks-button ks-button--ghost ks-button--danger-text" onClick={() => setBadgeAction({ employee: badgeView.employee, action: 'revoke' })}>Отключить бейдж…</button>}</div></div>
      </aside>}
      {!badgeView && !employeeDraft && activityEmployee && <EmployeeActivity key={activityEmployee.id} employee={activityEmployee} onClose={() => setActivityEmployee(null)} />}
      {!badgeView && !employeeDraft && !activityEmployee && <aside className="crm-panel h-fit p-5"><h2 className="font-semibold">Права доступа</h2><p className="mt-2 text-sm leading-6 text-slate-600">Сотрудник видит только назначенные магазины. Роль определяет, какие разделы и действия ему доступны.</p></aside>}
    </div>}
    {tab === 'roles' && <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_370px]"><section className="crm-panel divide-y divide-slate-100 overflow-hidden"><div className="p-5"><h2 className="font-semibold">Доступные роли</h2><p className="mt-1 text-xs text-slate-500">Права системных ролей можно менять. Роль суперпользователя защищена.</p></div>{roles.map(role => <article key={role.id} className="flex flex-wrap items-center justify-between gap-3 p-4"><div className="min-w-0 flex-1"><strong className="text-sm text-slate-800">{roleDisplay(role)}</strong><p className="mt-1 text-xs text-slate-500">{role.code} · {role.permissions.length} прав · {role.system ? 'Системная' : 'Своя роль'}</p></div>{role.code !== 'SUPERUSER' && can('settings.edit') && roleCodes(role).every(code => me?.permissions.includes(code)) && <button type="button" className="ks-button ks-button--ghost ks-button--sm ks-button--danger-text" onClick={() => { setError(''); setRoleDraft({ id: role.id, code: role.code, name: role.name, permissions: roleCodes(role) }); revealSection('role-editor'); }}>Изменить</button>}{!role.system && can('settings.edit') && <button type="button" disabled={busy} className="ks-button ks-button--ghost ks-button--sm ks-button--danger-text" onClick={() => setDeleteTarget({ kind: 'role', id: role.id, name: roleDisplay(role) })}>Удалить</button>}</article>)}</section>
      {roleDraft ? <section id="role-editor" className="crm-panel h-fit p-5" aria-label="Редактор роли"><div className="flex items-center justify-between"><h2 className="font-semibold">{roleDraft.id ? 'Изменить роль' : 'Новая роль'}</h2><button className="ks-button ks-button--ghost ks-button--icon" type="button" aria-label="Закрыть редактор роли" onClick={() => setRoleDraft(null)}>✕</button></div><form onSubmit={saveRole} className="mt-4 space-y-3 text-sm"><label className="block">Название<input required minLength={2} maxLength={100} className="mt-1 block w-full rounded-lg border p-2" value={roleDraft.name} onChange={event => setRoleDraft({ ...roleDraft, name: event.target.value })} /></label><label className="block">Код роли<input required disabled={Boolean(roleDraft.id)} pattern="[A-Z][A-Z0-9_]{2,39}" autoCapitalize="characters" autoCorrect="off" spellCheck={false} className="mt-1 block w-full rounded-lg border p-2 uppercase disabled:bg-slate-50" value={roleDraft.code} onChange={event => setRoleDraft({ ...roleDraft, code: event.target.value.toUpperCase() })} placeholder="STORE_MANAGER" /></label><div><strong>Разрешения</strong><p className="mt-1 text-xs text-slate-500">Можно выдавать только свои права.</p><div className="mt-2 max-h-64 space-y-2 overflow-y-auto rounded-lg border p-3">{permissionCodes.filter(code => me?.permissions.includes(code)).map(code => <label key={code} className="flex items-center gap-2 text-xs"><input type="checkbox" checked={roleDraft.permissions.includes(code)} onChange={() => setRoleDraft(current => current ? { ...current, permissions: current.permissions.includes(code) ? current.permissions.filter(value => value !== code) : [...current.permissions, code] } : current)} />{permissionTitle(code)}</label>)}</div></div><button type="submit" disabled={busy || !roleDraft.name.trim() || !roleDraft.code.trim()} className="ks-button ks-button--primary w-full">{busy ? 'Сохраняем…' : 'Сохранить роль'}</button></form></section> : <aside className="crm-panel h-fit p-5"><h2 className="font-semibold">Свои роли</h2><p className="mt-2 text-sm leading-6 text-slate-600">Создайте роль под должность и отметьте нужные действия. Системные роли сохраняют исходные права.</p></aside>}
    </div>}
  {badgeAction && <PosBadgeConfirmation key={`${badgeAction.employee.id}:${badgeAction.action}`} action={badgeAction.action} employeeName={badgeAction.employee.name} busy={busy} onClose={() => { if (!busy) setBadgeAction(null); }} onConfirm={() => void confirmBadgeChange()} />}
  {deleteTarget && <div className="fixed inset-0 z-50 grid place-items-center overscroll-contain bg-slate-950/45 p-4"><section role="dialog" aria-modal="true" aria-labelledby="delete-title" className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl" onKeyDown={event => { if (event.key === 'Escape' && !busy) setDeleteTarget(null); }}><h2 id="delete-title" className="text-lg font-semibold">{deleteTarget.kind === 'employee' ? 'Удалить сотрудника?' : 'Удалить роль?'}</h2><p className="mt-3 text-sm leading-6 text-slate-600">{deleteTarget.kind === 'employee' ? <>Сотрудник <strong>{deleteTarget.name}</strong> исчезнет из списка и больше не сможет войти. История его продаж сохранится.</> : <>Роль <strong>{deleteTarget.name}</strong> исчезнет из списка. Если она назначена сотрудникам, сначала выберите им другую роль.</>}</p><div className="mt-6 flex flex-wrap justify-end gap-3"><button type="button" autoFocus disabled={busy} className="ks-button ks-button--secondary" onClick={() => setDeleteTarget(null)}>Отмена</button><button type="button" disabled={busy} className="ks-button ks-button--primary" onClick={() => void removeSelected()}>{busy ? 'Удаляем…' : 'Удалить'}</button></div></section></div>}</div></CatalogShell>;
}
