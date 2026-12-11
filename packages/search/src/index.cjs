/* global exports */
// One matching policy for the API, the Windows till and mobile/offline catalogs.
function normalizeProductSearch(value) {
  return value.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
const cyrillic = 'абвгдеёжзийклмнопрстуфхцчшщъыьэюя';
const latin = ['a','b','v','g','d','e','e','zh','z','i','y','k','l','m','n','o','p','r','s','t','u','f','kh','ts','ch','sh','sch','','y','','e','yu','ya'];
const keyboardRu = 'йцукенгшщзхъфывапролджэячсмитьбю';
const keyboardEn = "qwertyuiop[]asdfghjkl;'zxcvbnm,.";
const transliterate = value => value.replace(/[а-яё]/g, letter => latin[cyrillic.indexOf(letter)]);
function fixKeyboard(value) {
  const from = /[а-яё]/.test(value) ? keyboardRu : keyboardEn;
  const to = from === keyboardRu ? keyboardEn : keyboardRu;
  return [...value].map(letter => from.includes(letter) ? to[from.indexOf(letter)] : letter).join('');
}
function distance(a, b, limit) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let priorPrior = null, prior = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(row[j - 1] + 1, prior[j] + 1, prior[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (priorPrior && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], priorPrior[j - 2] + 1);
    }
    if (Math.min(...row) > limit) return limit + 1;
    priorPrior = prior; prior = row;
  }
  return prior[b.length];
}
function prepare(product) {
  const name = normalizeProductSearch(product.name);
  const brand = normalizeProductSearch(product.brandName ?? (typeof product.brand === 'string' ? product.brand : product.brand?.name) ?? '');
  const fields = [...new Set([name, brand, transliterate(name), transliterate(brand)].filter(Boolean))];
  return { product, name, fields, words: [...new Set(fields.flatMap(field => field.split(' ')))], identifiers: [product.sku, ...(product.barcodes ?? []).map(code => typeof code === 'string' ? code : code.value)].filter(Boolean).map(normalizeProductSearch) };
}
function score(entry, query, costs) {
  if (entry.identifiers.includes(query)) return 0;
  // Short letter queries should suggest product names, not match every KR-* SKU.
  if (query.length >= 2 && entry.identifiers.some(code => code.startsWith(query))) return 1;
  if (query.length >= 3 && entry.identifiers.some(code => code.includes(query))) return 2;
  if (entry.name === query) return 3;
  if (entry.name.startsWith(query)) return 4;
  if (query.length >= 2 && entry.name.includes(query)) return 5;
  if (!query.includes(' ') && query.length >= 3 && entry.fields.some(field => field.replace(/ /g, '').includes(query))) return 6;
  let result = 7;
  for (const token of query.split(' ')) {
    if (entry.words.some(word => word.startsWith(token))) continue;
    if (token.length < 4 || /\d/.test(token)) return null;
    const limit = token.length >= 8 ? 2 : 1;
    let best = limit + 1;
    for (const word of entry.words) {
      if (word.length < token.length - limit || /\d/.test(word)) continue;
      const key = `${token}\0${word}`;
      if (costs.has(key)) { best = Math.min(best, costs.get(key)); continue; }
      let wordCost = limit + 1;
      // Fuzzy prefixes also work while a name is still being typed.
      for (let length = Math.max(1, token.length - limit); length <= Math.min(word.length, token.length + limit); length++) {
        wordCost = Math.min(wordCost, distance(token, word.slice(0, length), limit));
        if (wordCost === 0) break;
      }
      costs.set(key, wordCost);
      best = Math.min(best, wordCost);
      if (best === 0) break;
    }
    if (best > limit) return null;
    result += 20 + best * 10;
  }
  return result;
}
function createProductSearchIndex(products) {
  const entries = products.map(prepare);
  return search => {
    const query = normalizeProductSearch(search);
    if (!query) return products.slice();
    const alternatives = [...new Set([query, normalizeProductSearch(transliterate(query)), normalizeProductSearch(fixKeyboard(search.toLowerCase()))])].filter(Boolean);
    const costs = new Map();
    // A keyboard/layout fallback is useful only when the literal query found nothing.
    // Otherwise a single "n" would also return every Russian word starting with "т".
    for (const variant of alternatives) {
      const found = entries.map((entry, index) => ({ product: entry.product, index, score: score(entry, variant, costs) }))
        .filter(entry => entry.score !== null).sort((a, b) => a.score - b.score || a.index - b.index).map(entry => entry.product);
      if (found.length) return found;
    }
    return [];
  };
}
function searchProducts(products, search) { return createProductSearchIndex(products)(search); }
exports.normalizeProductSearch = normalizeProductSearch;
exports.createProductSearchIndex = createProductSearchIndex;
exports.searchProducts = searchProducts;
