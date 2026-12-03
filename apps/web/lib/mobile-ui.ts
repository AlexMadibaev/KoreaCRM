import { visibleCabinetLinks, type CabinetGroup, type CabinetLink } from './cabinet-navigation.ts';

/**
 * Новый мобильный вид включается постепенно и только на телефоне.
 * Этап 1: по умолчанию «classic», сотрудник включает новый вид сам (баннер или личный кабинет).
 * Этап 2: поменять MOBILE_UI_DEFAULT на 'new' — у кого нет выбора, получат новый вид, вернуться можно в «Ещё».
 * Этап 3: убрать старый мобильный вид и этот переключатель.
 */
export type MobileUiMode = 'new' | 'classic';
export const MOBILE_UI_DEFAULT: MobileUiMode = 'classic';
export const MOBILE_UI_KEY = 'koreacrm:mobile-ui';
export const MOBILE_UI_INVITE_KEY = 'koreacrm:mobile-ui-invite';
export const MOBILE_UI_EVENT = 'koreacrm:mobile-ui-changed';

export function parseMobileUi(value: string | null | undefined): MobileUiMode {
  return value === 'new' || value === 'classic' ? value : MOBILE_UI_DEFAULT;
}

export function readMobileUi(): MobileUiMode {
  try { return parseMobileUi(window.localStorage.getItem(MOBILE_UI_KEY)); } catch { return MOBILE_UI_DEFAULT; }
}

export function writeMobileUi(mode: MobileUiMode) {
  try { window.localStorage.setItem(MOBILE_UI_KEY, mode); } catch { /* приватный режим: выбор действует до перезагрузки */ }
  document.documentElement.dataset.mobileUi = mode;
  window.dispatchEvent(new CustomEvent(MOBILE_UI_EVENT, { detail: mode }));
}

export function inviteDismissed(): boolean {
  try { return window.localStorage.getItem(MOBILE_UI_INVITE_KEY) === 'dismissed'; } catch { return false; }
}

export function dismissInvite() {
  try { window.localStorage.setItem(MOBILE_UI_INVITE_KEY, 'dismissed'); } catch { /* ignore */ }
}

/** Ставит атрибут до первой отрисовки, чтобы не было мигания между видами. */
export const mobileUiBootScript = `try{var m=localStorage.getItem(${JSON.stringify(MOBILE_UI_KEY)});document.documentElement.dataset.mobileUi=m==='new'||m==='classic'?m:${JSON.stringify(MOBILE_UI_DEFAULT)}}catch(e){document.documentElement.dataset.mobileUi=${JSON.stringify(MOBILE_UI_DEFAULT)}}`;

/** Разделы нижней панели: первые три доступных по правам, в этом порядке. */
export const mobileTabCandidates: { href: string; label: string; icon: string }[] = [
  { href: '/dashboard', label: 'Обзор', icon: 'overview' },
  { href: '/sales', label: 'Продажи', icon: 'sales' },
  { href: '/products', label: 'Товары', icon: 'catalog' },
  { href: '/orders', label: 'Заказы', icon: 'orders' },
  { href: '/customers', label: 'Клиенты', icon: 'people' },
  { href: '/stock', label: 'Остатки', icon: 'stock' },
  { href: '/cash-shifts', label: 'Смены', icon: 'tills' },
];

export function mobileTabs(groups: CabinetGroup[], permissions: string[], role: string, limit = 3) {
  const allowed = new Set(groups.flatMap(group => visibleCabinetLinks(group.links, permissions, role)).map(link => link.href));
  return mobileTabCandidates.filter(tab => allowed.has(tab.href)).slice(0, limit);
}

export function mobileTabActive(href: string, pathname: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Пункт «Создать документ» с понятной подписью для листа снизу. */
export const createHints: Record<string, string> = {
  'Заказ': 'Резерв товара для клиента',
  'Продажа': 'Пробить чек',
  'Закупка': 'Принять товар от поставщика',
  'Возврат продажи': 'Оформляется из чека',
  'Инвентаризация': 'Пересчитать остатки',
  'Оприходование': 'Добавить товар без закупки',
  'Списание': 'Убрать испорченный или потерянный товар',
  'Перемещение': 'Между магазинами',
  'Приход': 'Деньги в кассу смены',
  'Расход': 'Записать расход',
  'Товар': 'Новая карточка товара',
};

export function createHint(link: CabinetLink) { return createHints[link.label] ?? ''; }
