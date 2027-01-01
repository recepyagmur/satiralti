// Güncelleme: yeni sürümü GitHub deposundan öğrenir. Chrome/Edge'de dosyaları indirip eklentinin kendi klasörüne
// yazar ve yeniden başlatır. Firefox buna izin vermez; orada imzalı paketin adresi açılır, Firefox kendisi kurar.
const DEPO = 'recepyagmur/satiralti';
const RAW = `https://raw.githubusercontent.com/${DEPO}`;
const SAYFA = `https://github.com/${DEPO}/releases/latest`;
const ARA = 12 * 3600e3; // pencere her açıldığında değil, en çok 12 saatte bir sorulur
const DOSYA = /^(?:[\w-]+\/)*[\w-]+\.(?:js|css|html|json|png)$/;

export const FIREFOX = chrome.runtime.getURL('').startsWith('moz-extension:');
export const current = () => chrome.runtime.getManifest().version;
export function newer(a, b) {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

async function get(url) {
  const r = await fetch(url, { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(30000) }).catch(() => null);
  if (!r) throw new Error("GitHub'a bağlanılamadı. Bağlantını kontrol edip yeniden dene.");
  if (!r.ok) throw new Error(`GitHub dosyayı vermedi (${r.status}). Biraz sonra yeniden dene.`);
  return r;
}

// { surum, notlar, dosyalar: { yol: sha256 }, paket } veya güncelse null. paket: Firefox'un kuracağı imzalı dosya.
export async function check(force = false) {
  let { guncelleme: g } = await chrome.storage.local.get('guncelleme');
  if (force || !(Date.now() - g?.at < ARA)) {
    const s = await (await get(`${RAW}/main/surum.json`)).json();
    if (!/^\d+(\.\d+){1,3}$/.test(s.surum) || !s.dosyalar?.['manifest.json'] || !Object.keys(s.dosyalar).every((f) => DOSYA.test(f))) throw new Error('Sürüm bilgisi okunamadı.');
    g = { at: Date.now(), surum: s.surum, notlar: String(s.notlar ?? ''), dosyalar: s.dosyalar };
    if (FIREFOX) {
      const all = (await (await get(`${RAW}/main/firefox.json`)).json()).addons?.[chrome.runtime.id]?.updates ?? [];
      g.paket = all.find((u) => u.version === s.surum && u.update_link?.startsWith(`https://github.com/${DEPO}/releases/`))?.update_link;
    }
    await chrome.storage.local.set({ guncelleme: g });
  }
  return newer(g.surum, current()) ? g : null;
}

// ── Klasör (Chrome/Edge) ── Seçilen klasör hatırlanır, sonraki güncellemede yalnızca izin sorulur.
const req = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function store(mode) {
  const r = indexedDB.open('guncelle', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('k');
  return (await req(r)).transaction('k', mode).objectStore('k');
}
const savedFolder = async () => req((await store('readonly')).get('klasor')).catch(() => null);
const saveFolder = async (h) => { const s = await store('readwrite'); return req(h ? s.put(h, 'klasor') : s.delete('klasor')); };

async function fileIn(dir, path, create = false) {
  const parts = path.split('/'), name = parts.pop();
  for (const p of parts) dir = await dir.getDirectoryHandle(p, { create });
  return dir.getFileHandle(name, { create });
}
async function write(dir, path, data) {
  const w = await (await fileIn(dir, path, true)).createWritable();
  await w.write(data);
  await w.close();
}
// Chrome'un çalıştırdığı klasör bu mu? Bir deneme dosyası yazılır ve eklentinin kendi adresinden okunur;
// böylece aynı eklentinin başka bir kopyası yanlışlıkla güncellenmez.
async function isOurs(dir) {
  const name = 'guncelleme-denemesi.txt', mark = crypto.randomUUID();
  if (!await fileIn(dir, 'manifest.json').catch(() => null)) return false; // ilgisiz klasöre hiç yazma
  await write(dir, name, mark);
  try {
    return await fetch(chrome.runtime.getURL(name), { cache: 'no-store' }).then((r) => r.text(), () => '') === mark;
  } finally { await dir.removeEntry(name).catch(() => {}); }
}
async function folder() {
  let dir = await savedFolder();
  if (!dir || await dir.requestPermission({ mode: 'readwrite' }) !== 'granted') {
    dir = await showDirectoryPicker({ id: 'satiralti', mode: 'readwrite' });
  }
  for (const d of [dir, await dir.getDirectoryHandle('eklenti').catch(() => null)]) { // bir üst klasör de seçilmiş olabilir
    if (d && await isOurs(d)) { await saveFolder(d); return d; }
  }
  await saveFolder(null);
  throw new Error('Burası eklentinin yüklendiği klasör değil. Doğru yer, chrome://extensions sayfasında Satıraltı → Ayrıntılar altında yazar. Yeniden Güncelle\'ye basıp onu seç.');
}

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export const canWrite = async () => !FIREFOX && 'showDirectoryPicker' in globalThis
  && (await chrome.management.getSelf()).installType === 'development';

// Kullanıcının tıklamasıyla çağrılır. Kendisi güncelleyemiyorsa indirme sayfasını açar.
export async function update(g, say = () => {}) {
  if (!await canWrite()) { await chrome.tabs.create({ url: g.paket ?? SAYFA }); return false; }
  const dir = await folder().catch((e) => { throw e.name === 'AbortError' ? new Error('Klasör seçilmedi, güncelleme yapılmadı.') : e; });
  // Önce hepsi indirilir ve doğrulanır; biri bile eksikse klasöre dokunulmaz.
  const names = Object.keys(g.dosyalar);
  let n = 0;
  say(`İndiriliyor… 0/${names.length}`);
  const got = await Promise.allSettled(names.map(async (f) => {
    const data = await (await get(`${RAW}/v${g.surum}/eklenti/${f}`)).arrayBuffer();
    if (hex(await crypto.subtle.digest('SHA-256', data)) !== g.dosyalar[f]) throw new Error(`İndirilen dosya doğrulanamadı (${f}). Hiçbir şey değiştirilmedi, biraz sonra yeniden dene.`);
    say(`İndiriliyor… ${++n}/${names.length}`);
    return [f, data];
  }));
  const bad = got.find((r) => r.reason); // hepsi bitmeden hata gösterilirse sayaç üstüne yazar
  if (bad) throw bad.reason;
  const files = new Map(got.map((r) => r.value));
  if (JSON.parse(new TextDecoder().decode(files.get('manifest.json'))).version !== g.surum) throw new Error('İndirilen sürüm beklenen sürüm değil. Hiçbir şey değiştirilmedi.');

  // Chrome yazılan her dosyayı ayrıca denetler, bu yüzden yalnızca değişenler ve hepsi birlikte yazılır.
  const old = new Map(await Promise.all(names.map(async (f) => [f, await fileIn(dir, f).then((h) => h.getFile()).then((x) => x.arrayBuffer()).catch(() => null)])));
  const changed = [];
  for (const [f, data] of old) if (f !== 'manifest.json' && !(data && hex(await crypto.subtle.digest('SHA-256', data)) === g.dosyalar[f])) changed.push(f);
  n = 0;
  say(`Yazılıyor… 0/${changed.length + 1}`);
  const put = (f) => write(dir, f, files.get(f)).then(() => say(`Yazılıyor… ${++n}/${changed.length + 1}`));
  let error = (await Promise.allSettled(changed.map(put))).find((r) => r.reason)?.reason;
  if (!error) await put('manifest.json').catch((e) => { error = e; }); // sürüm numarası en son değişir
  if (error) { // yarım sürüm kalmasın
    await Promise.allSettled([...changed, 'manifest.json'].map((f) => old.get(f) && write(dir, f, old.get(f))));
    throw new Error(`Klasöre yazılamadı, eski sürüm geri kondu. (${error.message})`);
  }
  await chrome.storage.local.set({ guncellendi: g.surum });
  say('Yeniden başlatılıyor…');
  setTimeout(() => chrome.runtime.reload(), 300);
  return true;
}
