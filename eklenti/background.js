import { getSettings, updateSettings } from './settings.js';
import { translateTexts, retranslate, undoRetranslate, explain, lookupWord, testProvider, clearCooldowns } from './translate.js';
import * as cache from './cache.js';
import { findTerm, uses, withTerm } from './terimler.js';
import { addWord, findWord, removeWord } from './defter.js';

// API anahtarları sayfalara eklenen koddan okunamasın. Firefox'ta bu ayar olmayabilir.
chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });

// Otomatik siteler: yalnızca izin verilmiş adreslere içerik betiği kaydedilir.
let syncChain = Promise.resolve();
function syncSites() {
  syncChain = syncChain.then(async () => {
    const { sites } = await getSettings();
    const matches = [];
    for (const m of sites) if (await chrome.permissions.contains({ origins: [m] })) matches.push(m);
    const [old] = await chrome.scripting.getRegisteredContentScripts({ ids: ['auto'] });
    if (!matches.length) {
      if (old) await chrome.scripting.unregisterContentScripts({ ids: ['auto'] });
      return;
    }
    const script = { id: 'auto', matches, js: ['content.js'], css: ['content.css'], runAt: 'document_idle' };
    await (old ? chrome.scripting.updateContentScripts([script]) : chrome.scripting.registerContentScripts([script]));
  }).catch((e) => console.error('Site kaydı:', e));
  return syncChain;
}

chrome.runtime.onInstalled.addListener(() => {
  syncSites();
  announceUpdate();
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'again', title: 'Yeniden çevir', contexts: ['page', 'selection', 'link'] });
    chrome.contextMenus.create({ id: 'explain', title: 'Basitçe açıkla', contexts: ['page', 'selection', 'link'] });
    chrome.contextMenus.create({ id: 'selection', title: 'Seçileni çevir', contexts: ['selection'] });
    chrome.contextMenus.create({ id: 'word', title: 'Kelime defterine ekle: "%s"', contexts: ['selection'] });
    chrome.contextMenus.create({ id: 'term', title: 'Terim ekle: "%s"', contexts: ['selection'] });
    chrome.contextMenus.create({ id: 'exclude', title: 'Bu alanı çevirme', contexts: ['page', 'selection', 'link'] });
    chrome.contextMenus.create({ id: 'include', title: 'Bu alanı da çevir', contexts: ['page', 'selection', 'link'] });
  });
});
// Güncelle düğmesi eklentiyi yeniden başlatınca ayarlar sayfası kapanır; sonucu göstermek için yeniden açılır.
async function announceUpdate() {
  const { guncellendi } = await chrome.storage.local.get('guncellendi');
  if (!guncellendi) return;
  await chrome.storage.local.remove('guncellendi');
  if (guncellendi === chrome.runtime.getManifest().version) chrome.tabs.create({ url: chrome.runtime.getURL('options.html#guncellendi') });
}
chrome.runtime.onStartup.addListener(() => { syncSites(); cache.prune().catch(() => {}); });
chrome.permissions.onAdded.addListener(syncSites);
chrome.permissions.onRemoved.addListener(syncSites);
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local' || !ch.settings) return;
  const { oldValue: a, newValue: b } = ch.settings;
  if (JSON.stringify(a?.sites) !== JSON.stringify(b?.sites)) syncSites();
  if (JSON.stringify(a?.providers) !== JSON.stringify(b?.providers)) clearCooldowns();
});

async function tell(tabId, msg) {
  try {
    return await chrome.tabs.sendMessage(tabId, msg, { frameId: 0 });
  } catch { /* betik bu sekmede yok */ }
  await chrome.scripting.insertCSS({ target: { tabId }, files: ['content.css'] });
  await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
  return chrome.tabs.sendMessage(tabId, msg, { frameId: 0 });
}

chrome.commands.onCommand.addListener((cmd, tab) => {
  if (cmd === 'toggle' && tab?.id) tell(tab.id, { type: 'toggle' }).catch(() => {});
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab?.id) return;
  const id = info.menuItemId;
  tell(tab.id, id === 'exclude' || id === 'include' ? { type: 'pick', mode: id } : { type: id, text: info.selectionText ?? '' }).catch(() => {});
});

