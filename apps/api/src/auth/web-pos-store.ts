import type { WebPosContext } from '@koreacrm/types';

/** An ambiguous set of open shifts must never silently choose someone else's point. */
export function suggestedWebPosStore(stores: WebPosContext['stores'], primaryStoreId?: string | null): string | null {
  const own = stores.filter(store => store.hasOwnOpenShift);
  if (own.length) return own.length === 1 ? own[0]!.id : null;
  const open = stores.filter(store => store.hasOpenShift);
  if (open.length) return open.length === 1 ? open[0]!.id : open.find(store => store.id === primaryStoreId)?.id ?? null;
  return stores.find(store => store.id === primaryStoreId)?.id ?? (stores.length === 1 ? stores[0]!.id : null);
}
