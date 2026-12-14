import { searchProducts } from './product-search.ts';
import type { PosPage, PosProduct } from '@koreacrm/types';
import type { PosCatalogProduct } from './product-results';
export type PosCategory = { id: string; name: string };
export type CategoryFilter = 'all' | 'uncategorized' | string;

export function posCatalogPath(storeId: string, search: string, categoryId: CategoryFilter, page: number, limit = 24): string {
  const params = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (search.trim()) params.set('search', search.trim());
  if (categoryId === 'uncategorized') params.set('uncategorized', 'true');
  else if (categoryId !== 'all') params.set('categoryId', categoryId);
  return `/stores/${storeId}/pos-products?${params}`;
}

export async function readPosSaleOffer(
  client: { get<T>(path: string): Promise<T> },
  storeId: string,
  product: Pick<PosProduct, 'id' | 'sku'>,
): Promise<{ priceMinor: number; available: number }> {
  const query = new URLSearchParams({ sku: product.sku, limit: '1' });
  const page = await client.get<PosPage<PosCatalogProduct>>(`/stores/${storeId}/pos-products?${query}`);
  const item = page.items.find(row => row.id === product.id);
  if (!item?.active || item.priceMinor === null) throw new Error('У товара нет активной цены');
  return { priceMinor: item.priceMinor, available: item.availableQuantity };
}

export function filterCachedProducts<T extends { categoryId: string | null; name: string; sku: string; barcodes: string[]; active: boolean; priceMinor: number | null; availableQuantity: number }>(products: T[], search: string, categoryId: CategoryFilter): T[] {
  return searchProducts(products.filter(product => product.active && product.priceMinor !== null
    && (categoryId === 'all' || (categoryId === 'uncategorized' ? product.categoryId === null : product.categoryId === categoryId))
    ), search);
}

export function categoryNotice(result: { rows: PosCategory[] } | { status: number }): string {
  if ('rows' in result) return result.rows.some(row => row.id !== 'uncategorized') ? '' : 'Товарам пока не назначены категории. Их можно указать в личном кабинете.';
  return result.status === 404 ? 'Сервер ещё не обновлён. Категории появятся после обновления сервера.' : 'Не удалось загрузить категории. Повторите подключение кассы.';
}
