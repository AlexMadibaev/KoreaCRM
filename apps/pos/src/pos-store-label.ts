/** Short shop labels for the POS; keep database names, codes and identities intact. */
export function posStoreView<T extends { name: string; code: string }>(store: T): T {
  const labels: Record<string, string> = { LEGACY_AYNI: 'Айни', LEGACY_SADBARG: 'Садбарг', TEST: 'Демо', DEMO: 'Демо' };
  return { ...store, name: labels[store.code.toUpperCase()] ?? store.name };
}
