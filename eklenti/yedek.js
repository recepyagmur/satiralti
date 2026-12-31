// Parolalı ayar yedeği: PBKDF2-SHA256 ile anahtar türetilir, AES-GCM ile şifrelenir.
// AES-GCM bozulmuş veya yanlış parolayla açılan dosyayı da reddeder.
import { DEFAULTS } from './settings.js';

const TUR = 600000;
const enc = new TextEncoder();
const b64 = (buf) => { let s = ''; for (const b of new Uint8Array(buf)) s += String.fromCharCode(b); return btoa(s); };
const bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function keyOf(password, salt, iterations) {
  const raw = await crypto.subtle.importKey('raw', enc.encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function seal(settings, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyOf(password, salt, TUR), enc.encode(JSON.stringify(settings)));
  return JSON.stringify({ dosya: 'satiralti-yedek', surum: 1, tur: TUR, tuz: b64(salt), iv: b64(iv), veri: b64(data) }, null, 1);
}

export async function unseal(text, password) {
  let f;
  try { f = JSON.parse(text); } catch { /* aşağıda bildirilir */ }
  if (!['satiralti-yedek', 'cevirmen-yedek'].includes(f?.dosya) || // ikincisi eklentinin eski adı
     !(f.tur >= 1e5 && f.tur <= 5e6)) throw new Error('Bu bir Satıraltı yedeği değil.');
  if (f.surum !== 1) throw new Error('Bu yedek daha yeni bir sürümden. Önce eklentiyi güncelle.');
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(f.iv) }, await keyOf(password, bytes(f.tuz), f.tur), bytes(f.veri));
    return JSON.parse(new TextDecoder().decode(plain));
  } catch { throw new Error('Parola yanlış veya dosya bozuk.'); }
}

// Yedeği şimdiki ayarların üstüne yaz. Yedekte boş olan anahtar, buradakini silmez.
export function restore(s, b) {
  for (const id of DEFAULTS.order) {
    const p = b.providers?.[id];
    if (p) s.providers[id] = { enabled: p.enabled !== false, key: p.key || s.providers[id].key, model: p.model || s.providers[id].model };
  }
  if (Array.isArray(b.order)) s.order = [...new Set([...b.order, ...DEFAULTS.order])].filter((id) => DEFAULTS.order.includes(id));
  if (b.dailyLimitUsd >= 0) s.dailyLimitUsd = b.dailyLimitUsd;
  if (typeof b.glossary === 'string') s.glossary = b.glossary;
  if (Array.isArray(b.sites)) s.sites = b.sites.filter((m) => /^https?:\/\/[^/*\s]+\/\*$/.test(m));
  if (b.rules && typeof b.rules === 'object') {
    const list = (x) => (Array.isArray(x) ? x.filter((v) => typeof v === 'string') : []);
    s.rules = Object.fromEntries(Object.entries(b.rules).map(([host, r]) => [host, { exclude: list(r?.exclude), include: list(r?.include) }]));
  }
}
