export type SearchableProduct = { name: string; sku: string; barcodes?: (string | { value: string })[]; brandName?: string | null; brand?: string | { name: string } | null };
export function normalizeProductSearch(value: string): string;
export function createProductSearchIndex<T extends SearchableProduct>(products: T[]): (query: string) => T[];
export function searchProducts<T extends SearchableProduct>(products: T[], query: string): T[];
