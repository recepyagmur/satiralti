// Uçtan uca deneme: eklentiyi geçici bir Chrome profilinde açar, API'leri yerel sahte sunucuya yönlendirir.
// Çalıştır: node deneme.mjs [ekran-görüntüsü-klasörü]   (on iki bölüm, ayrı Chrome'larda beşer beşer koşar)
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:https';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const shots = process.argv[2];
const part = process.env.BOLUM;
if (!part) {
  // En çok beş Chrome birlikte: fazlası bilgisayarı yorup süreye bağlı kontrolleri bozuyor. Uzun bölümler önce.
  const todo = ['akis', 'ucretli', 'temel', 'yeniden', 'sayac', 'yedek', 'defter', 'terim', 'secim', 'kural', 'yedekleme', 'guncelle'], codes = [];
  const run = (b) => new Promise((ok) => {
    const t0 = Date.now(), c = spawn(process.execPath, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], { env: { ...process.env, BOLUM: b } });
    let out = ''; c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
    c.on('close', (code) => { console.log(`── ${b} (${Math.round((Date.now() - t0) / 1000)} sn)\n${out.trim()}`); codes.push(code); ok(); });
  });
  await Promise.all(Array.from({ length: 5 }, async () => { while (todo.length) await run(todo.shift()); }));
  process.exit(codes.some(Boolean) ? 1 : 0);
}
const tmp = mkdtempSync(join(tmpdir(), 'satiralti-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, extra = '') => { if (!ok) failed++; console.log(`${ok ? 'OK  ' : 'HATA'} ${name}${ok ? '' : '  → ' + JSON.stringify(extra)}`); };

// ── Sahte sunucu ──
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=test', '-keyout', join(tmp, 'k.pem'), '-out', join(tmp, 'c.pem')], { stdio: 'ignore', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
const calls = [];
const depo = new Map(), depoCalls = [];
let firstSlow = 0; // 'yavasIlk' kipinde ağır akan isteğin sırası
const mode = { deepseek: 'ok', gemini: 'ok', groq: 'ok', openrouter: 'ok', claude: 'ok', openai: 'ok' };
const server = createServer({ key: readFileSync(join(tmp, 'k.pem')), cert: readFileSync(join(tmp, 'c.pem')) }, async (req, res) => {
  const host = req.headers.host;
  if (host === 'raw.githubusercontent.com') { // Güncelle düğmesinin sorduğu depo
    res.setHeader('access-control-allow-origin', '*');
    const f = depo.get(decodeURI(req.url)); depoCalls.push(req.url);
    if (f === undefined) { res.statusCode = 404; return res.end('404'); }
    return res.end(f);
  }
  if (req.method === 'GET') { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(readFileSync(join(here, 'sayfa.html'))); }
  if (!/\/(chat\/completions|v1\/messages)$/.test(req.url)) { res.statusCode = 404; return res.end(); } // Chrome'un kendi istekleri
  let body = ''; for await (const c of req) body += c;
  const id = (req.headers['x-api-key'] ?? req.headers.authorization).replace(/^(Bearer )?test-/, ''); // her servise ayrı anahtar veriliyor
  const okHost = { gemini: 'google', deepseek: 'deepseek', groq: 'groq', openrouter: 'openrouter', claude: 'api.anthropic.com', openai: 'api.openai.com' }[id];
  if (!host.includes(okHost)) { failed++; console.log('HATA anahtar yanlış adrese gitti', id, host); }
  const json = JSON.parse(body), user = json.messages.at(-1).content, claude = id === 'claude';
  calls.push({ id, user, json, url: req.url, headers: req.headers, auth: req.headers.authorization });
  if (mode[id] === 'ilkModelDolu' && json.model.includes('3.1')) { res.statusCode = 429; return res.end('{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}'); }
  if (mode[id] === 'asili') return; // hiç yanıt verme
  if (mode[id] === 'bilgisiz' && json.stream_options) { res.statusCode = 400; return res.end('{"error":{"message":"Unknown name stream_options"}}'); }
  if (mode[id] === '402') { res.statusCode = 402; return res.end('{"error":{"message":"Insufficient Balance"}}'); }
  if (mode[id] === 'bakiye') { res.statusCode = claude ? 400 : 429; return res.end(claude ? '{"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API"}}' : '{"error":{"type":"insufficient_quota","code":"credit_balance_exhausted","message":"No balance"}}'); }
  if (mode[id] === 'efor' && (json.output_config || json.reasoning_effort)) { res.statusCode = 400; return res.end('{"error":{"message":"This model does not support the effort parameter"}}'); }
  if (mode[id] === '429') { res.statusCode = 429; return res.end('{"error":{"message":"free-models-per-day"}}'); }
  const segs = user.split(/^\[\[(\d+)\]\] /m).slice(1);
  let out = '';
  const sys = json.system ?? json.messages[0].content;
  if (sys.startsWith('You explain')) out = 'Bu bölüm **kitaplığın** ne sakladığını anlatır. `SQL` ile sorgulanır, örneğin bir fotoğraf ararken.';
  if (sys.startsWith('You are a dictionary')) out = 'TR: yararlanmak\nNOT: Bir şeyi kendi yararına kullanmak anlamına gelir.';
  for (let i = 0; i < segs.length; i += 2) {
    let t = segs[i + 1].trim();
    if (mode[id] === 'partial' && i === 0 && segs.length > 2) continue;
    if (t.includes('Same')) { out += `[[${segs[i]}]] ${t}\n`; continue; }
    if (/tiketsiz/.test(mode[id])) t = t.replace('We listed', 'We <g>listed</g>');
    if (mode[id] === 'hepEtiketsiz' || (mode[id] === 'etiketsiz' && !calls.slice(0, -1).some((c) => c.user.includes('photos with <x2>')))) t = t.replace('<x3>PC01</x3>', '');
    if (t.includes('evil')) t = '<img src=x onerror="window.calisti=1"> <g9>bozuk <x1> etiket';
    t = t.replace('>all<', '>tüm<').replace('>dir photos /s<', '>fotoğraf klasörü<').replace('>PC01<', '>BOZUK<').replace('>43%<', '>%43<');
    out += `[[${segs[i]}]] ÇV ${user.startsWith('A reader found') && mode[id] !== 'ayni' ? json.model + ' ' : ''}${t}\n`;
  }
  const usage = { prompt_tokens: 1000, prompt_cache_hit_tokens: 400, completion_tokens: 500 };
  if (mode[id] === 'tekYanit') { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ choices: [{ message: { content: out } }], usage })); }
  res.setHeader('content-type', 'text/event-stream');
  if (claude) { // Messages API olayları
    const send = (o) => res.write(`event: ${o.type}\ndata: ${JSON.stringify(o)}\n\n`);
    send({ type: 'message_start', message: { id: 'msg_1', content: [], usage: { input_tokens: 600, cache_read_input_tokens: 400, cache_creation_input_tokens: 0, output_tokens: 1 } } });
    send({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } });
    send({ type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'x' } });
    send({ type: 'content_block_stop', index: 0 });
    send({ type: 'ping' });
    if (mode[id] === 'ret') { send({ type: 'message_delta', delta: { stop_reason: 'refusal' }, usage: { output_tokens: 1 } }); return res.end(); }
    for (const piece of out.match(/[^]{1,23}/g) ?? []) {
      send({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: piece } });
      if (mode[id] === 'bozulan') { send({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }); return res.end(); }
    }
    send({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { input_tokens: null, output_tokens: 500 } });
    send({ type: 'message_stop' });
    return res.end();
  }
  const slow = mode[id] === 'yavasIlk' ? (calls.filter((c) => c.id === id).length === firstSlow ? 45 : 4) : 0;
  for (const piece of out.match(/[^]{1,23}/g) ?? []) {
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\r\n\r\n`);
    if (slow) await sleep(slow);
  }
  if (json.stream_options) res.write(`data: ${JSON.stringify({ choices: [], usage })}\n\n`);
  res.end('data: [DONE]\n\n');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

// ── Chrome (CDP, boru üzerinden) ──
const chrome = spawn(process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', [
  '--headless=new', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', `--user-data-dir=${join(tmp, 'p')}`,
  '--no-first-run', '--no-default-browser-check', '--ignore-certificate-errors', '--window-size=1200,2000',
  `--host-resolver-rules=MAP * 127.0.0.1:${port}`, 'about:blank',
], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
let onEvent = () => {};
let seq = 0, buf = ''; const waiting = new Map();
chrome.stdio[4].setEncoding('utf8').on('data', (d) => {
  buf += d; let i;
  while ((i = buf.indexOf('\0')) >= 0) {
    const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    if (!m.id) { onEvent(m); continue; }
    { const [ok, no] = waiting.get(m.id); m.error ? no(new Error(m.error.message)) : ok(m.result); }
  }
});
const cdp = (method, params = {}, sessionId) => new Promise((ok, no) => { waiting.set(++seq, [ok, no]); chrome.stdio[3].write(JSON.stringify({ id: seq, method, params, sessionId }) + '\0'); });
const attach = async (targetId) => (await cdp('Target.attachToTarget', { targetId, flatten: true })).sessionId;
const ev = async (sid, expression) => {
  const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, sid);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};
const open = async (url) => { const { targetId } = await cdp('Target.createTarget', { url }); const sid = await attach(targetId); await cdp('Page.enable', {}, sid); await sleep(1500); return { sid, targetId }; };
// Sabit süre yerine: çeviri bitip 700 ms boyunca yeni istek gelmeyene kadar bekle (en çok 12 sn).
// Sayfada hiç çeviri yoksa sayfa henüz yükleniyor olabilir: en çok 8 sn ilk çeviriyi bekle.
const settle = async (sid, expect = true) => {
  let last = '', since = Date.now();
  for (const t0 = Date.now(); Date.now() - t0 < 12000; await sleep(100)) {
    const now = `${calls.length}/${await ev(sid, 'document.readyState + document.querySelectorAll("body satiralti-t").length + "/" + document.querySelectorAll("satiralti-t[data-wait], satiralti-t[data-live]").length').catch(() => Math.random())}`;
    if (now !== last || !now.endsWith('/0')) { last = now; since = Date.now(); } else if (Date.now() - since > 700 && (!expect || !now.includes('complete0/') || Date.now() - t0 > 8000)) return;
  }
};
const shot = async (sid, name) => { if (shots) writeFileSync(join(shots, name), Buffer.from((await cdp('Page.captureScreenshot', {}, sid)).data, 'base64')); };

try {
  // Site izni penceresi başsız Chrome'da onaylanamaz: deneme sitesinin izni eklentinin geçici kopyasına yazılır.
  const copy = join(tmp, 'eklenti'), mf = join(copy, 'manifest.json');
  cpSync(join(here, '..', 'eklenti'), copy, { recursive: true });
  const manifest = JSON.parse(readFileSync(mf, 'utf8'));
  manifest.host_permissions.push('https://rehber.example/*');
  writeFileSync(mf, JSON.stringify(manifest));
  const { id: ext } = await cdp('Extensions.loadUnpacked', { path: copy });
  await sleep(1500);
  const opt = await open(`chrome-extension://${ext}/options.html`);
  check('ayar sayfası açılıyor', (await ev(opt.sid, 'document.querySelectorAll("#providers .card").length')) === 6);

  check('hazır gelen otomatik site yok', await ev(opt.sid, `import('./settings.js').then(m=>m.getSettings()).then(s=>s.sites.length)`) === 0);
  await ev(opt.sid, `import('./settings.js').then(m=>m.updateSettings(s=>{s.sites=['https://rehber.example/*']}))`); await sleep(400);

  let page, before, ids, r;
  if (part === 'guncelle') {
    // Yeni sürüm: gerçek dosyalar, artı değişmiş bir dosya, yeni bir dosya ve yükseltilmiş sürüm numarası
    const sha = (b) => createHash('sha256').update(b).digest('hex');
    const now = manifest.version, next = '99.1.0', list = JSON.parse(readFileSync(join(here, '..', 'surum.json'), 'utf8'));
    check('surum.json eklentiyle aynı', list.surum === now && Object.entries(list.dosyalar).every(([f, h]) => sha(readFileSync(join(here, '..', 'eklenti', f))) === h), 'node test/paketle.mjs çalıştırılmamış');
    const files = new Map(Object.keys(list.dosyalar).map((f) => [f, readFileSync(join(copy, f))]));
    files.set('manifest.json', Buffer.from(JSON.stringify({ ...manifest, version: next })));
    files.set('ui.css', Buffer.concat([files.get('ui.css'), Buffer.from('\n/* yeni */\n')]));
    files.set('yeni/dosya.js', Buffer.from('// yeni\n'));
    const publish = (v, over = {}) => {
      depo.clear();
      for (const [f, b] of files) depo.set(`/recepyagmur/satiralti/v${v}/eklenti/${f}`, b);
      depo.set('/recepyagmur/satiralti/main/surum.json', JSON.stringify({ surum: v, notlar: 'Deneme notu', dosyalar: Object.fromEntries([...files].map(([f, b]) => [f, sha(b)])), ...over }));
    };
    const msg = (sid) => ev(sid, `document.getElementById('updateMsg').textContent`);
    const press = async (sid, id) => { await ev(sid, `document.getElementById('${id}').click()`); for (let i = 0; i < 50; i++) { await sleep(150); if (!/…|^$/.test(await msg(sid))) break; } return msg(sid); };
    const disk = (f) => readFileSync(join(copy, f), 'utf8');

    publish(now);
    check('güncelken öyle diyor', (await press(opt.sid, 'check')).startsWith('Güncel'), await msg(opt.sid));
    check('güncelken düğme gizli', await ev(opt.sid, `document.getElementById('update').hidden`));
    depo.clear();
    check('sürüm bilgisi yoksa anlaşılır hata', (await press(opt.sid, 'check')).includes('404'), await msg(opt.sid));
    publish(next, { dosyalar: { 'manifest.json': 'x', '../disari.js': 'x' } });
    check('klasör dışına çıkan dosya adı reddediliyor', (await press(opt.sid, 'check')).includes('okunamadı'), await msg(opt.sid));
    publish(next);
    await ev(opt.sid, `document.getElementById('check').click()`); await sleep(600);
    check('yeni sürüm ve notu görünüyor', await ev(opt.sid, `!document.getElementById('update').hidden && document.getElementById('news').textContent`) === `Yeni sürüm ${next}: Deneme notu`, await ev(opt.sid, `document.getElementById('news').textContent`));
    const n = depoCalls.length, pop = await open(`chrome-extension://${ext}/popup.html`);
    check('pencere yeni sürümü gösteriyor, yeniden sormadan', await ev(pop.sid, `!document.getElementById('update').hidden && document.getElementById('update').textContent`) === `Yeni sürüm var: ${next}` && depoCalls.length === n, depoCalls.slice(n));
    await cdp('Target.closeTarget', { targetId: pop.targetId });

    // Klasör seçme ve izin pencereleri başsız Chrome'da onaylanamaz. Yerlerine diske yazan bir taklit konur;
    // indirme, doğrulama, doğru klasörü tanıma, yazma, geri alma ve yeniden başlatma gerçektir.
    await cdp('Runtime.enable', {}, opt.sid);
    await cdp('Runtime.addBinding', { name: 'disk' }, opt.sid);
    let broken = '';
    onEvent = (m) => {
      if (m.method !== 'Runtime.bindingCalled') return;
      const { n, op, path, data } = JSON.parse(m.params.payload);
      let out = null;
      try {
        if (op === 'var') out = existsSync(path) && statSync(path).isDirectory() === data;
        if (op === 'klasor') mkdirSync(path, { recursive: true });
        if (op === 'oku') out = readFileSync(path, 'base64');
        if (op === 'yaz') { if (broken && path.endsWith(broken)) { broken = ''; throw new Error('disk dolu'); } writeFileSync(path, Buffer.from(data, 'base64')); }
        if (op === 'sil') rmSync(path);
      } catch (e) { out = { hata: e.message }; }
      ev(m.sessionId, `diskYanit(${n}, ${JSON.stringify(out)})`).catch(() => {});
    };
    await ev(opt.sid, `void (() => {
      let n = 0; const bekleyen = new Map();
      window.diskYanit = (i, r) => { const [ok, no] = bekleyen.get(i); r?.hata ? no(new Error(r.hata)) : ok(r); };
      const d = (op, path, data) => new Promise((ok, no) => { bekleyen.set(++n, [ok, no]); disk(JSON.stringify({ n, op, path, data })); });
      const entry = async (path, dir, create) => { if (!await d('var', path, dir)) { if (!create) throw new DOMException('yok', 'NotFoundError'); await d(dir ? 'klasor' : 'yaz', path, ''); } };
      const file = (path) => ({
        getFile: async () => new Blob([Uint8Array.from(atob(await d('oku', path)), (c) => c.charCodeAt(0))]),
        createWritable: async () => { const parts = []; return { write: async (x) => { parts.push(x); }, close: async () => { let t = ''; for (const b of new Uint8Array(await new Blob(parts).arrayBuffer())) t += String.fromCharCode(b); await d('yaz', path, btoa(t)); } }; },
      });
      const dir = (path) => ({
        path, requestPermission: async () => 'granted', removeEntry: (x) => d('sil', path + '/' + x),
        getDirectoryHandle: async (x, o) => { await entry(path + '/' + x, true, o?.create); return dir(path + '/' + x); },
        getFileHandle: async (x, o) => { await entry(path + '/' + x, false, o?.create); return file(path + '/' + x); },
      });
      window.sec = (path) => { window.showDirectoryPicker = async () => { if (!path) throw new DOMException('vazgeçildi', 'AbortError'); return dir(path); }; };
      const put = IDBObjectStore.prototype.put; // taklit klasör saklanamaz, yolu saklanır
      IDBObjectStore.prototype.put = function (v, k) { return put.call(this, v?.path ? v.path : v, k); };
    })()`);
    const pick = (path) => ev(opt.sid, `new Promise((ok) => { const r = indexedDB.open('guncelle', 1); r.onupgradeneeded = () => r.result.createObjectStore('k'); r.onsuccess = () => { r.result.transaction('k', 'readwrite').objectStore('k').delete('klasor').onsuccess = ok; }; }).then(() => sec(${JSON.stringify(path.replaceAll('\\', '/'))}))`);
    const old = disk('background.js'), oldCss = disk('ui.css');
    const untouched = () => JSON.parse(disk('manifest.json')).version === now && disk('ui.css') === oldCss && !existsSync(join(copy, 'yeni')) && !existsSync(join(copy, 'guncelleme-denemesi.txt'));

    await pick('');
    check('klasör seçilmezse vazgeçiyor', (await press(opt.sid, 'update')).startsWith('Klasör seçilmedi') && untouched(), await msg(opt.sid));
    const twin = join(tmp, 'kopya'); cpSync(copy, twin, { recursive: true });
    await pick(twin);
    check('aynı eklentinin başka kopyasını güncellemiyor', (await press(opt.sid, 'update')).startsWith('Burası eklentinin') && untouched() && !existsSync(join(twin, 'yeni')) && !existsSync(join(twin, 'guncelleme-denemesi.txt')), await msg(opt.sid));
    depo.set(`/recepyagmur/satiralti/v${next}/eklenti/ui.css`, 'bozuk');
    await pick(copy);
    check('bozuk inen dosyada hiçbir şey değişmiyor', (await press(opt.sid, 'update')).includes('doğrulanamadı (ui.css)') && untouched(), await msg(opt.sid));
    publish(next);
    await pick(copy); broken = '/ui.css';
    r = await press(opt.sid, 'update');
    check('yazma yarıda kalırsa eski sürüm geri geliyor', r.includes('eski sürüm geri kondu') && disk('background.js') === old && disk('ui.css') === oldCss && JSON.parse(disk('manifest.json')).version === now, r);

    await ev(opt.sid, `import('./settings.js').then(m=>m.updateSettings(s=>{s.providers.gemini.key='test-gemini'}))`);
    const x = await open('chrome://extensions'); // elle kuranlarda bu mod zaten açıktır; kapalıyken Chrome eklentiyi yeniden açmaz
    await ev(x.sid, `new Promise((ok) => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }, ok))`);
    await cdp('Target.activateTarget', { targetId: opt.targetId });
    await pick(tmp); // bir üst klasör seçilse de içindeki eklenti klasörü bulunmalı
    await ev(opt.sid, `document.getElementById('update').click()`);
    let done;
    for (let i = 0; i < 60 && !done; i++) { await sleep(200); done = (await cdp('Target.getTargets')).targetInfos.find((t) => t.url.includes('/options.html') && t.targetId !== opt.targetId); }
    check('dosyalar klasöre yazıldı', JSON.parse(disk('manifest.json')).version === next && disk('ui.css').endsWith('/* yeni */\n') && disk('yeni/dosya.js') === '// yeni\n' && !existsSync(join(copy, 'guncelleme-denemesi.txt')));
    check('eklenti yeni sürümle yeniden açıldı', !!done, (await cdp('Target.getTargets')).targetInfos.map((t) => t.type + ' ' + t.url));
    if (done) {
      const sid = await attach(done.targetId); await sleep(900);
      check('yeni sürüm çalışıyor ve sonucu söylüyor', await ev(sid, `chrome.runtime.getManifest().version`) === next && (await msg(sid)).startsWith(`${next} kuruldu`), await msg(sid));
      check('güncelleyince anahtar duruyor', await ev(sid, `import('./settings.js').then(m=>m.getSettings()).then(s=>s.providers.gemini.key)`) === 'test-gemini');
      check('güncelledikten sonra düğme gizli', await ev(sid, `document.getElementById('update').hidden`));
      await cdp('Page.enable', {}, sid); await shot(sid, 'guncelleme.png');
    }
    throw null; // kalan adımlar eski sayfayı kullanır
  }

  if (part === 'temel') {
  page = await open('https://rehber.example/guide/1'); await settle(page.sid, false);
  check('anahtar yokken istek gitmiyor', calls.length === 0, calls.length);
  check('anahtar yokken sayfada kalıntı yok', (await ev(page.sid, 'document.querySelectorAll("body satiralti-t").length')) === 0);
  await cdp('Target.closeTarget', { targetId: page.targetId });
  }

  await ev(opt.sid, `(async()=>{const m=await import('./settings.js');await m.updateSettings(s=>{for(const k of ['deepseek','gemini','groq','openrouter'])s.providers[k].key='test-'+k;${part === 'yedek' || part === 'akis' ? "s.order=['gemini','groq','openrouter','deepseek']" : ''}})})()`); // bu iki bölüm Gemini'den başlayan yedeklemeyi dener
  const T = (id) => `[...document.querySelectorAll('#${id} > satiralti-t')].map(x=>x.textContent).join('|')`;

  page = await open('https://rehber.example/guide/1'); await settle(page.sid);
  const get = (id) => ev(page.sid, T(id));
  const reset = (extra = '') => ev(opt.sid, `(async()=>{await chrome.runtime.sendMessage({type:'clearCache'});await chrome.storage.session.remove('cool');${extra}})()`);
  const reset2 = () => ev(opt.sid, `chrome.runtime.sendMessage({type:'clearCache'})`); // bekleme süreleri kalır
  const reload = async () => { const n = calls.length; await cdp('Page.reload', {}, page.sid); await sleep(900); await settle(page.sid); return calls.slice(n).map((c) => c.id); };

  if (part === 'temel') {
  await shot(page.sid, '1-sayfa.png');
  check('seçilen site otomatik çevriliyor, ilk servis DeepSeek', calls.length > 0 && calls.every((c) => c.id === 'deepseek' && c.json.model === 'deepseek-flash'), calls.map((c) => c.id));
  // Birden çok istek aynı anda çıkar; hepsi sıraya sayfadaki yerine göre girmeli.
  const place = await ev(page.sid, `(()=>{const t=document.querySelector('main').textContent.replace(/\\s+/g,' ');return ${JSON.stringify(calls.map((c) => c.user.match(/^\[\[1\]\] (.*)$/m)[1].split('<')[0].trim()).filter(Boolean))}.map(s=>t.indexOf(s))})()`);
  // İlk iki istek aynı anda çıkar, varış sıraları değişebilir; ekrandaki sırayı 'akis' bölümü denetler.
  const top = '[[1]] ' + (await ev(page.sid, `document.getElementById('t1').firstChild.nodeValue.trim()`));
  check('çeviri sayfanın üstünden başlıyor', calls.slice(0, 2).some((c) => c.user.includes(top)), place);
  const segsOf = (u) => u.slice(u.search(/^\[\[1\]\] /m));
  check('ekrandaki yazı küçük parçalarla isteniyor', segsOf(calls[0].user).length < 1700, segsOf(calls[0].user).length);
  const ctx = (c) => c.user.slice(0, c.user.search(/^\[\[1\]\] /m));
  check('her istekte başlıklı bağlam var ve kısa', calls.every((c) => ctx(c).startsWith('Context only') && ctx(c).includes('Page headings: ') && ctx(c).includes('What a library does') && ctx(c).length < 2200), calls.map((c) => ctx(c).length));
  check('ilk istekte önceki yazı yok', !ctx(calls.find((c) => c.user.includes(top))).includes('Text before'));
  check('bağlamda menü, kod ve form yazısı yok', await ev(page.sid, `(()=>{const c=${JSON.stringify(calls.map(ctx).join(' '))};return [...document.querySelectorAll('.side a, .side li, pre, button, #cerez')].map(e=>e.textContent.trim()).filter(t=>t.length>12&&c.includes(t))})()`).then((x) => x.length === 0));
  check('bağlam sayfaya basılmadı', await ev(page.sid, `![...document.querySelectorAll('satiralti-t')].some(o=>/Context only|Text before|Page headings/.test(o.textContent))`));
  for (const id of ['t1', 'h2a', 'p1', 'li1', 'li1a', 'li2', 'near', 'td2']) check(`çevrildi: ${id}`, (await get(id)).startsWith('ÇV'), await get(id));
  for (const id of ['tr', 'td1', 'onlycode', 'connect', 'ph', 'pd', 'pi', 'far', 'late']) check(`çevrilmedi: ${id}`, (await get(id)) === '', await get(id));
  check('kenar menü ve kod çevrilmedi', await ev(page.sid, '!document.querySelector(".side satiralti-t, pre satiralti-t, button satiralti-t")'));
  check('aynı kalan çeviri basılmadı', (await get('same')) === '');
  check('satır içi gösterilen başlık çevrildi', (await get('wiki')) === 'ÇV Wiki style heading', await get('wiki'));
  check('bağlantı başlık çevrildi', (await get('mdn')).startsWith('ÇV'), await get('mdn'));
  check('formüllü paragraf tek parça', await ev(page.sid, `document.querySelectorAll('#math > satiralti-t').length===1 && document.querySelectorAll('#math > satiralti-t math').length===2`), await get('math'));
  check('gizli yazı başlığa karışmadı', (await get('hid')) === 'ÇV Heading with hidden text', await get('hid'));
  check('tarih satırı atlandı', (await get('date')) === '');
  check('çerez kutusu atlandı', await ev(page.sid, `!document.querySelector('#cerez satiralti-t')`));
  check('makaledeki not kutusu çevrildi', (await get('notic')).startsWith('ÇV'));
  check('cevap kutulu soru çevrildi', (await get('soru')).startsWith('ÇV'));
  check('üst duyuru şeridi atlandı', (await get('serit')) === '');
  check('kaynakça atlandı', await ev(page.sid, `!document.querySelector('.references satiralti-t')`));
  check('başlıktaki # atıldı', (await get('h2a')) === 'ÇV What a library does', await get('h2a'));
  check('çeviri # işaretinden sonra geliyor', await ev(page.sid, `document.querySelector('#h2a > satiralti-t').previousElementSibling?.className==='anchor'`));
  const vurgu = await get('vurgu');
  check('kod gibi gösterilen sıradan sözcük çevrildi, komut ve ad değişmedi', vurgu.includes('listed tüm the') && vurgu.includes('dir photos /s') && vurgu.includes('PC01') && vurgu.includes('%43 of') && !/BOZUK|fotoğraf klasörü/.test(vurgu), vurgu);
  check('satır içi kod ve bağlantı korundu', await ev(page.sid, `(()=>{const o=document.querySelector('#p1 > satiralti-t');return o.querySelectorAll('code').length===2&&o.querySelector('a').getAttribute('href')==='/intro'&&!o.querySelector('[id],[onclick]')&&!!o.querySelector('strong')})()`), await ev(page.sid, `document.querySelector('#p1 > satiralti-t')?.innerHTML`));
  check('liste çevirisi iç listeden önce', await ev(page.sid, `document.querySelector('#li1 > satiralti-t').nextElementSibling?.tagName==='UL'`));
  check('yanıttaki HTML çalışmıyor', await ev(page.sid, `!window.calisti && !document.querySelector('#evil img') && document.querySelector('#evil > satiralti-t').textContent.includes('<img')`));

  const nearTop = await ev(page.sid, `document.getElementById('alt').getBoundingClientRect().top - innerHeight`);
  check('ekranın altındaki yazı kaydırmadan hazır', nearTop > 300 && nearTop < 900 && (await get('alt')).startsWith('ÇV'), [nearTop, await get('alt')]);
  const jumpFrom = calls.length;
  await ev(page.sid, `document.getElementById('scroll').scrollTo(0,99999)`); await sleep(500); await settle(page.sid);
  check('kaydırınca uzaktaki metin çevrildi', (await get('far')).startsWith('ÇV') && (await get('late')).startsWith('ÇV'), await get('far'));
  const gap = await ev(page.sid, `-document.getElementById('ust').getBoundingClientRect().bottom`); // ekranın ne kadar üstünde
  const jump = segsOf(calls[jumpFrom]?.user ?? '[[1]] ');
  const late = calls.slice(jumpFrom).map(ctx);
  check('sonraki isteklerde önceki yazı çevirisiyle var', late.some((c) => /Text before: .+\nIts translation: ÇV /.test(c)), late);
  check('atlayınca önce ekrandaki çevriliyor', jump.includes('Far away section') && jump.includes('just above') && jump.indexOf('Far away section') < jump.indexOf('just above'), [gap, jump.slice(-300)]);
  await ev(page.sid, `document.getElementById('scroll').scrollTo(0,0)`);

  // SPA: içerik yer değiştirince yeni metin çevrilmeli, eskisi kalmamalı
  await ev(page.sid, `document.getElementById('near').firstChild.nodeValue='Completely new sentence after navigation happened.'`); await sleep(1500); await settle(page.sid);
  check('değişen metin yeniden çevrildi', (await get('near')) === 'ÇV Completely new sentence after navigation happened.', await get('near'));

  // Önbellek
  before = calls.length;
  await cdp('Page.reload', {}, page.sid); await sleep(900); await settle(page.sid);
  check('yeniden yüklemede API çağrısı yok', calls.length === before && (await get('p1')).startsWith('ÇV'), calls.slice(before).map((c) => c.user));

  // 0.1.0 ayarlarından geçiş
  const old = await ev(opt.sid, `(async()=>{const m=await import('./settings.js');const k=await chrome.storage.local.get('settings');
    await chrome.storage.local.set({settings:{version:7,order:['gemini','openrouter','groq','deepseek'],providers:{deepseek:{enabled:true,key:'eski',model:'deepseek-flash'},gemini:{enabled:true,key:'',model:'gemini-3.1-flash-lite, gemini-3.6-flash, gemini-3.5-flash-lite'}}}});
    const s=await m.getSettings();await chrome.storage.local.set(k);return s})()`);
  check('eski ayarlar taşınıyor', old.order.join() === 'deepseek,gemini,openrouter,groq,claude,openai' && old.providers.deepseek.key === 'eski' && old.providers.gemini.model.includes('3.1-flash-lite'), old);

  const cleaned = await ev(opt.sid, `(async()=>{const m=await import('./settings.js');const k=await chrome.storage.local.get('settings');
    await chrome.storage.local.set({settings:{version:9,glossary:'benim terimim\\nengagement = çalışma\\nengagement = nişan'}});
    const s=await m.getSettings();await chrome.storage.local.set(k);return s.glossary})()`);
  check('eski hazır listedeki hatalı karşılık ayıklanıyor, kullanıcınınki kalıyor', cleaned === 'benim terimim\nengagement = nişan', cleaned);

  // Kullanım sayacı
  const usage = await ev(opt.sid, `chrome.storage.local.get('usage').then(r=>Object.values(r.usage)[0].deepseek)`);
  // Bugün + bu ayın başka bir günü toplanmalı, geçen ay sayılmamalı.
  const sums = await ev(opt.sid, `(async()=>{const m=await import('./settings.js');const k=await chrome.storage.local.get('usage');const t=m.today(),ay=t.slice(0,7);
    const r=(usd)=>({req:1,in:1,out:1,usd});await chrome.storage.local.set({usage:{[t]:{deepseek:r(0.1),gemini:r(0)},[ay+(t.endsWith('-02')?'-03':'-02')]:{deepseek:r(12.25)},'2020-01-05':{deepseek:r(9)}}});return k})()`);
  const pop = await open(`chrome-extension://${ext}/popup.html`); await sleep(500);
  const cost = await ev(pop.sid, `document.getElementById('cost').textContent`);
  check('küçük pencerede bugün ve bu ay yazıyor', cost === 'Bugün: 0.100 $ · Bu ay: 12.350 $', cost);
  await cdp('Emulation.setDeviceMetricsOverride', { width: 338, height: 230, deviceScaleFactor: 2, mobile: false }, pop.sid);
  check('tutar tek satıra sığıyor', await ev(pop.sid, `document.getElementById('cost').getClientRects().length===1&&document.getElementById('cost').offsetHeight<26`), await ev(pop.sid, `document.getElementById('cost').offsetHeight`));
  await shot(pop.sid, '3-pencere.png');
  const opt2 = await open(`chrome-extension://${ext}/options.html`); await sleep(400);
  check('ayarlarda da yazıyor', (await ev(opt2.sid, `document.getElementById('spent').textContent`)) === cost);
  await ev(opt.sid, `chrome.storage.local.set(${JSON.stringify(sums)})`);
  check('harcama sayılıyor', usage.req === calls.length && usage.in > 0 && usage.usd > 0, usage);

  }

  // Sayfadaki kutu (kapalı gölge kökü) ve seçim için ortak yardımcılar
  const tabId = () => ev(opt.sid, `chrome.tabs.query({url:'https://rehber.example/*'}).then(t=>t[0].id)`);
  const nodes = async () => {
    const { root } = await cdp('DOM.getDocument', { depth: -1, pierce: true }, page.sid);
    const all = (n) => [n, ...[...(n.children ?? []), ...(n.shadowRoots ?? [])].flatMap(all)];
    return all(root);
  };
  const press = async (label) => {
    const b = (await nodes()).find((n) => n.nodeName === 'BUTTON' && n.children?.[0]?.nodeValue === label);
    const { model } = await cdp('DOM.getBoxModel', { nodeId: b.nodeId }, page.sid);
    for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x: model.content[0] + 5, y: model.content[1] + 5, button: 'left', clickCount: 1 }, page.sid);
    await sleep(300);
  };
  const bar = async () => (await nodes()).find((n) => n.attributes?.includes('bar'))?.children?.[0]?.children?.[0]?.nodeValue ?? '';
  const choose = async (sel, word, kind = 'term') => { // yazıda sözcüğü seç, menü iletisini yolla
    await ev(page.sid, `(()=>{const w=document.createTreeWalker(document.querySelector(${JSON.stringify(sel)}),4);for(let n;n=w.nextNode();){const i=n.nodeValue.indexOf(${JSON.stringify(word)});if(i>=0){const r=document.createRange();r.setStart(n,i);r.setEnd(n,i+${word.length});getSelection().removeAllRanges();getSelection().addRange(r);return}}})()`);
    await ev(opt.sid, `chrome.runtime.sendMessage({type:'tell',tabId:${await tabId()},msg:{type:'${kind}',text:${JSON.stringify(word)}}})`); await sleep(300);
  };
  // Kutunun bütün yazısı ve düğmeleri
  const box = async () => {
    const b = (await nodes()).find((n) => n.attributes?.includes('bar'));
    const text = (n) => (n.nodeType === 3 ? n.nodeValue : (n.children ?? []).map(text).join('|'));
    return b ? text(b) : '';
  };
  const boxDone = async () => { for (let k = 0; k < 40; k++) { const t = await box(); if (t && !/Düşünüyor…|Çevriliyor…|bakılıyor…/.test(t)) return t; await sleep(100); } return box(); };
  const send = async (msg) => { await ev(opt.sid, `chrome.runtime.sendMessage({type:'tell',tabId:${await tabId()},msg:${JSON.stringify(msg)}})`); await sleep(300); };

  if (part === 'secim') {
    for (const id of ['explain', 'selection', 'word']) check(`sağ tık menüsünde var: ${id}`, await ev(opt.sid, `chrome.contextMenus.update('${id}',{enabled:true}).then(()=>true,()=>false)`));
    before = calls.length;
    await choose('#p1', 'stores information about photos and albums', 'selection');
    let t = await boxDone();
    check('seçilen yazı çevriliyor, kalanı gitmiyor', calls.length === before + 1 && t.includes('ÇV stores information about photos and albums') && calls.at(-1).user.endsWith('[[1]] stores information about photos and albums'), [t, calls.at(-1)?.user]);
    check('seçime paragrafı bağlam olarak gidiyor', calls.at(-1).user.includes('Page title:') && calls.at(-1).user.includes('widely used in companies'), calls.at(-1).user);
    await press('Basitçe açıkla'); t = await boxDone();
    check('çevirinin kutusundan açıklama isteniyor', t.includes('Bu bölüm kitaplığın') && calls.at(-1).json.messages[0].content.startsWith('You explain') && calls.at(-1).user.endsWith('stores information about photos and albums'), t);
    check('açıklamada Markdown işareti yok', !/\*\*|`/.test(t), t);
    await shot(page.sid, '8-aciklama.png');
    // Birden çok paragraf seçilince araya giren çevirilerimiz gönderilmemeli
    await ev(page.sid, `(()=>{const r=document.createRange();r.setStart(document.getElementById('h2a').firstChild,0);r.setEndAfter(document.querySelector('#p1 > satiralti-t'));const s=getSelection();s.removeAllRanges();s.addRange(r)})()`);
    before = calls.length;
    await send({ type: 'selection', text: 'x' }); t = await boxDone();
    check('çok paragraflı seçim ayrı ayrı çevriliyor, eski çeviri karışmıyor', calls.length === before + 1 && !/ÇV/.test(calls.at(-1).user.split('Segments to translate:')[1]) && /\[\[2\]\]/.test(calls.at(-1).user), [t, calls.at(-1)?.user]);
    // Seçim olmadan sağ tık: tıklanan paragraf
    const explainAt = async (sel) => {
      await ev(page.sid, 'getSelection().removeAllRanges()');
      const pt = await ev(page.sid, `(()=>{const b=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return {x:b.left+20,y:b.top+10}})()`);
      for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, ...pt, button: 'right', clickCount: 1 }, page.sid);
      await ev(page.sid, 'getSelection().removeAllRanges()'); before = calls.length;
      await send({ type: 'explain', text: '' }); return boxDone();
    };
    t = await explainAt('#li1');
    check('seçim yokken tıklanan yazı açıklanıyor', calls.length === before + 1 && /Explain this passage:\nUsers can add photos/.test(calls.at(-1).user), [t, calls.at(-1)?.user]);
    t = await explainAt('#li1');
    check('aynı açıklama ikinci kez ücret yazmıyor', calls.length === before && t.includes('Bu bölüm kitaplığın'), t);
    before = calls.length;
    await choose('#li1 > satiralti-t', 'ÇV', 'word'); t = await boxDone();
    check('çeviriden sözcük eklenmiyor', calls.length === before && t.includes('İngilizce yazıdan'), t);
    // Çeviri kapalıyken ve servis yokken
    await send({ type: 'stop' });
    await choose('#li1', 'camera', 'selection'); t = await boxDone();
    check('çeviri kapalıyken de çalışıyor', t.includes('yararlanmak') && !(await ev(page.sid, `!!document.querySelector('#p1 > satiralti-t')`)), t);
    for (const k in mode) mode[k] = '429';
    await choose('#p1', 'widely used', 'explain'); t = await boxDone();
    check('servis yoksa nedeni yazıyor', t.includes('Yanıt alınamadı'), t);
  }

  if (part === 'defter') {
    const words = () => ev(opt.sid, `chrome.storage.local.get('words').then(r=>r.words??[])`);
    await ev(page.sid, `document.getElementById('near').firstChild.nodeValue='First we stop here. Teams leverage feedback to move on. They leverage it again later.'`); await sleep(1200); await settle(page.sid);
    await choose('#near', 'leverage', 'word'); let t = await boxDone();
    let list = await words();
    check('sözcük cümlesi ve anlamıyla ekleniyor', list.length === 1 && list[0].word === 'leverage' && list[0].tr === 'yararlanmak' && list[0].note.startsWith('Bir şeyi') && list[0].sentence === 'Teams leverage feedback to move on.', [t, list]);
    check('modele geçtiği cümle gidiyor', calls.at(-1).user.includes('Sentence: Teams leverage feedback to move on.') && calls.at(-1).user.endsWith('Word: leverage'), calls.at(-1).user);
    check('kutuda anlamı ve düğmeler var', t.includes('yararlanmak') && t.includes('Deftere eklendi') && t.includes('Defteri aç') && t.includes('Geri al'), t);
    check('adresin sorgu kısmı saklanmıyor', list[0]?.url === 'https://rehber.example/guide/1', list[0]?.url);
    before = calls.length;
    await choose('#near', 'leverage', 'word'); t = await boxDone();
    check('ikinci kez eklenmiyor, istek gitmiyor', calls.length === before && (await words()).length === 1 && t.includes('Zaten defterde'), t);
    await choose('#p1', 'widely', 'word'); await boxDone();
    await press('Geri al'); await sleep(300);
    check('geri al sözcüğü çıkarıyor', (await words()).length === 1 && (await box()) === '', await words());
    await choose('#p1', 'widely', 'word'); await boxDone();

    const d = await open(`chrome-extension://${ext}/defter.html`);
    const txt = (sel) => ev(d.sid, `document.querySelector('${sel}').innerText`);
    const key = async (k, code) => { for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key: k, code, text: type === 'keyDown' ? k : undefined }, d.sid); await sleep(250); };
    check('defterde sözcükler ve bekleyenler görünüyor', (await txt('#count')) === '2 sözcük' && (await txt('#card')).includes('2 sözcük bekliyor') && (await txt('#card')).includes('leverage') && !(await txt('#card')).includes('yararlanmak'), await txt('#card'));
    check('cümlede sözcük vurgulu', (await ev(d.sid, `document.querySelector('#card mark').textContent`)) === 'leverage');
    await key(' ', 'Space');
    check('boşluk anlamı gösteriyor', (await txt('#card')).includes('yararlanmak'), await txt('#card'));
    await cdp('Emulation.setDeviceMetricsOverride', { width: 900, height: 760, deviceScaleFactor: 1, mobile: false }, d.sid);
    await shot(d.sid, '9-defter.png');
    await key('2', 'Digit2');
    list = await words(); const lev = list.find((w) => w.word === 'leverage');
    check('bildim: bir gün sonraya', lev.step === 1 && Math.abs(lev.due - Date.now() - 864e5) < 60000 && (await txt('#card')).includes('widely'), lev);
    await key(' ', 'Space'); await key('1', 'Digit1');
    const wid = (await words()).find((w) => w.word === 'widely');
    check('bilmedim: yeniden soruluyor', wid.step === 0 && wid.due <= Date.now() && (await txt('#card')).includes('widely'), wid);
    await key(' ', 'Space'); await key('2', 'Digit2');
    check('hepsi bitince söylüyor', (await txt('#card')).includes('Bugünlük bitti'), await txt('#card'));
    // Aralıklar uzuyor, CSV formül çalıştırmıyor, yedekten birleşiyor
    const x = await ev(d.sid, `(async()=>{const m=await import('./defter.js');const days=[];let now=Date.now();for(let i=0;i<8;i++){await m.grade('leverage',true,now);const w=await m.findWord('leverage');days.push(Math.round((w.due-now)/864e5));now=w.due}
      const csv=m.toCsv([{word:'=1+1',tr:'a "b"',note:'',sentence:'',url:''}]);
      const s=await import('./yedek.js'),f=await s.seal({words:await m.getWords()},'deneme parolası 123');
      await chrome.storage.local.set({words:[{word:'widely',tr:'buradaki',due:5,step:2}]});
      await m.mergeWords((await s.unseal(f,'deneme parolası 123')).words);await m.mergeWords(undefined);
      await Promise.all(['a1','b1','c1','d1'].map(w=>m.addWord({word:w,tr:w})));
      return {days,csv,sizinti:f.includes('leverage'),words:await m.getWords()}})()`);
    check('tekrar aralığı uzuyor', x.days.join() === '3,7,14,30,60,120,120,120', x.days);
    check('CSV formül çalıştırmıyor', x.csv.includes(`"'=1+1","a ""b"""`), x.csv);
    check('yedekten birleşiyor, buradaki korunuyor, dosyada okunmuyor', !x.sizinti && x.words.find((w) => w.word === 'widely').tr === 'buradaki' && x.words.some((w) => w.word === 'leverage'), x.words);
    check('aynı anda eklenenler kaybolmuyor', x.words.length === 6, x.words.length);
    const pop = await open(`chrome-extension://${ext}/popup.html`); await sleep(400);
    check('küçük pencerede tekrar sayısı yazıyor', /Kelime defteri · \d+ tekrar/.test(await ev(pop.sid, `document.getElementById('words').textContent`)));
    await cdp('Emulation.setDeviceMetricsOverride', { width: 338, height: 290, deviceScaleFactor: 1, mobile: false }, pop.sid); await shot(pop.sid, '9-pencere.png');
  }

  if (part === 'terim') {
    const tab = await ev(opt.sid, `chrome.tabs.query({url:'https://rehber.example/*'}).then(t=>t[0].id)`);
    const list = () => ev(opt.sid, `import('./settings.js').then(m=>m.getSettings()).then(s=>s.glossary.split('\\n'))`);
    const inputs = async () => Promise.all((await nodes()).filter((n) => n.nodeName === 'INPUT' && n.attributes?.includes('spellcheck')).map(async (n) => {
      const { object } = await cdp('DOM.resolveNode', { nodeId: n.nodeId }, page.sid);
      return (await cdp('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: 'function(){return this.value}', returnByValue: true }, page.sid)).result.value;
    }));
    const type = async (t) => { await cdp('Input.insertText', { text: t }, page.sid); };
    check('sağ tık menüsünde "Terim ekle" var', await ev(opt.sid, `chrome.contextMenus.update('term',{enabled:true}).then(()=>true,()=>false)`));

    // 0.10 kayıtları: anahtarda bütün liste vardı. Sürüm geçişinden sonra da bulunmalı.
    await ev(opt.sid, `(async()=>{const c=await import('./cache.js'),{DEFAULT_GLOSSARY:g}=await import('./settings.js'),{PROMPT_VERSION:v}=await import('./providers.js');
      const src=${JSON.stringify([...new Set(calls.flatMap((x) => x.user.split(/^\[\[\d+\]\] /m).slice(1).map((t) => t.trim())))])};
      await c.clearAll();await c.putMany(await Promise.all(src.map(async t=>[await c.keyFor('v'+v+'\\n'+g,t),'ÇV eski '+t,'deepseek-flash'])));
      const {settings:s}=await chrome.storage.local.get('settings');s.version=8;delete s.oldGlossary;await chrome.storage.local.set({settings:s})})()`);
    ids = await reload();
    check('eski sürümün kayıtları ücretsiz bulunuyor', ids.length === 0 && (await get('p1')).startsWith('ÇV eski'), [ids, await get('p1')]);

    const old = await get('h2a');
    before = calls.length;
    await choose('#li1', 'camera');
    check('kutu seçilen sözcükle açılıyor', (await inputs()).join('|') === 'camera|', await inputs());
    await press('Kaydet');
    check('karşılık boşken kaydetmiyor', (await bar()).includes('Türkçesini yaz') && !(await list()).some((l) => l.startsWith('camera')), await bar());
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1200, height: 900, deviceScaleFactor: 1, mobile: false }, page.sid);
    await shot(page.sid, '7-terim.png');
    await cdp('Emulation.clearDeviceMetricsOverride', {}, page.sid);
    await type('kamera');
    await press('Kaydet'); await settle(page.sid);
    let sent = calls.slice(before);
    const segs = sent.flatMap((c) => c.user.split(/^\[\[\d+\]\] /m).slice(1));
    check('yalnızca o terimi içeren yazılar yeniden çevriliyor', segs.length > 0 && segs.every((t) => /camera/i.test(t)) && !(await get('li1')).includes('eski') && (await get('h2a')) === old, segs);
    check('terim modele gidiyor ve listede', sent[0]?.json.messages[0].content.includes('camera => kamera') && (await list()).includes('camera = kamera'));
    check('sonuç bildiriliyor', /"camera" listeye eklendi.*yeniden çevriliyor/.test(await bar()), await bar());
    ids = await reload();
    check('terim eklenince diğer kayıtlar geçerli kalıyor', ids.length === 0 && (await get('p1')).startsWith('ÇV eski') && !(await get('li1')).includes('eski'), ids);

    before = calls.length;
    await choose('#li1', 'camera');
    check('listedeki terimin karşılığı kutuda geliyor', (await inputs()).join('|') === 'camera|kamera', await inputs());
    await press('İngilizce kalsın'); await settle(page.sid);
    const now = await list();
    check('değiştirince eski satır kalmıyor', now.filter((l) => l.startsWith('camera')).join() === 'camera' && calls.length > before, now.slice(-3));

    await choose('#li1 > satiralti-t', 'ÇV');
    check('çeviriden Türkçe seçilince İngilizcesi soruluyor', (await inputs()).join('|') === '|ÇV', await inputs());
    before = calls.length;
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, page.sid); await sleep(300);
    check('Esc hiçbir şey kaydetmeden kapatıyor', (await inputs()).length === 0 && calls.length === before && (await list()).join() === now.join());
  }

  if (part === 'yeniden') {
    const tab = await ev(opt.sid, `chrome.tabs.query({url:'https://rehber.example/*'}).then(t=>t[0].id)`);
    const again = async (sel) => { // gerçek sağ tık, sonra menü öğesinin yolladığı ileti
      const pt = await ev(page.sid, `(()=>{const b=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return {x:b.left+20,y:b.top+10}})()`);
      for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, ...pt, button: 'right', clickCount: 1 }, page.sid);
      const n = calls.length;
      await ev(opt.sid, `chrome.runtime.sendMessage({type:'tell',tabId:${tab},msg:{type:'again'}})`);
      await sleep(300); await settle(page.sid);
      return calls.slice(n);
    };
    const boxText = async (press) => { // kapalı gölge kökündeki kutuyu oku, istenirse düğmesine bas
      const { root } = await cdp('DOM.getDocument', { depth: -1, pierce: true }, page.sid);
      const all = (n) => [n, ...[...(n.children ?? []), ...(n.shadowRoots ?? [])].flatMap(all)];
      const nodes = all(root), text = (n) => n?.children?.[0]?.nodeValue ?? '';
      const b = press && nodes.find((n) => n.nodeName === 'BUTTON' && text(n) === press);
      if (b) {
        const { model } = await cdp('DOM.getBoxModel', { nodeId: b.nodeId }, page.sid);
        for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x: model.content[0] + 5, y: model.content[1] + 5, button: 'left', clickCount: 1 }, page.sid);
        await sleep(400);
      }
      const bar = nodes.find((n) => n.attributes?.includes('bar'));
      return text(bar?.children?.[0]);
    };
    check('sağ tık menüsünde "Yeniden çevir" var', await ev(opt.sid, `chrome.contextMenus.update('again',{enabled:true}).then(()=>true,()=>false)`));
    const first = await get('p1'), h = await get('h2a');
    let c = await again('#p1');
    check('yeniden çevir: tek yazı, başka model', c.length === 1 && c[0].json.model === 'gemini-3.1-flash-lite' && !c[0].user.includes('[[2]]'), c.map((x) => [x.json.model, x.user]));
    check('eski çeviri modele gösteriliyor, bağlam da var', c[0]?.user.includes('A reader found') && c[0].user.split('Context only')[0].replace(/<[^>]*>/g, '').includes(first.slice(0, 60)) && c[0].user.includes('Page headings'), c[0]?.user);
    check('yeni çeviri yerine geçti, diğerleri değişmedi', (await get('p1')).startsWith('ÇV gemini-3.1-flash-lite') && (await get('h2a')) === h, await get('p1'));
    check('kod ve bağlantı yeniden çeviride de duruyor', await ev(page.sid, `document.querySelectorAll('#p1 > satiralti-t code').length===2&&!!document.querySelector('#p1 > satiralti-t a')`));
    check('hangi servisin çevirdiği yazıyor', /Gemini.*yeniden çevirdi/.test(await boxText()), await boxText());
    await shot(page.sid, '6-yeniden.png');
    c = await again('#p1 > satiralti-t');
    check('çevirinin üstüne tıklayınca da oluyor, sıradaki model geliyor', c.length === 1 && c[0].json.model === 'gemini-3.6-flash' && (await get('p1')).startsWith('ÇV gemini-3.6-flash'), c.map((x) => x.json.model));
    await boxText('Öncekine dön');
    check('öncekine dön eskisini getiriyor', (await get('p1')).startsWith('ÇV gemini-3.1-flash-lite'), await get('p1'));
    ids = await reload();
    check('seçilen çeviri kayıtlı kalıyor, yeniden ücret yok', ids.length === 0 && (await get('p1')).startsWith('ÇV gemini-3.1-flash-lite'), [ids, await get('p1')]);
    c = await again('#p1');
    check('sayfa yenilense de denenmiş modele dönmüyor', c.length === 1 && c[0].json.model === 'gemini-3.5-flash-lite', c.map((x) => x.json.model));
    // Hepsi hata verirse eski çeviri durmalı
    const keep = await get('p1');
    for (const k in mode) mode[k] = '429';
    c = await again('#p1');
    check('hiçbiri çeviremezse eski çeviri duruyor', (await get('p1')) === keep && (await boxText()).includes('eski çeviri duruyor'), [await get('p1'), await boxText()]);
    for (const k in mode) mode[k] = 'ayni';
    await ev(opt.sid, `chrome.storage.session.remove('cool')`);
    c = await again('#h2a');
    check('aynı çeviri gelirse en çok iki istek', c.length === 2 && (await get('h2a')) === h && (await boxText()).includes('aynı çeviri'), [c.length, await boxText()]);
    // Tek anahtar varsa aynı model, eski çeviri gösterilerek yeniden dener
    mode.deepseek = 'ok';
    await ev(opt.sid, `import('./settings.js').then(m=>m.updateSettings(s=>{for(const k in s.providers)if(k!=='deepseek')s.providers[k].key=''}))`);
    c = await again('#li2');
    check('tek servisle de çalışıyor', c.length === 1 && c[0].id === 'deepseek' && (await get('li2')).startsWith('ÇV deepseek-flash'), [c.length, await get('li2')]);
    c = await again('pre');
    check('çevrilmemiş yere tıklayınca istek gitmiyor', c.length === 0 && (await boxText()).includes('çevrilmiş bir yazı yok'), [c.length, await boxText()]);
  }

  if (part === 'yedekleme') {
    const P = 'deneme parolası 123';
    const res = await ev(opt.sid, `(async()=>{const m=await import('./settings.js'),y=await import('./yedek.js');
      await m.updateSettings(s=>{s.providers.deepseek.key='gizli-anahtar-1';s.providers.gemini.key='';s.glossary='benim terimim = şığ';s.sites=['https://rehber.example/*','https://ornek.test/*'];s.rules={'a.com':{exclude:['#x'],include:[]}};s.dailyLimitUsd=2;s.order=['gemini','deepseek','groq','openrouter']});
      const eski=await m.getSettings();const f=await y.seal(eski,${JSON.stringify(P)});const f2=await y.seal(eski,${JSON.stringify(P)});
      const hata=async(t,p)=>y.unseal(t,p).then(()=>'AÇILDI',e=>e.message);const j=JSON.parse(f);
      const yanlis=await hata(f,'baska parola 123'),bozuk=await hata(JSON.stringify({...j,veri:(j.veri[0]==='A'?'B':'A')+j.veri.slice(1)}),${JSON.stringify(P)}),alakasiz=await hata('{"a":1}',${JSON.stringify(P)}),cop=await hata('merhaba',${JSON.stringify(P)});
      await chrome.storage.local.remove('settings');await m.updateSettings(s=>{s.providers.gemini.key='buradaki'});
      return {f,farkli:f!==f2,sizinti:/gizli|terimim|ornek|deepseek/.test(f),yanlis,bozuk,alakasiz,cop,eski}})()`);
    check('yedek dosyasında anahtar ve ayarlar okunmuyor', !res.sizinti && res.farkli);
    check('yanlış parola, bozuk ve ilgisiz dosya reddediliyor', res.yanlis.startsWith('Parola yanlış') && res.bozuk.startsWith('Parola yanlış') && res.alakasiz.startsWith('Bu bir') && res.cop.startsWith('Bu bir'), res);
    check('eski adla indirilmiş yedek de açılıyor', await ev(opt.sid, `import('./yedek.js').then(y=>y.unseal(${JSON.stringify(res.f.replace('satiralti-yedek', 'cevirmen-yedek'))},${JSON.stringify(P)})).then(s=>s.providers.deepseek.key==='gizli-anahtar-1',()=>false)`));
    // Geri yüklemeyi gerçek düğme ve dosya kutusuyla dene (yeni bilgisayar gibi: ayarlar silindi)
    const o = await open(`chrome-extension://${ext}/options.html`); await sleep(400);
    const file = join(tmp, 'yedek.json'); writeFileSync(file, res.f);
    const upload = async (pw) => {
      await ev(o.sid, `document.getElementById('pw').value=${JSON.stringify(pw)}`);
      const { root } = await cdp('DOM.getDocument', {}, o.sid);
      const { nodeId } = await cdp('DOM.querySelector', { nodeId: root.nodeId, selector: '#file' }, o.sid);
      await cdp('DOM.setFileInputFiles', { files: [file], nodeId }, o.sid);
      for (let k = 0; k < 60; k++) { await sleep(100); const t = await ev(o.sid, `document.getElementById('backupMsg').textContent`); if (t && t !== 'Açılıyor…' && t !== 'Yüklendi.') return t; }
    };
    const bad = await upload('yanlis parola 999');
    const still = await ev(o.sid, `import('./settings.js').then(m=>m.getSettings()).then(s=>s.providers.deepseek.key)`);
    check('yanlış parolada ayarlar değişmiyor', bad?.startsWith('Parola yanlış') && still === '', [bad, still]);
    const good = await upload(P);
    const now = await ev(o.sid, `import('./settings.js').then(m=>m.getSettings())`);
    const same = (k) => JSON.stringify(now[k]) === JSON.stringify(res.eski[k]);
    check('yedek geri yükleniyor', now.providers.deepseek.key === 'gizli-anahtar-1' && ['order', 'glossary', 'sites', 'rules', 'dailyLimitUsd'].every(same), now);
    check('yedekte boş olan anahtar buradakini silmiyor', now.providers.gemini.key === 'buradaki', now.providers.gemini);
    check('izin isteyen site için düğme çıkıyor, parola kutusu boşalıyor', good?.includes('izin ver') && await ev(o.sid, `!document.getElementById('grant').hidden&&document.getElementById('pw').value===''`), good);
    // Yedekle düğmesi
    const say = async (a, b) => { await ev(o.sid, `(()=>{window.inen=null;HTMLAnchorElement.prototype.click=function(){window.inen=this.download};document.getElementById('pw').value=${JSON.stringify(a)};document.getElementById('pw2').value=${JSON.stringify(b)};document.getElementById('backup').click()})()`); await sleep(1500); return ev(o.sid, `[document.getElementById('backupMsg').textContent,window.inen]`); };
    const [k1, k2, k3] = [await say('kisa', 'kisa'), await say(P, P + 'x'), await say(P, P)];
    check('kısa veya uyuşmayan parolayla yedek inmiyor, doğrusuyla iniyor', !k1[1] && !k2[1] && /^satiralti-yedek-.*\.json$/.test(k3[1]), [k1, k2, k3]);
    if (shots) { await ev(o.sid, `document.getElementById('pw').scrollIntoView({block:'center'})`); await shot(o.sid, '5-yedek.png'); }
  }

  if (part === 'akis') {
    // Her çevirinin ilk göründüğü ve bittiği anı sayfadaki sırasıyla kaydet.
    await cdp('Page.enable', {}, page.sid);
    const { identifier } = await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `window.gorulen=[];(function f(){for(const o of document.querySelectorAll('main satiralti-t')){
      if(o.textContent==='…')continue;let g=gorulen.find(x=>x.o===o);if(!g)gorulen.push(g={o,ilk:performance.now()});if(!g.son&&!('live' in o.dataset))g.son=performance.now()}requestAnimationFrame(f)})()` }, page.sid);
    mode.gemini = 'yavasIlk'; await reset(); firstSlow = calls.length + 1;
    ids = await reload(); await sleep(300); await settle(page.sid);
    const seen = await ev(page.sid, `(()=>{const e=innerHeight;const v=gorulen.filter(g=>g.o.isConnected&&g.o.getBoundingClientRect().top<e);
      let ters=0;for(let i=1;i<v.length;i++)if(v[i].o.compareDocumentPosition(v[i-1].o)&4&&v[i].ilk>v[i-1].ilk+1)ters++;
      return {n:v.length,ters,sure:Math.round(Math.max(...v.map(g=>g.son))-Math.min(...v.map(g=>g.ilk)))}})()`);
    check('çeviriler yukarıdan aşağıya beliriyor (ilk istek en yavaşken bile)', ids.length > 1 && seen.n > 5 && seen.ters === 0, [ids.length, seen]);
    check('ilk paragraf yanıt bitmeden görünüyor', seen.sure > 800, seen);
    await cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier }, page.sid);

    // Hızlı kaydırma: geçilen paragraflar istenmemeli, durulan yer çevrilmeli.
    mode.gemini = 'ok';
    await ev(page.sid, `(()=>{const m=document.getElementById('content');for(let i=0;i<60;i++){const p=document.createElement('p');p.id='uzun'+i;p.style.cssText='height:300px';p.textContent='Long page paragraph number '+i+' explains one more step of the example.';m.append(p)}})()`);
    await sleep(1500); await settle(page.sid);
    const from = calls.length;
    await ev(page.sid, `(async()=>{const s=document.getElementById('scroll');while(s.scrollTop+s.clientHeight<s.scrollHeight-5){s.scrollTop+=900;await new Promise(r=>setTimeout(r,40))}})()`);
    await sleep(600); await settle(page.sid);
    const asked = calls.slice(from).map((c) => c.user).join('').match(/paragraph number/g)?.length ?? 0;
    check('hızlı kaydırınca geçilen yerler atlanıyor, durulan yer çevriliyor', asked < 40 && (await get('uzun59')).startsWith('ÇV') && (await get('uzun57')).startsWith('ÇV'), [asked, await get('uzun59')]);

    for (const m of ['bilgisiz', 'tekYanit']) {
      mode.gemini = m; await reset(); ids = await reload();
      check(`akış desteği eksik servis de çalışıyor: ${m}`, ids.every((x) => x === 'gemini') && (await get('p1')).startsWith('ÇV'), ids);
    }
    // Yanıt vermeyen servis
    mode.gemini = 'asili'; await reset(); await reset2();
    await cdp('Page.reload', {}, page.sid); const t0 = Date.now();
    while (Date.now() - t0 < 20000 && !(await get('p1').catch(() => '')).startsWith('ÇV')) await sleep(200);
    check('yanıt vermeyen servisten 15 saniyede vazgeçiliyor', Date.now() - t0 < 15000, Date.now() - t0);
    await settle(page.sid); await reset2(); ids = await reload();
    check('takılan servis hemen yeniden beklenmiyor', ids.length > 0 && !ids.includes('gemini'), ids);
  }

  if (part === 'sayac') {
    before = calls.length;
    for (let i = 0; i < 9; i++) { await ev(page.sid, 'tick()'); await sleep(1700); }
    const n = calls.length - before;
    check('sürekli değişen sayaç en çok ~5 istek', n >= 1 && n <= 6, n);
  }

  if (part === 'yedek') {
  mode.gemini = 'etiketsiz'; await reset(); await reload();
  const redo = calls.filter((c) => c.user.includes('photos with <x2>'));
  check('etiketi düşen parça bir kez daha isteniyor', redo.length === 2 && (await get('vurgu')).includes('PC01'), [redo.length, await get('vurgu')]);
  mode.gemini = 'hepEtiketsiz'; await reset(); await reload();
  check('ikinci kez de düşerse eldeki çeviri kullanılıyor', (await get('vurgu')).startsWith('ÇV') && !(await get('vurgu')).includes('PC01'), await get('vurgu'));
  check('uydurma <g> etiketi ekrana basılmıyor', !(await get('vurgu')).includes('<'), await get('vurgu'));
  mode.gemini = 'ok';
  const models = { gemini: 'gemini-3.1-flash-lite', deepseek: 'deepseek-flash', groq: 'openai/gpt-oss-120b', openrouter: 'google/gemma-4-31b-it:free' };
  const chain = ['gemini', 'groq', 'openrouter', 'deepseek'];
  mode.gemini = 'ilkModelDolu'; await reset();
  ids = await reload();
  check('3.1 Flash-Lite dolunca 3.6 Flash devreye giriyor', ids.every((x) => x === 'gemini') && calls.at(-1).json.model === 'gemini-3.6-flash' && (await get('p1')).startsWith('ÇV'), ids);
  const tries = calls.length; await reset2(); await reload();
  check('dolu model bekleme süresince yeniden denenmiyor', calls.length > tries && calls.slice(tries).every((c) => c.json.model.includes('3.6')), calls.slice(tries).map((c) => c.json.model));
  for (let k = 1; k < chain.length; k++) {
    mode[chain[k - 1]] = k % 2 ? '402' : '429'; await reset();
    ids = await reload();
    check(`${chain[k - 1]} bitince ${chain[k]} devreye giriyor`, ids.includes(chain[k]) && (await get('p1')).startsWith('ÇV') &&
      calls.at(-1).json.model === models[chain[k]], ids);
  }
  const cost = await ev(opt.sid, `chrome.storage.local.get('usage').then(r=>Object.values(r.usage)[0].deepseek)`);
  check('DeepSeek harcaması sayılıyor', cost?.usd > 0, cost);
  check('DeepSeek düşünme modu kapalı', calls.findLast((c) => c.id === 'deepseek').json.thinking?.type === 'disabled');
  mode.deepseek = '402'; await reset();
  await reload(); await shot(page.sid, '2-hata.png');
  check('hepsi bitince sayfa temiz ve bildirim var', (await get('p1')) === '' && await ev(page.sid, `!!document.querySelector('html > satiralti-t')`));
  Object.assign(mode, { gemini: 'partial', deepseek: 'ok', groq: 'ok', openrouter: 'ok' }); await reset();
  await reload();
  check('eksik gelen parça yeniden isteniyor', (await get('t1')).startsWith('ÇV') && (await get('p1')).startsWith('ÇV'), await get('t1'));
  mode.gemini = 'ok';
  await reset(`const m=await import('./settings.js');await m.updateSettings(s=>{s.providers.gemini.enabled=false;s.order=['deepseek','gemini','groq','openrouter'];s.dailyLimitUsd=0})`);
  ids = await reload();
  check('harcama sınırında DeepSeek, kapalıyken Gemini atlanıyor', ids.length > 0 && ids.every((x) => x === 'groq'), ids);

  }

  if (part === 'ucretli') { // Claude (kendi API biçimi) ve ChatGPT
    const first = (list, extra = '') => reset(`const m=await import('./settings.js');await chrome.storage.local.remove('usage');await m.updateSettings(s=>{s.order=${JSON.stringify(list)};for(const k in s.providers)s.providers[k].key='test-'+k;${extra}})`);
    const usageOf = (id) => ev(opt.sid, `chrome.storage.local.get('usage').then(r=>Object.values(r.usage??{})[0]?.${id})`);
    const order = await ev(opt.sid, `import('./settings.js').then(m=>m.updateSettings(s=>{s.order=['deepseek','groq','gemini','openrouter']})).then(()=>import('./settings.js')).then(m=>m.getSettings()).then(s=>s.order.join())`);
    check('yeni servisler kayıtlı sıranın sonuna ekleniyor', order === 'deepseek,groq,gemini,openrouter,claude,openai', order);

    await first(['claude', 'deepseek']); ids = await reload();
    let c = calls.at(-1);
    check('sayfayı Claude çeviriyor', ids.length > 0 && ids.every((x) => x === 'claude') && (await get('p1')).startsWith('ÇV') && c.json.model === 'claude-haiku-5-5', ids);
    check('Claude isteği kendi biçiminde', c.url === '/v1/messages' && c.headers['anthropic-version'] === '2026-10-21' && c.headers['anthropic-dangerous-direct-browser-access'] === 'true' && !c.headers.authorization &&
      c.json.system.startsWith('You translate') && c.json.messages.length === 1 && c.json.output_config.effort === 'low' && c.json.stream === true && !('stream_options' in c.json) && !('temperature' in c.json), c.json);
    let u = await usageOf('claude');
    // 600 giriş + 400 önbellek, 500 çıkış
    check('Claude harcaması doğru sayılıyor', u.in === 1000 * u.req && u.out === 500 * u.req && Math.abs(u.usd / u.req - (600 * 0.1 + 400 * 0.01 + 500 * 0.5) / 1e6) < 1e-9, u);
    r = await ev(opt.sid, `chrome.runtime.sendMessage({type:'test',id:'claude'})`);
    check('Claude "Dene" çalışıyor', r.ok && r.message.startsWith('ÇV'), r);

    mode.claude = 'ret'; await first(['claude', 'deepseek']); ids = await reload();
    check('Claude reddederse sıradaki çeviriyor', ids.includes('claude') && ids.includes('deepseek') && (await get('p1')).startsWith('ÇV'), ids);
    check('ret, servisi bekletmiyor', await ev(opt.sid, `chrome.storage.session.get('cool').then(({cool={}})=>Object.values(cool).every(c=>c.until<=Date.now()))`));
    mode.claude = 'bozulan'; await first(['claude', 'deepseek']); ids = await reload();
    check('akış ortasında hata gelirse sıradaki çeviriyor', ids.includes('deepseek') && (await get('p1')).startsWith('ÇV'), ids);
    mode.claude = 'bakiye'; await first(['claude', 'deepseek']); ids = await reload(); await reset2(); const later = await reload();
    check('Claude bakiyesi bitince sıradaki, tekrar denenmiyor', ids.includes('deepseek') && later.length > 0 && !later.includes('claude'), [ids, later]);
    r = await ev(opt.sid, `chrome.runtime.sendMessage({type:'test',id:'claude'})`);
    check('bakiye uyarısı anlaşılır', !r.ok && r.message === 'bakiye bitti', r);
    mode.claude = 'efor'; await first(['claude', 'deepseek']); ids = await reload(); c = calls.at(-1);
    check('düşünme ayarını tanımayan Claude modeli de çalışıyor', ids.every((x) => x === 'claude') && !c.json.output_config && (await get('p1')).startsWith('ÇV'), ids);
    mode.claude = 'ok';

    await first(['openai', 'deepseek']); ids = await reload(); c = calls.at(-1);
    check('sayfayı ChatGPT çeviriyor', ids.length > 0 && ids.every((x) => x === 'openai') && (await get('p1')).startsWith('ÇV') && c.json.model === 'gpt-6-luna', ids);
    check('ChatGPT isteği doğru biçimde', c.url === '/v1/chat/completions' && c.json.max_completion_tokens > 0 && !('max_tokens' in c.json) && c.json.reasoning_effort === 'low', c.json);
    check('ChatGPT harcaması sayılıyor', (await usageOf('openai'))?.usd > 0);
    mode.openai = 'efor'; await first(['openai', 'deepseek']); ids = await reload(); c = calls.at(-1);
    check('düşünme ayarını tanımayan GPT modeli de çalışıyor', ids.every((x) => x === 'openai') && !('reasoning_effort' in c.json) && !!c.json.stream_options && (await get('p1')).startsWith('ÇV'), ids);
    mode.openai = 'bakiye'; await first(['openai', 'deepseek']); ids = await reload();
    r = await ev(opt.sid, `chrome.runtime.sendMessage({type:'test',id:'openai'})`);
    check('ChatGPT bakiyesi bitince sıradaki', ids.includes('deepseek') && r.message === 'bakiye bitti', [ids, r]);
    mode.openai = 'ok';

    const spend = (v) => `const t=m.today();await chrome.storage.local.set({usage:{[t]:{claude:{req:1,in:1,out:1,usd:${v}},openai:{req:1,in:1,out:1,usd:${v}}}}})`;
    await first(['deepseek', 'claude', 'openai', 'gemini'], 's.dailyLimitUsd=0.5');
    await ev(opt.sid, `(async()=>{const m=await import('./settings.js');${spend(0.2)}})()`); ids = await reload();
    check('toplam sınırın altındayken ücretli servis çalışıyor', ids.length > 0 && ids.every((x) => x === 'deepseek'), ids);
    await reset2(); await ev(opt.sid, `(async()=>{const m=await import('./settings.js');${spend(0.3)}})()`); ids = await reload();
    check('ücretlilerin toplamı sınırı geçince yalnız ücretsiz', ids.length > 0 && ids.every((x) => x === 'gemini'), ids);
    await cdp('Page.reload', {}, opt.sid); await sleep(800); await shot(opt.sid, '9-servisler.png');
  }

  if (part === 'kural') {
  await reset(`const m=await import('./settings.js');await m.updateSettings(s=>{s.dailyLimitUsd=1;s.rules={'rehber.example':{exclude:['#list'],include:['#panel']}}})`);
  await reload();
  check('"çevirme" kuralı', (await get('li1')) === '' && (await get('p1')).startsWith('ÇV'));
  check('"da çevir" kuralı', (await get('pd')).startsWith('ÇV') && (await get('pi')).startsWith('ÇV'));

  // Aç / kapat ve izinler
  const tab = await ev(opt.sid, `chrome.tabs.query({url:'https://rehber.example/*'}).then(t=>t[0].id)`);
  r = await ev(opt.sid, `chrome.runtime.sendMessage({type:'tell',tabId:${tab},msg:{type:'toggle'}})`);
  check('kapatınca çeviriler kalkıyor', r.active === false && (await ev(page.sid, 'document.querySelectorAll("body satiralti-t").length')) === 0, r);
  r = await ev(opt.sid, `chrome.runtime.sendMessage({type:'tell',tabId:${tab},msg:{type:'toggle'}})`); await sleep(800);
  check('tekrar açınca geri geliyor', r.active === true && (await get('p1')).startsWith('ÇV'));
  before = calls.length;
  const other = await open('https://example.com/');
  check('listede olmayan site çevrilmiyor', calls.length === before && (await ev(other.sid, 'document.querySelectorAll("satiralti-t").length')) === 0);

  // Sağ tık → alan seçici → Kaydet
  const pt = await ev(page.sid, `(()=>{const b=document.getElementById('near').getBoundingClientRect();return {x:b.left+20,y:b.top+10}})()`);
  for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, ...pt, button: 'right', clickCount: 1 }, page.sid);
  await ev(opt.sid, `chrome.runtime.sendMessage({type:'tell',tabId:${tab},msg:{type:'pick',mode:'exclude'}})`); await sleep(400);
  await shot(page.sid, '2-secici.png');
  const { root } = await cdp('DOM.getDocument', { depth: -1, pierce: true }, page.sid);
  const find = (n) => (n.nodeName === 'BUTTON' && n.children?.[0]?.nodeValue === 'Kaydet' ? n : [...(n.children ?? []), ...(n.shadowRoots ?? [])].map(find).find(Boolean));
  const { model } = await cdp('DOM.getBoxModel', { nodeId: find(root).nodeId }, page.sid);
  const at = { x: model.content[0] + 5, y: model.content[1] + 5 };
  for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 }, page.sid);
  await sleep(600);
  check('sağ tık kuralı kaydedildi ve uygulandı', (await get('near')) === '' && (await get('p1')).startsWith('ÇV') &&
    (await ev(opt.sid, `chrome.storage.local.get('settings').then(r=>r.settings.rules['rehber.example'].exclude)`)).some((x) => x.includes('near')));

  // Simgeye tıklama listede olmayan sitede yalnızca o sekmeye erişim verir
  try {
    const { targetInfos } = await cdp('Target.getTargets', { filter: [{ type: 'tab' }] });
    const tabTarget = targetInfos.find((t) => t.url.startsWith('https://example.com'));
    await cdp('Target.activateTarget', { targetId: other.targetId });
    await cdp('Extensions.triggerAction', { id: ext, targetId: tabTarget.targetId }); await sleep(800);
    const oid = await ev(opt.sid, `chrome.tabs.query({}).then(t=>t.find(x=>x.url?.startsWith('https://example.com'))?.id)`);
    r = await ev(opt.sid, `chrome.runtime.sendMessage({type:'tell',tabId:${oid},msg:{type:'toggle'}})`); await sleep(1500);
    check('listede olmayan site elle çevriliyor', r?.active === true && (await ev(other.sid, T('p1'))).startsWith('ÇV'), r);
  } catch (e) { console.log('ATLANDI elle çeviri denenemedi:', e.message); }

  await cdp('Page.reload', {}, opt.sid); await sleep(800); await shot(opt.sid, '3-ayarlar.png');
  const pop = await open(`chrome-extension://${ext}/popup.html`);
  check('açılır pencere çalışıyor', (await ev(pop.sid, `document.getElementById('cost').textContent`)).startsWith('Bugün'));
  await shot(pop.sid, '4-pencere.png');
  }
} catch (e) { if (e) { failed++; console.error(e); } } finally {
  await cdp('Browser.close').catch(() => {});
  server.close(); server.closeAllConnections();
  await sleep(1000);
  try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* geçici klasör */ }
  console.log(failed ? `\n${failed} HATA` : '\nHepsi geçti');
  process.exit(failed ? 1 : 0);
}
