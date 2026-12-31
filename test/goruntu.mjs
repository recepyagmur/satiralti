// README'deki ekran görüntülerini üretir. Çeviriler aşağıdaki örnek metinlerdir; gerçek API'ye bağlanmaz, ücret yazmaz.
// Çalıştır: node test/goruntu.mjs   (görüntüler gorsel/ klasörüne yazılır)
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:https';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url)), outDir = join(here, '..', 'gorsel');
mkdirSync(outDir, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'satiralti-')), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SITE = 'https://rehber.example/';
const TR = {
  'A Simple Guide to Photo Backups': 'Fotoğraf Yedekleme İçin Basit Bir Rehber',
  'A backup is only useful if you can restore it. Keep <g1>three copies</g1> of every photo, on two different kinds of storage, and store one of them away from home.':
    'Bir yedek ancak geri yükleyebiliyorsan işe yarar. Her fotoğrafın <g1>üç kopyasını</g1> iki farklı depolama türünde tut ve birini evin dışında sakla.',
  'Copy the new files first': 'Önce Yeni Dosyaları Kopyala',
  'The command below copies only the files that changed since last time, so the second run is much faster. See the <g1>full list of options</g1> for details.':
    'Aşağıdaki komut yalnızca son seferden bu yana değişen dosyaları kopyalar, bu yüzden ikinci çalıştırma çok daha hızlıdır. Ayrıntılar için <g1>seçeneklerin tam listesine</g1> bak.',
  'Run it once a week, or right after a trip.': 'Haftada bir ya da bir gezinin hemen ardından çalıştır.',
  'Do not add <x1>--delete</x1> unless you are sure the source folder is complete.': 'Kaynak klasörün eksiksiz olduğundan emin değilsen <x1>--delete</x1> ekleme.',
  'Check that it worked': 'İşe Yaradığını Kontrol Et',
  'Open a few random photos from the backup. A silent disk error can go unnoticed for months, and by then the good copy may already be overwritten.':
    'Yedekten rastgele birkaç fotoğraf aç. Sessiz bir disk hatası aylarca fark edilmeyebilir ve o zamana kadar sağlam kopyanın üzerine çoktan yazılmış olabilir.',
};
const EXPLAIN = 'Diskteki bir bozulma hiçbir uyarı vermeden oluşabilir. Sen fark etmeden yedek almaya devam edersen bozuk dosya, sağlam yedeğin yerine geçer. Bu yüzden arada bir yedekteki fotoğrafları açıp bakmak gerekir.';
const WORDS = [
  { word: 'overwritten', tr: 'üzerine yazılmış', note: 'Eski içeriğin yerine yenisinin kaydedildiğini anlatır.', sentence: 'By then the good copy may already be overwritten.', url: SITE },
  { word: 'unnoticed', tr: 'fark edilmeden', note: 'Kimsenin dikkatini çekmeden olan şeyler için kullanılır.', sentence: 'A silent disk error can go unnoticed for months.', url: SITE },
];

execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=test', '-keyout', join(tmp, 'k.pem'), '-out', join(tmp, 'c.pem')], { stdio: 'ignore', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
let missing = 0;
const server = createServer({ key: readFileSync(join(tmp, 'k.pem')), cert: readFileSync(join(tmp, 'c.pem')) }, async (req, res) => {
  if (req.method === 'GET') { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(readFileSync(join(here, 'ornek.html'))); }
  if (!req.url.endsWith('/chat/completions')) { res.statusCode = 404; return res.end(); } // Chrome'un kendi istekleri
  let body = ''; for await (const c of req) body += c;
  const { messages } = JSON.parse(body), user = messages.at(-1).content;
  let out = messages[0].content.startsWith('You explain') ? EXPLAIN : '';
  if (!out) {
    const segs = user.split(/^\[\[(\d+)\]\] /m).slice(1);
    for (let i = 0; i < segs.length; i += 2) {
      const src = segs[i + 1].trim();
      if (!TR[src]) { missing++; console.error('ÇEVİRİSİ YOK:', src); }
      out += `[[${segs[i]}]] ${TR[src] ?? src}\n`;
    }
  }
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ choices: [{ message: { content: out } }], usage: { prompt_tokens: 900, completion_tokens: 300 } }));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

const chrome = spawn(process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', [
  '--headless=new', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', `--user-data-dir=${join(tmp, 'p')}`,
  '--no-first-run', '--no-default-browser-check', '--ignore-certificate-errors', '--hide-scrollbars', '--window-size=1200,1000',
  `--host-resolver-rules=MAP * 127.0.0.1:${server.address().port}`, 'about:blank',
], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
let seq = 0, buf = ''; const waiting = new Map();
chrome.stdio[4].setEncoding('utf8').on('data', (d) => {
  buf += d; let i;
  while ((i = buf.indexOf('\0')) >= 0) {
    const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    if (m.id) { const [ok, no] = waiting.get(m.id); m.error ? no(new Error(m.error.message)) : ok(m.result); }
  }
});
const cdp = (method, params = {}, sessionId) => new Promise((ok, no) => { waiting.set(++seq, [ok, no]); chrome.stdio[3].write(JSON.stringify({ id: seq, method, params, sessionId }) + '\0'); });
const ev = async (sid, expression) => {
  const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, sid);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};
