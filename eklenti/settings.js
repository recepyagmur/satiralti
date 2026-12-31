// Ayarlar chrome.storage.local içinde "settings" anahtarında durur.
export const DEFAULT_GLOSSARY = `API
framework
backend
frontend
endpoint
webhook
token
cache
hash
container
thread
commit
branch
pull request
shell
script
open source = açık kaynak
plain text = düz metin
domain name (DNS, web site) = alan adı
machine learning = makine öğrenmesi`;
// İlk sürümlerin hazır listesindeki hatalı karşılıklar; kayıtlı ayarlarda kaldıysa ayıklanır.
const BAD_TERM = /^(engagement = çalışma|unintended \(path, solution\) = öngörülmemiş|to (\w+)e = \2ion yapmak)$/;

export const DEFAULTS = {
  version: 10,
  // En doğru ve hızlı DeepSeek; günlük sınır dolunca ücretsizler. Claude ve ChatGPT isteyen için sonda durur.
  order: ['deepseek', 'gemini', 'groq', 'openrouter', 'claude', 'openai'],
  providers: {
    // Virgülle ayrılan modeller sırayla denenir. Aynı teknik metinlerde (30.12.2026) 3.1 Flash-Lite ve 3.6 Flash
    // temiz çevirdi, 3.5 Flash-Lite yazım hatası yaptı, 3.8 Flash hiç yanıt yetiştiremedi. Günlük hak: Lite 500, Flash 20.
    gemini: { enabled: true, key: '', model: 'gemini-3.1-flash-lite, gemini-3.6-flash, gemini-3.5-flash-lite' },
    deepseek: { enabled: true, key: '', model: 'deepseek-flash' },
    groq: { enabled: true, key: '', model: 'openai/gpt-oss-120b' },
    openrouter: { enabled: true, key: '', model: 'google/gemma-4-31b-it:free' },
    claude: { enabled: true, key: '', model: 'claude-haiku-5-5' },
    openai: { enabled: true, key: '', model: 'gpt-6-luna' },
  },
  dailyLimitUsd: 0.5, // ücretli servislerin toplamı
  glossary: DEFAULT_GLOSSARY,
  sites: [], // otomatik çevrilecekleri kullanıcı seçer
  rules: {}, // { "site.com": { exclude: [css], include: [css] } }
};

export async function getSettings() {
  const { settings = {} } = await chrome.storage.local.get('settings');
  if ((settings.version ?? 1) < 4) { // eski sürüm ayarları: servis sırası değişti, Gemini Pro kredisi kalktı
    delete settings.order;
    delete settings.creditLimitUsd;
    if (['gemini-3.8-flash', 'gemini-3.5-flash-lite'].includes(settings.providers?.gemini?.model)) delete settings.providers.gemini.model;
    settings.version = 4;
  }
  if (settings.version < 6) {
    if (settings.providers?.gemini?.model === 'gemini-3.5-flash-lite, gemini-3.1-flash-lite') delete settings.providers.gemini.model;
    settings.version = 6;
  }
  if (settings.version < 7) {
    if (settings.providers?.gemini?.model === 'gemini-3.8-flash, gemini-3.6-flash, gemini-3.5-flash-lite, gemini-3.1-flash-lite') delete settings.providers.gemini.model;
    settings.version = 7;
  }
  if (settings.version < 8) { // kullanıcı DeepSeek'i öne istedi; diğerlerinin sırası korunur
    if (settings.order) settings.order = ['deepseek', ...settings.order.filter((id) => id !== 'deepseek')];
    settings.version = 8;
  }
  if (settings.version < 9) { // kayıtlar artık terime göre ayrılıyor; eskiler bu listeyle bulunur
    settings.oldGlossary = settings.glossary ?? DEFAULT_GLOSSARY;
    settings.version = 9;
  }
  if (settings.version < 10) {
    if (settings.glossary) settings.glossary = settings.glossary.split('\n').filter((l) => !BAD_TERM.test(l.trim())).join('\n');
    settings.version = 10;
  }
  const providers = {};
  for (const id of DEFAULTS.order) {
    providers[id] = { ...DEFAULTS.providers[id], ...settings.providers?.[id] };
  }
  // Sonradan eklenen servisler, kullanıcının kayıtlı sırasının sonuna gelir.
  const order = [...new Set([...(settings.order ?? []), ...DEFAULTS.order])];
  return { ...DEFAULTS, ...settings, order, providers };
}

let chain = Promise.resolve();
// Oku-değiştir-yaz işlemleri birbirini ezmesin diye sıraya alınır.
export function updateSettings(fn) {
  const next = chain.then(async () => {
    const s = await getSettings();
    fn(s);
    await chrome.storage.local.set({ settings: s });
    return s;
  });
  chain = next.catch(() => {});
  return next;
}

export const today = () => new Date().toLocaleDateString('sv');
// Günü "2026-12-31" veya ayı "2026-12" ile başlayan kayıtların toplam tutarı
export const spent = (usage, prefix) => Object.entries(usage).filter(([day]) => day.startsWith(prefix))
  .flatMap(([, row]) => Object.values(row)).reduce((a, r) => a + r.usd, 0);
