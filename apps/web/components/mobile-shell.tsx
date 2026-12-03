'use client';

import { useCallback, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeftRight, Boxes, Building2, ChartColumn, ChevronRight, ClipboardList, LayoutDashboard, Menu, Package, Plus, ReceiptText, Smartphone, Undo2, Users, Wallet, X } from 'lucide-react';
import type { CabinetGroup, CabinetLink } from '../lib/cabinet-navigation';
import { cabinetLinkActive } from '../lib/cabinet-navigation';
import { createHint, dismissInvite, inviteDismissed, MOBILE_UI_EVENT, mobileTabActive, readMobileUi, writeMobileUi, type MobileUiMode } from '../lib/mobile-ui';

type Icon = ComponentType<{ size?: number; 'aria-hidden'?: boolean; strokeWidth?: number }>;
const tabIcons: Record<string, Icon> = { overview: LayoutDashboard, sales: ReceiptText, catalog: Package, orders: ClipboardList, people: Users, stock: Boxes, tills: Wallet };
const groupIcons: Record<string, Icon> = { overview: LayoutDashboard, catalog: Package, tills: ReceiptText, movement: ArrowLeftRight, money: Wallet, people: Users, company: Building2 };
const linkIcons: Record<string, Icon> = { '/reports': ChartColumn };

export function useMobileUi(): [MobileUiMode, (mode: MobileUiMode) => void] {
  const [mode, setMode] = useState<MobileUiMode>('classic');
  useEffect(() => {
    setMode(readMobileUi());
    const sync = () => setMode(readMobileUi());
    window.addEventListener(MOBILE_UI_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => { window.removeEventListener(MOBILE_UI_EVENT, sync); window.removeEventListener('storage', sync); };
  }, []);
  return [mode, writeMobileUi];
}

/** true — показывать экран в новом мобильном виде: выбран новый вид и ширина до 760 px. */
export function usePhoneLayout() {
  const [mode] = useMobileUi();
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 760px)');
    const update = () => setNarrow(media.matches);
    update(); media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return mode === 'new' && narrow;
}

const EMPTY_CELL = /^[\s\-—–]*$/;

function labelTable(table: HTMLTableElement) {
  if (table.closest('.crm-m-keep-table')) return;
  const heads = Array.from(table.querySelectorAll<HTMLTableCellElement>('thead tr:last-child th, thead tr:last-child td'));
  const labels: string[] = [];
  heads.forEach(cell => { for (let i = 0; i < (cell.colSpan || 1); i += 1) labels.push((cell.textContent ?? '').trim()); });
  table.classList.add('crm-m-tablecards');
  table.querySelectorAll<HTMLTableRowElement>('tbody tr, tfoot tr').forEach(row => {
    const cells = Array.from(row.cells);
    if (cells.length === 1 && cells[0]!.colSpan > 1) { row.dataset.mGroup = '1'; return; }
    let column = 0;
    const title = cells.find(cell => !EMPTY_CELL.test(cell.textContent ?? ''));
    cells.forEach(cell => {
      if (cell === title) cell.dataset.mTitle = '1'; else delete cell.dataset.mTitle;
      if (cell === cells[0] && cell !== title && cell.querySelector('svg, img, input[type="checkbox"]')) cell.dataset.mBadge = '1'; else delete cell.dataset.mBadge;
      const label = labels[column] ?? '';
      if (cell.dataset.label !== label) cell.dataset.label = label;
      const empty = EMPTY_CELL.test(cell.textContent ?? '') && !cell.querySelector('input, select, button, a, img, svg, textarea');
      if (empty) cell.dataset.mEmpty = '1'; else delete cell.dataset.mEmpty;
      column += cell.colSpan || 1;
    });
  });
}

/** В новом виде на телефоне строки таблиц показываются карточками «подпись — значение». */
export function useTableCards(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const main = document.getElementById('cabinet-content'); if (!main) return;
    let frame = 0;
    const run = () => { frame = 0; main.querySelectorAll('table').forEach(table => labelTable(table)); };
    run();
    const observer = new MutationObserver(() => { if (!frame) frame = requestAnimationFrame(run); });
    observer.observe(main, { childList: true, subtree: true, characterData: true });
    return () => { observer.disconnect(); if (frame) cancelAnimationFrame(frame); main.querySelectorAll('table.crm-m-tablecards').forEach(table => table.classList.remove('crm-m-tablecards')); };
  }, [enabled]);
}

/** Приглашение попробовать новый вид. Видно только на телефоне и только в старом виде. */
export function MobileInvite({ mode, onEnable }: { mode: MobileUiMode; onEnable: () => void }) {
  const [hidden, setHidden] = useState(true);
  useEffect(() => { setHidden(inviteDismissed()); }, []);
  if (mode === 'new' || hidden) return null;
  return <aside className="crm-m-invite" aria-label="Новый мобильный вид">
    <span className="crm-m-invite__icon"><Smartphone size={20} aria-hidden /></span>
    <div><strong>Новый вид для телефона</strong><p>Меню внизу экрана, крупные кнопки. Вернуться к привычному виду можно в любой момент.</p>
      <div className="crm-m-invite__actions"><button type="button" className="ks-button ks-button--primary ks-button--sm" onClick={onEnable}>Попробовать</button><button type="button" className="ks-button ks-button--ghost ks-button--sm" onClick={() => { dismissInvite(); setHidden(true); }}>Не сейчас</button></div></div>
  </aside>;
}

