// Terim listesi: her satır "terim" (İngilizce kalır) veya "terim = karşılık". Parantez içi modele açıklamadır.
export function parseGlossary(glossary) {
  return glossary.split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
    const [term, tr = ''] = line.split('=').map((x) => x.trim());
    return { line, term, tr, base: term.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim() };
  });
}
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

// Terim bu yazıda geçiyor mu? Çekimleri de yakalar (policy → policies); fazladan eşleşmenin zararı yalnızca bir yeniden çeviridir.
const patterns = new Map();
function pattern(base) {
  if (!patterns.has(base)) {
    const w = base.split(/[\s-]+/).filter(Boolean).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const last = w.pop() ?? '';
    const end = last.length > 4 ? last.replace(/[ey]$/i, '') : last.length > 3 ? last : `${last}(?:'?e?s)?(?![\\p{L}\\p{N}])`;
    patterns.set(base, new RegExp(`(?<![\\p{L}\\p{N}])${[...w, end].join('[\\s-]+')}`, 'iu'));
  }
  return patterns.get(base);
}
const plain = (text) => text.replace(/<\/?[gx]\d+>/g, '');
export const uses = (text, base) => !!base && pattern(base).test(plain(text));

// Yazının çevirisini etkileyen satırlar. Kayıt anahtarına yalnızca bunlar girer: ilgisiz terim eklemek hiçbir şeyi geçersiz kılmaz.
export const relevant = (text, glossary) => parseGlossary(glossary).filter((t) => uses(text, t.base)).map((t) => t.line).sort().join('\n');

export const findTerm = (glossary, term) => parseGlossary(glossary).find((t) => same(t.base, term));

export function withTerm(glossary, term, tr) {
  const clean = (s, n) => s.replace(/[=\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
  term = clean(term, 60); tr = clean(tr, 80);
  if (!/[\p{L}\p{N}]/u.test(term)) throw new Error('Terim boş.');
  const rest = parseGlossary(glossary).filter((t) => !same(t.base, term)).map((t) => t.line);
  return { term, glossary: [...rest, tr ? `${term} = ${tr}` : term].join('\n') };
}