const open = async (url, width, height, before = '') => {
  const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' });
  const { sessionId: sid } = await cdp('Target.attachToTarget', { targetId, flatten: true });
  await cdp('Page.enable', {}, sid);
  await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1.5, mobile: false }, sid);
  if (before) await cdp('Page.addScriptToEvaluateOnNewDocument', { source: before }, sid);
  await cdp('Page.navigate', { url }, sid); await sleep(1500);
  return sid;
};
const shot = async (sid, name) => writeFileSync(join(outDir, name), Buffer.from((await cdp('Page.captureScreenshot', {}, sid)).data, 'base64'));

let ok = false;
try {
  const copy = join(tmp, 'eklenti'), mf = join(copy, 'manifest.json'); // site izni yalnızca geçici kopyaya yazılır
  cpSync(join(here, '..', 'eklenti'), copy, { recursive: true });
  const manifest = JSON.parse(readFileSync(mf, 'utf8'));
  manifest.host_permissions.push(`${SITE}*`); writeFileSync(mf, JSON.stringify(manifest));
  const { id: ext } = await cdp('Extensions.loadUnpacked', { path: copy }); await sleep(1200);
  const page = (name) => `chrome-extension://${ext}/${name}.html`;
  const opt = await open(page('options'), 860, 900);
  await ev(opt, `(async()=>{const m=await import('./settings.js'),d=await import('./defter.js');
    await m.updateSettings(s=>{for(const k of ['deepseek','gemini'])s.providers[k].key='ornek-anahtar';s.sites=['${SITE}*']});
    for(const w of ${JSON.stringify(WORDS)})await d.addWord(w)})()`); await sleep(500);

  const site = await open(SITE, 1100, 1175);
  for (let k = 0; k < 60 && !(await ev(site, `document.querySelectorAll('main satiralti-t').length>=${Object.keys(TR).length}&&!document.querySelector('satiralti-t[data-wait],satiralti-t[data-live]')`)); k++) await sleep(150);
  await sleep(400); await shot(site, 'sayfa.png');

  const tell = async (msg) => ev(opt, `chrome.tabs.query({url:'${SITE}*'}).then(t=>chrome.runtime.sendMessage({type:'tell',tabId:t[0].id,msg:${JSON.stringify(msg)}}))`);
  const select = (id, text) => ev(site, `(()=>{const n=document.getElementById('${id}').firstChild,i=n.nodeValue.indexOf(${JSON.stringify(text)}),r=document.createRange();r.setStart(n,i);r.setEnd(n,i+${text.length});getSelection().removeAllRanges();getSelection().addRange(r)})()`);
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 500, deviceScaleFactor: 1.5, mobile: false }, site);
  await ev(site, `document.getElementById('h2').scrollIntoView()`);
  const hard = 'A silent disk error can go unnoticed for months, and by then the good copy may already be overwritten.';
  await select('p3', hard); await tell({ type: 'explain', text: hard }); await sleep(1500); await shot(site, 'aciklama.png');
  await select('p3', 'backup'); await tell({ type: 'term', text: 'backup' }); await sleep(500);
  await cdp('Input.insertText', { text: 'yedek' }, site); await sleep(300); await shot(site, 'terim.png');

  // Tutarlar da örnek
  await ev(opt, `(async()=>{const m=await import('./settings.js'),t=m.today(),ay=t.slice(0,7),r=(req,i,o,usd)=>({req,in:i,out:o,usd});
    await chrome.storage.local.set({usage:{[t]:{deepseek:r(38,61200,24100,0.021)},[ay+(t.endsWith('-02')?'-03':'-02')]:{deepseek:r(210,342000,133000,0.118),gemini:r(24,38900,15200,0)}}})})()`);
  // Pencere burada sekme olarak açılıyor; etkin sekme sorusuna örnek sayfa yanıtı verilir.
  await shot(await open(page('popup'), 310, 236, `chrome.tabs.query=async()=>[{id:1,url:'${SITE}'}];chrome.tabs.sendMessage=async()=>({active:true})`), 'pencere.png');
  await shot(await open(page('options'), 860, 900), 'ayarlar.png');
  const book = await open(page('defter'), 760, 392);
  for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key: ' ', code: 'Space', text: type === 'keyDown' ? ' ' : undefined }, book);
  await sleep(300); await shot(book, 'defter.png');
  ok = !missing;
} catch (e) { console.error(e); } finally {
  await cdp('Browser.close').catch(() => {}); server.close(); server.closeAllConnections(); await sleep(800);
  try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* geçici klasör */ }
  console.log(ok ? 'Görüntüler hazır: gorsel/' : 'SORUN var'); process.exit(ok ? 0 : 1);
}