function Sheet({ open, onClose, labelledBy, full, children }: { open: boolean; onClose: () => void; labelledBy: string; full?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current; if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return <dialog ref={ref} className={`crm-m-sheet${full ? ' crm-m-sheet--full' : ''}`} aria-labelledby={labelledBy}
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="crm-m-sheet__body"><span className="crm-m-sheet__grip" aria-hidden />{children}</div>
  </dialog>;
}

type Tab = { href: string; label: string; icon: string };

export function MobileTabBar({ tabs, pathname, canCreate, moreOpen, onCreate, onMore }: { tabs: Tab[]; pathname: string; canCreate: boolean; moreOpen: boolean; onCreate: () => void; onMore: () => void }) {
  const items: (Tab | 'create')[] = [...tabs];
  if (canCreate) items.splice(Math.min(2, items.length), 0, 'create');
  const anyActive = tabs.some(tab => mobileTabActive(tab.href, pathname));
  return <nav className="crm-m-tabbar" aria-label="Нижняя навигация" style={{ gridTemplateColumns: `repeat(${items.length + 1}, minmax(0, 1fr))` }}>
    {items.map(item => {
      if (item === 'create') return <button key="create" type="button" className="ks-control crm-m-tabbar__create" aria-label="Создать документ" onClick={onCreate}><Plus size={24} aria-hidden /></button>;
      const Icon = tabIcons[item.icon] ?? Package; const active = mobileTabActive(item.href, pathname);
      return <Link key={item.href} href={item.href} className="crm-m-tabbar__item" aria-current={active ? 'page' : undefined}><Icon size={22} strokeWidth={active ? 2.25 : 1.75} aria-hidden /><span>{item.label}</span></Link>;
    })}
    <button type="button" className="ks-control crm-m-tabbar__item" aria-label="Ещё: все разделы" aria-current={moreOpen || !anyActive ? 'page' : undefined} aria-expanded={moreOpen} onClick={onMore}><Menu size={22} strokeWidth={moreOpen || !anyActive ? 2.25 : 1.75} aria-hidden /><span>Ещё</span></button>
  </nav>;
}

export function CreateSheet({ open, onClose, actions, onFollow }: { open: boolean; onClose: () => void; actions: CabinetLink[]; onFollow: (href: string) => void }) {
  return <Sheet open={open} onClose={onClose} labelledBy="crm-m-create-title">
    <h2 id="crm-m-create-title" className="crm-m-sheet__title">Создать документ</h2>
    <div className="crm-m-list">{actions.map(action => <Link key={action.href + action.label} href={action.href} className="crm-m-row" onClick={() => { onFollow(action.href); onClose(); }}>
      <span className="crm-m-row__media crm-m-row__media--brand"><Plus size={20} aria-hidden /></span>
      <span className="crm-m-row__body"><span className="crm-m-row__title">{action.label}</span>{createHint(action) && <span className="crm-m-row__sub">{createHint(action)}</span>}</span>
    </Link>)}</div>
    <button type="button" className="ks-button crm-m-block" onClick={onClose}>Закрыть</button>
  </Sheet>;
}

export function MoreSheet({ open, onClose, groups, pathname, hash, me, onFollow, onClassic }: { open: boolean; onClose: () => void; groups: CabinetGroup[]; pathname: string; hash: string; me: { name: string } | null; onFollow: (href: string) => void; onClassic: () => void }) {
  const follow = useCallback((href: string) => { onFollow(href); onClose(); }, [onFollow, onClose]);
  return <Sheet open={open} onClose={onClose} labelledBy="crm-m-more-title" full>
    <div className="crm-m-sheet__head"><h2 id="crm-m-more-title" className="crm-m-sheet__title">Все разделы</h2><button type="button" className="ks-control crm-m-iconbtn" aria-label="Закрыть" onClick={onClose}><X size={22} aria-hidden /></button></div>
    <Link href="/account" className="crm-m-row crm-m-card" onClick={() => follow('/account')}><span className="crm-m-row__media crm-m-row__media--round">{(me?.name || 'П').slice(0, 1).toUpperCase()}</span><span className="crm-m-row__body"><span className="crm-m-row__title">{me?.name || 'Профиль'}</span><span className="crm-m-row__sub">Личный кабинет</span></span><ChevronRight size={18} aria-hidden /></Link>
    {groups.map(group => {
      const GroupIcon = groupIcons[group.icon] ?? Package;
      return <section key={group.title} className="crm-m-group"><h3 className="crm-m-group__title">{group.title}</h3>
        <div className="crm-m-tiles">{group.links.map(link => { const Icon = linkIcons[link.href] ?? GroupIcon; const active = cabinetLinkActive(link.href, pathname, hash); return <Link key={link.href} href={link.href} className="crm-m-tile" aria-current={active ? 'page' : undefined} onClick={() => follow(link.href)}><Icon size={22} aria-hidden /><span>{link.label}</span></Link>; })}</div>
      </section>;
    })}
    <section className="crm-m-group crm-m-classic"><p>Это новый вид для телефона (бета). Если что-то неудобно, верните привычный вид — данные не меняются.</p><button type="button" className="ks-button crm-m-block" onClick={() => { onClassic(); onClose(); }}><Undo2 size={18} aria-hidden />Вернуть привычный вид</button></section>
  </Sheet>;
}
