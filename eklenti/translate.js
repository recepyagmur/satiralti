import { getSettings, spent, today } from './settings.js';
import { PROVIDERS, PROMPT_VERSION, ApiError, callProvider, costOf, lostTags, modelsOf, outputTokens, parsePartial, parseReply, parseWord, explainPrompt, systemPrompt, userPrompt, wordPrompt } from './providers.js';
import * as cache from './cache.js';
import { relevant } from './terimler.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let usageChain = Promise.resolve();
function recordUsage(id, model, usage) {
  usageChain = usageChain.then(async () => {
    const { usage: all = {} } = await chrome.storage.local.get('usage');
    const row = ((all[today()] ??= {})[id] ??= { req: 0, in: 0, out: 0, usd: 0 });
    row.req++;
    row.in += usage.prompt_tokens ?? 0;
    row.out += outputTokens(usage);
    row.usd += costOf(id, model, usage);
    await chrome.storage.local.set({ usage: all });
  }).catch(() => {});
  return usageChain;
}

// Ücretli servislerin bugünkü toplam harcaması
async function spentToday() {
  const { usage = {} } = await chrome.storage.local.get('usage');
  return spent(usage, today());
}

const cooldowns = async () => (await chrome.storage.session.get('cool')).cool ?? {};
async function setCooldown({ id, model }, err) {
  const cool = await cooldowns();
  cool[err.account ? id : `${id}/${model}`] = { until: Date.now() + err.cooldownMs, why: err.message };
  await chrome.storage.session.set({ cool });
}
export const clearCooldowns = () => chrome.storage.session.remove('cool');

// Servis şu an kullanılabilir mi? Değilse nedenini döndürür.
async function blockedReason({ id, model }, s) {
  if (PROVIDERS[id].paid && (await spentToday()) >= s.dailyLimitUsd) return 'günlük harcama sınırına ulaşıldı';
  const cool = await cooldowns();
  return [cool[id], cool[`${id}/${model}`]].find((c) => c?.until > Date.now())?.why ?? null;
}

const keyOf = (text, s) => cache.keyFor(`v${PROMPT_VERSION}t\n${relevant(text, s.glossary)}`, text);
// Kayıtlı çeviriler. 0.11'den önceki kayıtların anahtarında bütün liste vardı; o yazıyı ilgilendiren terimler değişmediyse geçerlidirler.
async function lookup(texts, keys, s) {
  const found = await cache.getMany(keys);
  const old = await Promise.all(texts.map((t, i) => (!found[i] && s.oldGlossary !== undefined && relevant(t, s.oldGlossary) === relevant(t, s.glossary)
    ? cache.keyFor(`v${PROMPT_VERSION}\n${s.oldGlossary}`, t) : null)));
  return old.some(Boolean) ? (await cache.getMany(old)).map((r, i) => found[i] ?? r) : found;
}
const routesOf = (s) => s.order.filter((id) => s.providers[id].enabled && s.providers[id].key)
  .flatMap((id) => modelsOf(s.providers[id]).map((model) => ({ id, model })));

export async function translateTexts(texts, context, onPart = () => {}) {
  const s = await getSettings();
  const system = systemPrompt(s.glossary);
  const keys = await Promise.all(texts.map((t) => keyOf(t, s)));
  const results = (await lookup(texts, keys, s).catch(() => texts.map(() => null))).map((r) => r?.v ?? null);
  results.forEach((r, i) => r !== null && onPart(i, r, true));
  let missing = results.flatMap((r, i) => (r === null ? [i] : []));
  if (!missing.length) return { results };

  const usable = routesOf(s);
  if (!usable.length) return { results, code: 'NO_KEY', error: 'API anahtarı girilmemiş.' };

  // Yanıt sürerken gelen kısmı en çok 100 ms'de bir sayfaya yolla.
  const live = (idx) => {
    const src = idx.map((i) => texts[i]), sent = new Set();
    let last = 0;
    return (text) => {
      if (Date.now() - last < 100) return;
      last = Date.now();
      for (const [j, t, done] of parsePartial(text, src)) {
        if (sent.has(j) || (done && lostTags(t, src[j]))) continue;
        if (done) sent.add(j);
        onPart(idx[j], t, done);
      }
    };
  };
  const why = [];
  const drafts = new Map(); // etiketi eksik çeviriler: daha iyisi gelmezse bunlar kullanılır
  for (const [n, route] of usable.entries()) {
    const { id, model } = route;
    // En fazla iki deneme: eksik gelen parçalar veya geçici hata için.
    for (let attempt = 0; attempt < 2 && missing.length; attempt++) {
      const blocked = await blockedReason(route, s);
      if (blocked) { why.push(`${PROVIDERS[id].name}: ${blocked}`); break; }
      try {
        const batch = missing.map((i) => texts[i]);
        const { text, usage } = await callProvider(id, s.providers[id].key, model, system, userPrompt(batch, context), live(missing));
        await recordUsage(id, model, usage);
        const parsed = parseReply(text, batch);
        const fresh = [];
        parsed.forEach((t, j) => {
          const i = missing[j];
          if (t !== null && lostTags(t, texts[i]) && !drafts.has(i)) { drafts.set(i, t); return; } // bir kez daha iste
          t = t === null || lostTags(t, texts[i]) ? drafts.get(i) ?? t : t;
          if (t === null) return;
          results[i] = t;
          fresh.push([keys[i], t, model]);
        });
        if (fresh.length) await cache.putMany(fresh).catch(() => {});
        missing = missing.filter((i) => results[i] === null);
        if (missing.length && attempt) why.push(`${PROVIDERS[id].name}: eksik yanıt`);
      } catch (e) {
        const err = e instanceof ApiError ? e : new ApiError(String(e.message ?? e), { cooldownMs: 20000 });
        const last = n === usable.length - 1;
        if (err.transient && last && attempt === 0) { await sleep(2000); continue; }
        await setCooldown(route, err);
        why.push(`${PROVIDERS[id].name}: ${err.message}`);
        break;
      }
    }
    if (!missing.length) return { results };
  }
  for (const [i, t] of drafts) results[i] ??= t;
  if (!results.includes(null)) return { results };
  return { results, code: 'FAILED', error: `Bazı yerler çevrilemedi. ${[...new Set(why)].join(' · ')}` };
}

