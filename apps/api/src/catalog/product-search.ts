import { createProductSearchIndex, normalizeProductSearch } from '@koreacrm/search';
import { Prisma } from '@prisma/client';
import type { DatabaseService } from '../database.service';

type Entry = { id: string; name: string; sku: string; barcodes: { value: string }[]; brand: { name: string } | null };
type Index = { expires: number; search: (query: string) => Entry[] };
// Cache catalog text only. Prices, stock, permissions and store filters are read afresh.
const indexes = new WeakMap<DatabaseService, { ready?: Index; pending?: Promise<Index> }>();
export function invalidateProductSearch(db: DatabaseService) { indexes.delete(db); }
export function productSearchJoin(ids: string[] | null) {
  return ids?.length ? Prisma.sql`JOIN unnest(ARRAY[${Prisma.join(ids.map(id => Prisma.sql`${id}::uuid`))}]) WITH ORDINALITY AS search_match(id, position) ON search_match.id = p.id` : Prisma.empty;
}
export async function productSearchIds(db: DatabaseService, query?: string): Promise<string[] | null> {
  if (!query || !normalizeProductSearch(query)) return null;
  const state = indexes.get(db) ?? {};
  indexes.set(db, state);
  if (!state.ready || state.ready.expires <= Date.now()) {
    state.pending ??= db.product.findMany({ where: { deletedAt: null }, select: { id: true, name: true, sku: true, barcodes: { where: { deletedAt: null }, select: { value: true } }, brand: { select: { name: true } } }, orderBy: [{ name: 'asc' }, { id: 'asc' }] })
      .then(rows => ({ search: createProductSearchIndex(rows), expires: Date.now() + 5_000 })).finally(() => { state.pending = undefined; });
    state.ready = await state.pending;
  }
  return state.ready.search(query).map(product => product.id);
}
export async function productSearchPage(db: DatabaseService, where: Prisma.ProductWhereInput, ids: string[], page: number, limit: number) {
  const allowed = new Set((await db.product.findMany({ where: { ...where, id: { in: ids } }, select: { id: true } })).map(product => product.id));
  const matches = ids.filter(id => allowed.has(id));
  return { ids: matches.slice((page - 1) * limit, page * limit), total: matches.length };
}
export function orderProductSearch<T extends { id: string }>(products: T[], ids?: string[]) {
  if (!ids) return products;
  const position = new Map(ids.map((id, index) => [id, index]));
  return products.sort((a, b) => position.get(a.id)! - position.get(b.id)!);
}
