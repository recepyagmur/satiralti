// Çevrilen metinler IndexedDB'de saklanır; aynı metin ikinci kez ücret yazmaz.
const MAX = 30000;
let dbp;
const open = () => (dbp ??= new Promise((ok, no) => {
  const r = indexedDB.open('ceviri', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('t', { keyPath: 'k' }).createIndex('at', 'at');
  r.onsuccess = () => ok(r.result);
  r.onerror = () => { dbp = null; no(r.error); };
}));
const done = (tx) => new Promise((ok, no) => { tx.oncomplete = ok; tx.onerror = tx.onabort = () => no(tx.error); });
const req = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

export async function keyFor(prefix, text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(prefix + '\u0000' + text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export async function getMany(keys) { // boş anahtar → null
  const s = (await open()).transaction('t').objectStore('t');
  return Promise.all(keys.map((k) => (k ? req(s.get(k)).then((r) => r ?? null) : null)));
}
export async function putMany(pairs) {
  const tx = (await open()).transaction('t', 'readwrite');
  // m: çeviren model. "Yeniden çevir" ayrıca tried (denenen modeller) ve prev (önceki çeviri) saklar.
  for (const [k, v, m, extra] of pairs) tx.objectStore('t').put({ k, v, m, at: Date.now(), ...extra });
  await done(tx);
}
export async function clearAll() {
  const tx = (await open()).transaction('t', 'readwrite');
  tx.objectStore('t').clear();
  await done(tx);
}
export async function prune() {
  const tx = (await open()).transaction('t', 'readwrite');
  const s = tx.objectStore('t');
  let extra = (await req(s.count())) - MAX;
  if (extra > 0) {
    s.index('at').openCursor().onsuccess = (e) => {
      const c = e.target.result;
      if (c && extra-- > 0) { c.delete(); c.continue(); }
    };
  }
  await done(tx);
}
