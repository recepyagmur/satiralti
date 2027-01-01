import { getSettings, updateSettings, today, spent } from './settings.js';
import { getWords, dueWords } from './defter.js';
import { check } from './guncelle.js';
const $ = (id) => document.getElementById(id);
const note = (t) => { $('note').textContent = t; $('note').hidden = !t; };

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const tell = (msg) => chrome.runtime.sendMessage({ type: 'tell', tabId: tab.id, msg });
const setActive = (on) => { $('toggle').textContent = on ? 'Orijinali göster' : 'Bu sayfayı çevir'; };

const s = await getSettings();
const { usage = {} } = await chrome.storage.local.get('usage');
$('cost').textContent = `Bugün: ${spent(usage, today()).toFixed(3)} $ · Bu ay: ${spent(usage, today().slice(0, 7)).toFixed(3)} $`;
if (!Object.values(s.providers).some((p) => p.enabled && p.key)) note('API anahtarı girilmemiş. Ayarlardan ekle.');

const url = tab?.url ? new URL(tab.url) : null;
if (!url || !/^https?:$/.test(url.protocol)) {
  $('toggle').disabled = true;
  $('autoRow').hidden = true;
  note('Bu sayfa türü çevrilemez.');
} else {
  const site = `${url.protocol}//${url.hostname}/*`;
  $('host').textContent = url.hostname;
  $('auto').checked = s.sites.includes(site) && (await chrome.permissions.contains({ origins: [site] }));
  setActive(await chrome.tabs.sendMessage(tab.id, { type: 'status' }).then((r) => r.active, () => false));

  $('toggle').onclick = async () => {
    const r = await tell({ type: 'toggle' });
    if (r?.error || !r) note('Tarayıcı bu sayfada eklentiye izin vermiyor.');
    else setActive(r.active);
  };
  $('auto').onchange = async (e) => {
    if (!e.target.checked) {
      await updateSettings((s) => { s.sites = s.sites.filter((x) => x !== site); });
      return;
    }
    // İzin penceresi açılınca bu pencere kapanabilir; site önce kaydedilir,
    // izin gelince arka plan betiği kaydı kendisi tamamlar.
    const asked = chrome.permissions.request({ origins: [site] });
    const saved = updateSettings((s) => { s.sites = [...new Set([...s.sites, site])]; });
    const ok = await asked.catch(() => false);
    await saved;
    if (!ok) {
      e.target.checked = false;
      await updateSettings((s) => { s.sites = s.sites.filter((x) => x !== site); });
      return note('İzin verilmedi, site eklenmedi.');
    }
    const r = await tell({ type: 'start' });
    setActive(!!r?.active);
  };
}
const due = dueWords(await getWords()).length;
if (due) $('words').textContent = `Kelime defteri · ${due} tekrar`;
$('update').onclick = () => { chrome.tabs.create({ url: 'options.html#guncelle' }); window.close(); };
check().then((g) => { if (g) { $('update').textContent = `Yeni sürüm var: ${g.surum}`; $('update').hidden = false; } }).catch(() => {}); // çevrimdışıysa sessiz kal
$('words').onclick = () => { chrome.tabs.create({ url: 'defter.html' }); window.close(); };
$('settings').onclick = () => { chrome.runtime.openOptionsPage(); window.close(); };
