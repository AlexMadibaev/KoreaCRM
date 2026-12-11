export { normalizeProductSearch, searchProducts } from '@koreacrm/search';

// The full store index makes typos searchable beyond the first page, without an API deployment.
export function createSearchCatalog<T extends { id: string }>(load: (page: number) => Promise<{ items: T[]; total: number }>, revision: () => Promise<string>) {
  let cached: { revision: string; items: T[]; checked: number } | null = null;
  let pending: Promise<T[]> | null = null;
  return function read(): Promise<T[]> {
    if (cached && Date.now() - cached.checked < 15_000) return Promise.resolve(cached.items);
    if (pending) return pending;
    pending = (async () => {
      const current = await revision();
      if (cached?.revision === current) { cached.checked = Date.now(); return cached.items; }
      for (let attempt = 0; attempt < 3; attempt++) {
        const before = attempt === 0 ? current : await revision();
        const first = await load(1);
        const items: T[] = [...first.items];
        if (first.total && !first.items.length) throw new Error('Каталог загружен не полностью. Повторите поиск.');
        const pageCount = first.items.length ? Math.ceil(first.total / first.items.length) : 1;
        // Four requests at a time avoid a long round trip per page on a large store catalog.
        for (let page = 2; page <= pageCount; page += 4) {
          const pages = await Promise.all(Array.from({ length: Math.min(4, pageCount - page + 1) }, (_, index) => load(page + index)));
          for (const result of pages) {
            if (!result.items.length) throw new Error('Каталог загружен не полностью. Повторите поиск.');
            items.push(...result.items);
          }
        }
        if (await revision() === before) {
          if (new Set(items.map(item => item.id)).size !== items.length) continue;
          cached = { revision: before, items, checked: Date.now() };
          return items;
        }
      }
      throw new Error('Каталог изменяется. Повторите поиск.');
    })().finally(() => { pending = null; });
    return pending;
  };
}