// "Yeniden çevir": tek yazıyı, onu henüz çevirmemiş bir modele baştan çevirtir.
export async function retranslate(text, context) {
  const s = await getSettings();
  const key = await keyOf(text, s);
  const [old] = await lookup([text], [key], s);
  const tried = [...new Set([...(old?.tried ?? []), old?.m].filter(Boolean))];
  // Önce denenmemişler; hepsi denendiyse baştan, şimdiki çeviriyi yapan en sona.
  const rank = ({ model }) => (model === old?.m ? 2 : tried.includes(model) ? 1 : 0);
  const routes = routesOf(s).sort((a, b) => rank(a) - rank(b));
  if (!routes.length) return { code: 'NO_KEY', error: 'API anahtarı girilmemiş.' };
  const flat = (t) => t.replace(/<[^>]*>|\s+/g, '').toLowerCase();
  const why = [];
  let same = 0;
  for (const route of routes) {
    const { id, model } = route, { name } = PROVIDERS[id];
    const blocked = await blockedReason(route, s);
    if (blocked) { why.push(`${name}: ${blocked}`); continue; }
    try {
      const reply = await callProvider(id, s.providers[id].key, model, systemPrompt(s.glossary), userPrompt([text], context, old?.v));
      await recordUsage(id, model, reply.usage);
      const [t] = parseReply(reply.text, [text]);
      if (t === null || lostTags(t, text)) { why.push(`${name}: eksik yanıt`); continue; }
      if (!tried.includes(model)) tried.push(model);
      if (old && flat(t) === flat(old.v)) { // iki model de aynı şeyi diyorsa daha fazla harcama
        if (++same < 2) continue;
        break;
      }
      await cache.putMany([[key, t, model, { tried, prev: old && { v: old.v, m: old.m } }]]);
      return { text: t, by: name, undo: !!old };
    } catch (e) {
      const err = e instanceof ApiError ? e : new ApiError(String(e.message ?? e), { cooldownMs: 20000 });
      await setCooldown(route, err);
      why.push(`${name}: ${err.message}`);
    }
  }
  if (same) return { same: true };
  return { code: 'FAILED', error: `Yeniden çevrilemedi, eski çeviri duruyor. ${[...new Set(why)].join(' · ')}` };
}
export async function undoRetranslate(text) {
  const key = await keyOf(text, await getSettings());
  const [now] = await cache.getMany([key]);
  if (!now?.prev) return null;
  await cache.putMany([[key, now.prev.v, now.prev.m, { tried: now.tried }]]);
  return { text: now.prev.v };
}

// Çeviri dışındaki tek soruluk istekler: servisleri sırayla dener, yanıtı saklar.
async function askOnce(kind, [system, user], onText, parse) {
  const s = await getSettings();
  const key = await cache.keyFor(kind, `${system}\n${user}`);
  const [hit] = await cache.getMany([key]).catch(() => []);
  if (hit) return { value: hit.v };
  const routes = routesOf(s), why = [];
  if (!routes.length) return { code: 'NO_KEY', error: 'API anahtarı girilmemiş.' };
  for (const route of routes) {
    const { id, model } = route, { name } = PROVIDERS[id];
    const blocked = await blockedReason(route, s);
    if (blocked) { why.push(`${name}: ${blocked}`); continue; }
    try {
      const { text, usage } = await callProvider(id, s.providers[id].key, model, system, user, onText);
      await recordUsage(id, model, usage);
      const value = parse(text);
      if (!value) { why.push(`${name}: eksik yanıt`); continue; }
      await cache.putMany([[key, value, model]]).catch(() => {});
      return { value };
    } catch (e) {
      const err = e instanceof ApiError ? e : new ApiError(String(e.message ?? e), { cooldownMs: 20000 });
      await setCooldown(route, err);
      why.push(`${name}: ${err.message}`);
    }
  }
  return { code: 'FAILED', error: `Yanıt alınamadı. ${[...new Set(why)].join(' · ')}` };
}
const noMarkdown = (t) => t.replace(/\*\*|`|^#+\s*/gm, '').trim();
export async function explain(text, about, onText = () => {}) {
  const { glossary } = await getSettings();
  let last = 0;
  return askOnce('açıkla1', explainPrompt(text, about, relevant(text, glossary)), (t) => {
    if (Date.now() - last > 100) { last = Date.now(); onText(noMarkdown(t)); }
  }, noMarkdown);
}
export const lookupWord = (word, sentence, about) => askOnce('sözcük1', wordPrompt(word, sentence, about), () => {}, parseWord);

export async function testProvider(id) {
  const s = await getSettings();
  const conf = s.providers[id];
  if (!conf.key) return { ok: false, message: 'Önce anahtarı gir.' };
  try {
    const src = ['The quick test finished without errors.'];
    const { text, usage } = await callProvider(id, conf.key, modelsOf(conf)[0] ?? '', systemPrompt(''), userPrompt(src));
    await recordUsage(id, modelsOf(conf)[0], usage);
    const [t] = parseReply(text, src);
    return t ? { ok: true, message: t } : { ok: false, message: 'Bağlandı ama yanıt beklenen biçimde değil.' };
  } catch (e) {
    return { ok: false, message: e.message };
  }
}
