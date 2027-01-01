import { getSettings, updateSettings, today, spent } from './settings.js';
import { PROVIDERS } from './providers.js';
import { seal, unseal, restore } from './yedek.js';
import { getWords, mergeWords } from './defter.js';
import { FIREFOX, canWrite, check, current, update } from './guncelle.js';
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

let savedTimer;
async function save(fn) {
  await updateSettings(fn);
  $('saved').textContent = 'Kaydedildi.';
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => { $('saved').textContent = ''; }, 1500);
}
const setProvider = (id, patch) => save((s) => { s.providers[id] = { ...s.providers[id], ...patch }; });

function drawProviders(s) {
  $('providers').replaceChildren(...s.order.map((id, i) => {
    const p = PROVIDERS[id], c = s.providers[id];
    const move = (d) => async () => {
      await save((s) => { const o = [...s.order]; [o[i], o[i + d]] = [o[i + d], o[i]]; s.order = o; });
      drawProviders(await getSettings());
    };
    const on = el('input', { type: 'checkbox', checked: c.enabled, ariaLabel: `${p.name} açık` });
    on.onchange = () => setProvider(id, { enabled: on.checked });
    const key = el('input', { type: 'password', value: c.key, autocomplete: 'off', spellcheck: false });
    key.onchange = () => setProvider(id, { key: key.value.trim() });
    const model = el('input', { type: 'text', value: c.model, spellcheck: false });
    model.onchange = () => setProvider(id, { model: model.value.trim() });
    const out = el('span', { role: 'status' });
    const test = el('button', { textContent: 'Dene' });
    test.onclick = async () => {
      test.disabled = true; out.className = 'dim'; out.textContent = 'Deneniyor…';
      await setProvider(id, { key: key.value.trim(), model: model.value.trim() });
      const r = await chrome.runtime.sendMessage({ type: 'test', id });
      out.className = r?.ok ? 'good' : 'bad';
      out.textContent = r?.ok ? `Çalışıyor: ${r.message}` : r?.message ?? r?.error ?? 'Yanıt alınamadı.';
      test.disabled = false;
      drawUsage();
    };
    return el('div', { className: 'card' },
      el('div', { className: 'head' }, on, el('strong', { textContent: `${i + 1}. ${p.name}` }),
        el('button', { textContent: '↑', ariaLabel: `${p.name} yukarı`, disabled: i === 0, onclick: move(-1) }),
        el('button', { textContent: '↓', ariaLabel: `${p.name} aşağı`, disabled: i === s.order.length - 1, onclick: move(1) })),
      el('p', { className: 'dim note', textContent: p.note }),
      el('div', { className: 'fields' }, el('label', {}, 'API anahtarı', key), el('label', {}, 'Model', model)),
      el('div', { className: 'test' }, test, el('a', { href: p.keyPage, target: '_blank', rel: 'noreferrer', textContent: 'Anahtar al' }), out));
  }));
}

function drawList(node, items, empty) {
  node.replaceChildren(...(items.length ? items.map(([text, remove]) => {
    const b = el('button', { textContent: 'Kaldır' });
    b.onclick = async () => { await save(remove); draw(); };
    return el('li', {}, el('span', { textContent: text }), b);
  }) : [el('li', { className: 'dim', textContent: empty })]));
}

async function drawUsage() {
  const { usage = {} } = await chrome.storage.local.get('usage');
  $('spent').textContent = `Bugün: ${spent(usage, today()).toFixed(3)} $ · Bu ay: ${spent(usage, today().slice(0, 7)).toFixed(3)} $`;
  const days = Object.keys(usage).sort().reverse().slice(0, 30);
  const rows = days.flatMap((d) => Object.entries(usage[d]).map(([id, r]) => [d, PROVIDERS[id]?.name ?? id, r.req, r.in, r.out, r.usd]));
  const total = rows.reduce((a, r) => a + r[5], 0);
  const tr = (cells) => el('tr', {}, ...cells.map((c) => el('td', { textContent: c })));
  const n = (x) => x.toLocaleString('tr');
  $('usage').replaceChildren(...rows.map((r) => tr([r[0], r[1], n(r[2]), n(r[3]), n(r[4]), `${r[5].toFixed(4)} $`])),
    rows.length ? tr(['Toplam', '', '', '', '', `${total.toFixed(3)} $`]) : el('tr', {}, el('td', { colSpan: 6, className: 'dim', textContent: 'Henüz kullanım yok.' })));
}

async function draw() {
  const s = await getSettings();
  drawProviders(s);
  $('limit').value = s.dailyLimitUsd;
  $('glossary').value = s.glossary;
  drawList($('sites'), s.sites.map((m) => [m.replace(/\/\*$/, ''), (s) => { s.sites = s.sites.filter((x) => x !== m); }]), 'Site yok.');
  drawList($('rules'), Object.entries(s.rules).flatMap(([host, r]) => ['exclude', 'include'].flatMap((mode) =>
    r[mode].map((sel) => [`${host}: ${mode === 'exclude' ? 'çevirme' : 'çevir'} → ${sel}`, (s) => { s.rules[host][mode] = s.rules[host][mode].filter((x) => x !== sel); }]))), 'Kural yok.');
  drawUsage();
}
$('limit').onchange = (e) => { const v = Number(e.target.value); if (v >= 0) save((s) => { s.dailyLimitUsd = v; }); };
$('glossary').onchange = (e) => save((s) => { s.glossary = e.target.value.trim(); });
$('clear').onclick = async () => { await chrome.runtime.sendMessage({ type: 'clearCache' }); $('cleared').textContent = 'Silindi.'; };

