// Firefox denemesi: paketi geçici bir profilde başsız Firefox'a yükler, API'leri yerel sahte sunucuya yönlendirir.
// Çalıştır: node test/firefox.mjs [ekran-görüntüsü-klasörü]   (Firefox başka yerdeyse yolunu FIREFOX ile ver)
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:https';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { KIMLIK, DEPO, firefoxFiles } from './paketle.mjs';

const here = fileURLToPath(new URL('.', import.meta.url)), shots = process.argv[2];
const tmp = mkdtempSync(join(tmpdir(), 'satiralti-ff-')), profile = join(tmp, 'p'), copy = join(tmp, 'eklenti');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, extra = '') => { if (!ok) failed++; console.log(`${ok ? 'OK  ' : 'HATA'} ${name}${ok ? '' : '  → ' + JSON.stringify(extra)}`); };

// ── Sahte sunucu ──
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=test', '-keyout', join(tmp, 'k.pem'), '-out', join(tmp, 'c.pem')], { stdio: 'ignore', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
const calls = [], depo = new Map();
let delay = 0;
const server = createServer({ key: readFileSync(join(tmp, 'k.pem')), cert: readFileSync(join(tmp, 'c.pem')) }, async (req, res) => {
  const { host } = req.headers;
  if (host === 'raw.githubusercontent.com') {
    res.setHeader('access-control-allow-origin', '*'); res.setHeader('content-type', 'text/plain; charset=utf-8');
    const f = depo.get(req.url); if (!f) res.statusCode = 404;
    return res.end(f);
  }
  if (host === 'rehber.example') {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (req.url === '/siki') res.setHeader('content-security-policy', "default-src 'none'; style-src 'self'; script-src 'none'"); // kutumuzun biçimi bu sayfada da çalışmalı
    return res.end(readFileSync(join(here, 'sayfa.html')));
  }
  if (!/\/(chat\/completions|v1\/messages)$/.test(req.url)) { res.statusCode = 404; return res.end(); }
  let body = ''; for await (const c of req) body += c;
  const json = JSON.parse(body), user = json.messages.at(-1).content, claude = host === 'api.anthropic.com';
  calls.push({ host, user });
  const segs = user.split(/^\[\[(\d+)\]\] /m).slice(1);
  let out = (json.system ?? json.messages[0].content).startsWith('You explain') ? 'Sade açıklama.' : '';
  if ((json.system ?? json.messages[0].content).startsWith('You are a dictionary')) out = 'TR: arşiv\nNOT: Eski kayıtların bir arada saklandığı yer olarak kullanılır, burada dosya anlamındadır.';
  for (let i = 0; i < segs.length; i += 2) out += `[[${segs[i]}]] ÇV ${segs[i + 1].trim()}\n`;
  res.setHeader('content-type', 'text/event-stream');
  for (const text of out.match(/[^]{1,23}/g) ?? []) { if (delay) await sleep(delay); res.write(claude ? `event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } })}\n\n` : `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`); }
  res.end(claude ? `data: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 9 } })}\n\ndata: {"type":"message_stop"}\n\n` : 'data: [DONE]\n\n');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

// ── Firefox (WebDriver BiDi) ──
mkdirSync(profile);
writeFileSync(join(profile, 'user.js'), Object.entries({
  'browser.shell.checkDefaultBrowser': false, 'datareporting.policy.dataSubmissionEnabled': false, 'app.update.disabledForTesting': true,
  'network.dns.forceResolve': '127.0.0.1', 'network.socket.forcePort': `443=${server.address().port}`,
  'security.cert_pinning.enforcement_level': 0, 'extensions.update.requireBuiltInCerts': false,
  'extensions.background.idle.timeout': 1500, // gerçekte 30 sn; uyuyan arka planı denemek için kısaltıldı
}).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});\n`).join(''));
const firefox = spawn(process.env.FIREFOX ?? 'C:/Program Files/Mozilla Firefox/firefox.exe', ['-headless', '-no-remote', '-width', '1200', '-height', '1600', '-profile', profile, '--remote-debugging-port', '0', '--remote-allow-system-access', 'about:blank'], { stdio: 'ignore', env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' } });
let ws, seq = 0; const waiting = new Map();
const bidi = (method, params = {}) => new Promise((ok, no) => { waiting.set(++seq, [ok, no]); ws.send(JSON.stringify({ id: seq, method, params })); });
const ev = async (context, expression) => {
  const r = await bidi('script.evaluate', { expression: `(async()=>JSON.stringify(await (${expression})))()`, target: { context }, awaitPromise: true, userActivation: true });
  if (r.type !== 'success') throw new Error(`${r.exceptionDetails.text}\n${expression.slice(0, 200)}`);
  return r.result.value === undefined ? undefined : JSON.parse(r.result.value);
};
const until = async (fn, ms = 10000) => { let v; for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(150)) if ((v = await Promise.resolve().then(fn).catch(() => null))) return v; return v; };
const open = async (url) => { const { context } = await bidi('browsingContext.create', { type: 'tab' }); await bidi('browsingContext.navigate', { context, url, wait: 'complete' }); return context; };
const shot = async (context, name) => { if (shots) writeFileSync(join(shots, name), Buffer.from((await bidi('browsingContext.captureScreenshot', { context })).data, 'base64')); };

try {
  let addr;
  for (let i = 0; i < 120 && !addr; i++) { await sleep(250); try { const j = JSON.parse(readFileSync(join(profile, 'WebDriverBiDiServer.json'), 'utf8')); addr = `ws://${j.ws_host}:${j.ws_port}/session`; } catch { /* açılıyor */ } }
  ws = new WebSocket(addr); await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('Firefox bağlantısı kurulamadı')); });
  ws.onmessage = (e) => { const m = JSON.parse(e.data), w = waiting.get(m.id); if (w) m.type === 'error' ? w[1](new Error(m.message)) : w[0](m.result); };
  const { capabilities } = await bidi('session.new', { capabilities: { alwaysMatch: { acceptInsecureCerts: true } } });
  console.log(`      Firefox ${capabilities.browserVersion}`);

  // İzin penceresi başsız tarayıcıda onaylanamaz: deneme sitesinin izni geçici kopyaya yazılır.
  for (const [f, data] of firefoxFiles()) {
    mkdirSync(dirname(join(copy, f)), { recursive: true });
    let out = data;
    if (f === 'manifest.json') { const m = JSON.parse(data); m.host_permissions.push('https://rehber.example/*'); out = JSON.stringify(m); }
    writeFileSync(join(copy, f), out);
  }
  await bidi('webExtension.install', { extensionData: { type: 'path', path: copy } });
  const win = (await bidi('browsingContext.getTree', { 'moz:scope': 'chrome' })).contexts[0].context;
  const base = `moz-extension://${await ev(win, `WebExtensionPolicy.getByID('${KIMLIK}').mozExtensionHostname`)}`;
  const opt = await open(`${base}/options.html`);
  check('ayarlar sayfası açılıyor', await until(() => ev(opt, `document.querySelectorAll('#providers .card').length === 6`)));
  check('servislere bağlanma izni kurulumda geliyor', await ev(opt, `document.getElementById('hosts').hidden && chrome.permissions.contains({origins:['https://api.deepseek.com/*']})`));
  await ev(opt, `import('./settings.js').then(m=>m.updateSettings(s=>{s.sites=['https://rehber.example/*'];s.providers.deepseek.key='test-deepseek'}))`);
  check('otomatik site kaydediliyor', await until(() => ev(opt, `chrome.scripting.getRegisteredContentScripts().then(l=>l.length===1)`)));

  // ── Çeviri ──
  let page = await open('https://rehber.example/guide/1');
  const T = (id) => `[...document.querySelectorAll('#${id} > satiralti-t')].map(x=>x.textContent).join('|')`;
  check('sayfa otomatik çevriliyor', await until(() => ev(page, `${T('p1')}.startsWith('ÇV') && !document.querySelector('satiralti-t[data-wait],satiralti-t[data-live]')`)), calls.length);
  check('istek doğru adrese gitti', calls.length > 0 && calls.every((c) => c.host === 'api.deepseek.com'));
  for (const id of ['t1', 'li1', 'td2', 'notic']) check(`çevrildi: ${id}`, (await ev(page, T(id))).startsWith('ÇV'));
  for (const id of ['tr', 'onlycode', 'connect', 'serit']) check(`çevrilmedi: ${id}`, (await ev(page, T(id))) === '');
  check('kod ve bağlantı korundu', await ev(page, `(()=>{const o=document.querySelector('#p1 > satiralti-t');return o.querySelectorAll('code').length===2&&o.querySelector('a').getAttribute('href')==='/intro'&&!o.querySelector('[id],[onclick]')})()`));
  await bidi('browsingContext.activate', { context: page }); // arkadaki sekmede kaydırma izlenmez
  await ev(page, `document.getElementById('far').scrollIntoView({block:'center'})`);
  check('kaydırınca aşağısı da çevriliyor', await until(() => ev(page, `${T('far')}.startsWith('ÇV')`)));
  await ev(page, `document.getElementById('scroll').scrollTo(0,0)`);
  await shot(page, 'firefox-sayfa.png');
  let n = calls.length;
  await bidi('browsingContext.reload', { context: page, wait: 'complete' });
  check('aynı sayfa kayıttan geliyor, yeni istek yok', await until(() => ev(page, `${T('p1')}.startsWith('ÇV')`)) && calls.length === n, calls.length - n);

  // ── Arka plan uyuması ──
  const state = () => ev(win, `WebExtensionPolicy.getByID('${KIMLIK}').extension.backgroundState`);
  await bidi('browsingContext.navigate', { context: opt, url: 'about:blank', wait: 'complete' }); // açık eklenti sayfası etkilemesin
  const slept = await until(async () => await state() === 'stopped', 15000);
  check('boştaki arka plan uyuyor', slept, await state());
  await bidi('browsingContext.navigate', { context: opt, url: `${base}/options.html`, wait: 'complete' });
  await ev(opt, `chrome.runtime.sendMessage({type:'clearCache'})`);
  await ev(win, `(Services.prefs.setIntPref('extensions.background.idle.timeout', 11000),1)`);
  // Servis sözcüğün anlamını damla damla, uyuma süresinden uzun sürede yazar; bu sırada sayfaya ileti gitmez.
  delay = 3000;
  const word = await ev(opt, `chrome.runtime.sendMessage({type:'lookupWord',word:'archive',sentence:'Open the archive.',about:{}}).catch(e=>({error:e.message}))`);
  check('uzun süren yanıtta arka plan uyumuyor', word?.value?.tr === 'arşiv', word);
  delay = 0;
  await ev(win, `(Services.prefs.setIntPref('extensions.background.idle.timeout', 1500),1)`);

  // ── Sağ tık menüsü ve kısayol (tarayıcının kendi arayüzünden) ──
  const click = async (selector) => {
    const at = await ev(page, `(()=>{const r=document.querySelector('${selector}').getBoundingClientRect();return [Math.round(r.x+30),Math.round(r.y+8)]})()`);
    await bidi('input.performActions', { context: page, actions: [{ type: 'pointer', id: 'm', actions: [{ type: 'pointerMove', x: at[0], y: at[1] }, { type: 'pointerDown', button: 2 }, { type: 'pointerUp', button: 2 }] }] });
  };
  await bidi('browsingContext.activate', { context: page });
  await click('#p1');
  const labels = await until(() => ev(win, `(()=>{const l=[...document.querySelectorAll('#contentAreaContextMenu [id^="satiralti_"][label]')].map(e=>e.getAttribute('label'));return l.length>3&&l})()`));
  check('sağ tık menüsünde seçenekler var', ['Yeniden çevir', 'Basitçe açıkla', 'Bu alanı çevirme'].every((t) => labels?.includes(t)), labels);
  await ev(win, `(()=>{const e=[...document.querySelectorAll('#contentAreaContextMenu [id^="satiralti_"][label]')].find(e=>e.getAttribute('label')==='Basitçe açıkla');e.doCommand();document.getElementById('contentAreaContextMenu').hidePopup();return 1})()`);
  check('menüden açıklama isteniyor', await until(() => calls.some((c) => !c.user.includes('[[1]]'))), calls.at(-1)?.user.slice(0, 80));
  check('açıklama kutusu görünüyor', await until(() => ev(page, `!!document.querySelector('html > satiralti-t')`)));
  await sleep(500); await shot(page, 'firefox-aciklama.png');
  const key = `document.querySelector('[id^="ext-keyset-id-satiralti"] key')`;
  check('kısayol Alt+T', await ev(win, `${key}.getAttribute('key').toUpperCase()+' '+${key}.getAttribute('modifiers')`) === 'T alt');
  await ev(win, `(${key}.doCommand(),1)`);
  check('kısayol çeviriyi kapatıyor', await until(() => ev(page, `!document.querySelector('body satiralti-t')`)));

  // ── Katı güvenlik ayarlı sayfada kutunun biçimi ──
  await bidi('browsingContext.navigate', { context: page, url: 'https://rehber.example/siki', wait: 'complete' });
  check('katı sayfada da çevriliyor', await until(() => ev(page, `${T('p1')}.startsWith('ÇV')`)));
  const id = await ev(opt, `chrome.tabs.query({url:'https://rehber.example/*'}).then(t=>t[0].id)`);
  await ev(opt, `chrome.runtime.sendMessage({type:'tell',tabId:${id},msg:{type:'again'}})`); await sleep(600);
  // Kutunun içi kapalıdır (closed); tarayıcının kendi yetkisiyle bakılır.
  await shot(page, 'firefox-kati.png');

  // ── Diğer sayfalar ──
  const pop = await open(`${base}/popup.html`);
  check('pencere açılıyor', await until(() => ev(pop, `document.getElementById('cost').textContent.startsWith('Bugün')`)));
  const words = await open(`${base}/defter.html`);
  check('kelime defteri açılıyor', await ev(words, `document.body.innerText.length > 20`));
  check('yedek kapatılıp açılabiliyor', await ev(opt, `import('./yedek.js').then(async m=>(await m.unseal(await m.seal({a:1},'parola-deneme'),'parola-deneme')).a===1)`));

  // ── Güncelleme ──
  const xpi = `${DEPO}/releases/download/v99.1.0/satiralti-99.1.0.xpi`;
  depo.set('/recepyagmur/satiralti/main/surum.json', JSON.stringify({ surum: '99.1.0', notlar: 'n', dosyalar: { 'manifest.json': 'x' } }));
  depo.set('/recepyagmur/satiralti/main/firefox.json', readFileSync(join(here, '..', 'firefox.json')));
  const press = async (b) => { await ev(opt, `(document.getElementById('${b}').click(),1)`); await sleep(900); };
  await press('check');
  check('imzalı paket yokken indirme sayfası öneriliyor', await ev(opt, `document.getElementById('update').textContent`) === 'İndirme sayfasını aç', await ev(opt, `document.getElementById('updateMsg').textContent`));
  const list = { addons: { [KIMLIK]: { updates: [{ version: '99.1.0', update_link: xpi, update_hash: `sha256:${'0'.repeat(64)}` }] } } };
  depo.set('/recepyagmur/satiralti/main/firefox.json', JSON.stringify(list));
  await press('check');
  check('imzalı paket varken Güncelle yazıyor', await ev(opt, `document.getElementById('update').textContent`) === 'Güncelle');
  await ev(opt, `(chrome.tabs.create=(o)=>{window.acilan=o.url;return Promise.resolve()},1)`); await press('update');
  check('Güncelle imzalı paketi açıyor', await ev(opt, `window.acilan`) === xpi, await ev(opt, `window.acilan`));
  // Firefox'un kendi günlük denetimi de aynı dosyayı okuyabilmeli
  const seen = await ev(win, `new Promise((ok) => ChromeUtils.importESModule('resource://gre/modules/addons/AddonUpdateChecker.sys.mjs').AddonUpdateChecker.checkForUpdates('${KIMLIK}', WebExtensionPolicy.getByID('${KIMLIK}').extension.manifest.browser_specific_settings.gecko.update_url, { onUpdateCheckComplete: (u) => ok(u.map((x) => [x.version, x.updateURL])), onUpdateCheckError: (e) => ok('hata ' + e) }))`);
  check("Firefox'un kendi güncelleme denetimi dosyayı okuyor", JSON.stringify(seen) === JSON.stringify([['99.1.0', xpi]]), seen);
  await shot(opt, 'firefox-ayarlar.png');
} catch (e) { failed++; console.error(e); } finally {
  await Promise.race([ws ? bidi('browser.close').catch(() => {}) : 0, sleep(4000)]);
  await sleep(1200); firefox.kill();
  server.close(); server.closeAllConnections();
  try { rmSync(tmp, { recursive: true, force: true, maxRetries: 8, retryDelay: 400 }); } catch { /* geçici klasör */ }
  console.log(failed ? `\n${failed} HATA` : '\nHepsi geçti');
  process.exit(failed ? 1 : 0);
}