const handlers = {
  async config(_, sender) {
    const s = await getSettings();
    const u = new URL(sender.url);
    return {
      auto: s.sites.includes(`${u.protocol}//${u.hostname}/*`),
      rules: { exclude: [], include: [], ...s.rules[u.hostname] },
    };
  },
  translate: ({ texts, context, run }, { tab, frameId }) => translateTexts(texts, context, (i, text, done) => {
    if (run && tab) chrome.tabs.sendMessage(tab.id, { type: 'part', run, i, text, done }, { frameId }).catch(() => {});
  }),
  again: ({ text, context }) => retranslate(text, context),
  undoAgain: ({ text }) => undoRetranslate(text),
  explain: ({ text, about, run }, { tab, frameId }) => explain(text, about, (part) => {
    if (tab) chrome.tabs.sendMessage(tab.id, { type: 'answer', run, text: part }, { frameId }).catch(() => {});
  }),
  lookupWord: ({ word, sentence, about }) => lookupWord(word, sentence, about),
  async addWord({ word, sentence, about }, sender) {
    const old = await findWord(word);
    if (old) return { exists: true, value: { tr: old.tr, note: old.note } };
    const r = await lookupWord(word, sentence, about);
    if (!r.value) return r;
    const u = new URL(sender.url); // adresin sorgu kısmı oturum bilgisi taşıyabilir, saklanmaz
    await addWord({ word, ...r.value, sentence, title: about?.title, url: u.origin + u.pathname });
    return r;
  },
  removeWord: ({ word }) => removeWord(word),
  openWords: () => chrome.tabs.create({ url: chrome.runtime.getURL('defter.html') }),
  currentTerm: async ({ term }) => ({ tr: findTerm((await getSettings()).glossary, term)?.tr }),
  // Terimi listeye yazar, sayfadaki hangi yazıların yeniden çevrileceğini döndürür.
  async addTerm({ term, tr, texts }) {
    let saved, changed;
    await updateSettings((s) => { saved = withTerm(s.glossary, term, tr); changed = saved.glossary !== s.glossary; s.glossary = saved.glossary; });
    return { term: saved.term, hit: changed ? texts.flatMap((t, i) => (uses(t, saved.term) ? [i] : [])) : [] };
  },
  async addRule({ mode, selector }, sender) {
    const host = new URL(sender.url).hostname;
    if (mode !== 'exclude' && mode !== 'include') return null;
    const s = await updateSettings((s) => {
      const r = { exclude: [], include: [], ...s.rules[host] };
      const other = mode === 'exclude' ? 'include' : 'exclude';
      r[other] = r[other].filter((x) => x !== selector);
      r[mode] = [...new Set([...r[mode], selector])];
      s.rules = { ...s.rules, [host]: r };
    });
    return s.rules[host];
  },
  openOptions: () => chrome.runtime.openOptionsPage(),
  tell: ({ tabId, msg }) => tell(tabId, msg),
  test: async ({ id }) => { await clearCooldowns(); return testProvider(id); },
  clearCache: () => cache.clearAll(),
};
// Sayfa içindeki betik yalnızca bunları çağırabilir.
const FROM_PAGE = new Set(['config', 'translate', 'again', 'undoAgain', 'currentTerm', 'addTerm', 'explain', 'lookupWord', 'addWord', 'removeWord', 'openWords', 'addRule', 'openOptions']);

// Tarayıcı 30 sn sessiz kalan arka planı kapatır; servis geç yanıt verirken açık kalsın.
let busy = 0, beat;
function keepAlive(work) {
  if (!busy++) beat = setInterval(() => chrome.runtime.getPlatformInfo(), 10000);
  return work.finally(() => { if (!--busy) clearInterval(beat); });
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const fromPage = !sender.url?.startsWith(chrome.runtime.getURL(''));
  if (!Object.hasOwn(handlers, msg.type) || (fromPage && !FROM_PAGE.has(msg.type))) return;
  keepAlive(Promise.resolve(handlers[msg.type](msg, sender)))
    .then((v) => reply(v ?? null))
    .catch((e) => reply({ code: 'FAILED', error: String(e.message ?? e) }));
  return true;
});
