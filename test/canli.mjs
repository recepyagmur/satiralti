// Gerçek sitelerde hangi yazıların seçildiğini gösterir. Sayfalar gerçek, çeviri API'si sahtedir (ücret yazmaz).
// Çalıştır: node canli.mjs <çıktı-klasörü> <url> [url...]
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:https';
import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = fileURLToPath(new URL('.', import.meta.url));
const [outDir, ...urls] = process.argv.slice(2);
const tmp = mkdtempSync(join(tmpdir(), 'satiralti-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Geçici kopyaya tüm siteler için izin verilir; asıl eklenti değişmez.
const extDir = join(tmp, 'e');
cpSync(join(here, '..', 'eklenti'), extDir, { recursive: true });
const mf = JSON.parse(readFileSync(join(extDir, 'manifest.json'), 'utf8'));
const cs = join(extDir, 'content.js'); // tarama süresini ölç
writeFileSync(cs, readFileSync(cs, 'utf8').replace('lastCost = performance.now() - t;', '$& document.documentElement.dataset.cvrMs = lastCost;'));
mf.host_permissions.push('https://*/*'); writeFileSync(join(extDir, 'manifest.json'), JSON.stringify(mf));

execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=test', '-keyout', join(tmp, 'k.pem'), '-out', join(tmp, 'c.pem')], { stdio: 'ignore', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
const chars = { ctx: 0, sys: 0, in: 0, req: 0 };
const server = createServer({ key: readFileSync(join(tmp, 'k.pem')), cert: readFileSync(join(tmp, 'c.pem')) }, async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  const user = JSON.parse(body).messages[1].content; chars.in += user.length; chars.ctx += user.search(/^\[\[1\]\] /m); chars.sys = JSON.parse(body).messages[0].content.length; chars.req++; writeFileSync(join(outDir, `istek${chars.req}.txt`), user);
  const segs = user.split(/^\[\[(\d+)\]\] /m).slice(1);
  let out = ''; for (let i = 0; i < segs.length; i += 2) out += `[[${segs[i]}]] ÇV ${segs[i + 1].trim()}\n`;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ choices: [{ message: { content: out } }], usage: {} }));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const api = ['api.deepseek.com', 'generativelanguage.googleapis.com', 'openrouter.ai', 'api.groq.com', 'api.anthropic.com', 'api.openai.com'].map((h) => `MAP ${h} 127.0.0.1:${server.address().port}`).join(', ');
const chrome = spawn(process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', `--user-data-dir=${join(tmp, 'p')}`, '--no-first-run', '--no-default-browser-check', '--ignore-certificate-errors-spki-list=' + execFileSync('openssl', ['x509', '-in', join(tmp, 'c.pem'), '-pubkey', '-noout']).toString().replace(/-----.*?-----|\s/g, '').replace(/^.*$/, (b) => sha(b)), '--window-size=1280,900', '--lang=en-US', `--host-resolver-rules=${api}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
function sha(b64) { return execFileSync('openssl', ['dgst', '-sha256', '-binary'], { input: Buffer.from(b64, 'base64') }).toString('base64'); }
let seq = 0, buf = ''; const waiting = new Map();
chrome.stdio[4].setEncoding('utf8').on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\0')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); if (m.id) { const [ok, no] = waiting.get(m.id); m.error ? no(new Error(m.error.message)) : ok(m.result); } } });
const cdp = (method, params = {}, sessionId) => new Promise((ok, no) => { waiting.set(++seq, [ok, no]); chrome.stdio[3].write(JSON.stringify({ id: seq, method, params, sessionId }) + '\0'); });
const ev = async (sid, expression) => { const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sid); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
const open = async (url, big) => {
  const { targetId } = await cdp('Target.createTarget', { url: 'about:blank', newWindow: true }); const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
  await cdp('Page.enable', {}, sessionId);
  if (big) await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 9000, deviceScaleFactor: 1, mobile: false }, sessionId);
  await cdp('Page.navigate', { url }, sessionId); return sessionId;
};
try {
  const { id: ext } = await cdp('Extensions.loadUnpacked', { path: extDir }); await sleep(1000);
  const opt = await open(`chrome-extension://${ext}/options.html`); await sleep(1000);
  const sites = [...new Set(urls.map((u) => `https://${new URL(u).hostname}/*`))];
  await ev(opt, `(async()=>{const m=await import('./settings.js');await m.updateSettings(s=>{for(const k in s.providers)s.providers[k].key='test';s.sites=${JSON.stringify(sites)}})})()`); await sleep(800);
  await Promise.all(urls.map(async (url, i) => {
    const sid = await open(url, true); await sleep(14000);
    const r = await ev(sid, `(()=>{
      const t=e=>{const c=e.cloneNode(true);c.querySelectorAll('satiralti-t,script,style').forEach(x=>x.remove());return c.textContent.replace(/\\s+/g,' ').trim().slice(0,130)};
      const path=e=>{let s=[];for(let p=e,i=0;p&&p!==document.body&&i<4;p=p.parentElement,i++)s.unshift(p.localName+(p.id?'#'+p.id:'')+(typeof p.className==='string'&&p.className?'.'+p.className.trim().split(/\\s+/)[0]:''));return s.join('>')};
      const why=e=>{for(let p=e;p&&p!==document.documentElement;p=p.parentElement){if(p.matches('.notranslate,[translate=no],[aria-hidden=true],[role=dialog],[role=banner],header,aside,nav,footer'))return ' <= '+path(p).split('>').pop()+(p.getAttribute('role')||'')}return ''};
      const done=[...document.querySelectorAll('body satiralti-t')].map(o=>[path(o.parentElement),o.textContent.slice(0,130),!!o.closest('pre,button,nav')]);
      const miss=[...document.querySelectorAll('p,li,h1,h2,h3,h4,td,dd,blockquote,figcaption')].filter(e=>e.checkVisibility()&&e.getBoundingClientRect().top<9000&&!e.querySelector('satiralti-t')&&!e.closest('satiralti-t')&&!e.parentElement.closest('p,li')&&t(e).split(' ').length>=(/^H/.test(e.tagName)?1:6)).map(e=>[path(e),t(e)+why(e)]);
      return {ms:Math.round(document.documentElement.dataset.cvrMs),title:document.title,done,miss,wait:document.querySelectorAll('satiralti-t[data-wait]').length}})()`);
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 1600, deviceScaleFactor: 1, mobile: false }, sid); await sleep(500);
    writeFileSync(join(outDir, `site${i}.png`), Buffer.from((await cdp('Page.captureScreenshot', {}, sid)).data, 'base64'));
    writeFileSync(join(outDir, `site${i}.txt`), `${url}\n${r.title}\n\nÇEVRİLEN\n${r.done.map((d) => `${d[2] ? '!! ' : ''}${d[0]} | ${d[1]}`).join('\n')}\n\nATLANAN\n${r.miss.map((d) => d.join(' | ')).join('\n')}\n`);
    console.log(`${i} çevrilen ${r.done.length}, atlanan ${r.miss.length}, bekleyen ${r.wait}, tarama ${r.ms} ms  ${r.title.slice(0, 60)}  ${url}`);
  }).map((p) => p.catch((e) => console.log('SORUN', e.message))));
  console.log('istek', chars.req, '| karakter', chars.in, '| bunun bağlamı', chars.ctx, '| talimat (istek başına)', chars.sys);
} finally {
  await cdp('Browser.close').catch(() => {}); server.close(); server.closeAllConnections(); await sleep(800);
  try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* geçici */ }
  process.exit(0);
}