const backupNote = (text, cls = '') => { $('backupMsg').textContent = text; $('backupMsg').className = cls; };
const clearPw = () => { $('pw').value = $('pw2').value = ''; };
$('backup').onclick = async () => {
  const pw = $('pw').value;
  if (pw.length < 10) return backupNote('Parola en az 10 karakter olmalı.', 'bad');
  if (pw !== $('pw2').value) return backupNote('İki parola aynı değil.', 'bad');
  backupNote('Şifreleniyor…');
  const url = URL.createObjectURL(new Blob([await seal({ ...(await getSettings()), words: await getWords() }, pw)], { type: 'application/json' }));
  el('a', { href: url, download: `satiralti-yedek-${today()}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  clearPw();
  backupNote('Yedek indirildi. Parolayı unutma.', 'good');
};
$('restore').onclick = () => { if ($('pw').value) $('file').click(); else backupNote('Önce yedeğin parolasını yaz.', 'bad'); };
$('file').onchange = async (e) => {
  const [file] = e.target.files;
  if (!file) return;
  backupNote('Açılıyor…');
  try {
    const b = await unseal(await file.text(), $('pw').value);
    await updateSettings((s) => restore(s, b));
    await mergeWords(b.words);
    clearPw();
    await draw();
    backupNote('Yüklendi.', 'good');
    await checkSites();
  } catch (err) { backupNote(err.message, 'bad'); }
  e.target.value = '';
};
// Tarayıcı site izinlerini dosyadan almaz; yeni bilgisayarda bir kez sorulmalı.
let need = [];
async function checkSites() {
  need = [];
  for (const m of (await getSettings()).sites) if (!(await chrome.permissions.contains({ origins: [m] }))) need.push(m);
  $('grant').hidden = !need.length;
  if (need.length) backupNote('Yüklendi. Otomatik sitelerin çalışması için bir kez izin ver.', 'good');
}
$('grant').onclick = async () => {
  const ok = await chrome.permissions.request({ origins: need }).catch(() => false);
  $('grant').hidden = ok;
  backupNote(ok ? 'İzin verildi.' : 'İzin verilmedi.', ok ? 'good' : 'bad');
};

// Firefox'ta kullanıcı servis adreslerinin iznini kapatabilir; o zaman hiçbir çeviri gelmez.
const hosts = { origins: chrome.runtime.getManifest().host_permissions };
const checkHosts = async () => { $('hosts').hidden = await chrome.permissions.contains(hosts); };
$('hostsGrant').onclick = async () => { await chrome.permissions.request(hosts).catch(() => false); checkHosts(); };

// ── Güncelleme ──
const updateNote = (text, cls = '') => { $('updateMsg').textContent = text; $('updateMsg').className = cls; };
let fresh = null;
async function look(force) {
  $('check').disabled = true;
  if (force) updateNote('Bakılıyor…', 'dim');
  try {
    fresh = await check(force);
    $('news').hidden = $('update').hidden = !fresh;
    if (fresh) {
      const self = await canWrite();
      $('news').textContent = `Yeni sürüm ${fresh.surum}${fresh.notlar ? `: ${fresh.notlar}` : ''}`;
      $('update').textContent = self || fresh.paket ? 'Güncelle' : 'İndirme sayfasını aç';
      $('updateHelp').textContent = self ? 'İlk seferde eklentinin yüklü olduğu klasörü seçmen istenir. Yerini chrome://extensions sayfasında Satıraltı → Ayrıntılar altında görebilirsin.'
        : FIREFOX && fresh.paket ? 'Firefox yeni paketi kurmak için onay ister.' : 'Bu sürümü indirme sayfasından elle kurman gerekiyor.';
      $('updateHelp').hidden = false;
    }
    if (force) updateNote(fresh ? '' : 'Güncel, yeni sürüm yok.', 'good');
  } catch (e) { if (force) updateNote(e.message, 'bad'); }
  $('check').disabled = false;
}
$('check').onclick = () => look(true);
$('update').onclick = async () => {
  $('update').disabled = $('check').disabled = true;
  updateNote('');
  try { if (!await update(fresh, (t) => updateNote(t, 'dim'))) updateNote(''); else return; } catch (e) { updateNote(e.message, 'bad'); }
  $('update').disabled = $('check').disabled = false;
};
$('version').textContent = current();
if (location.hash === '#guncellendi') {
  updateNote(`${current()} kuruldu. Açık sayfalarda çalışması için o sekmeleri yenile.`, 'good');
  history.replaceState(null, '', '#guncelle');
}
draw().then(() => { if (location.hash === '#guncelle') $('guncelle').scrollIntoView(); });
checkHosts();
look(false);
