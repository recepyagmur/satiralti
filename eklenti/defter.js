// Kelime defteri: chrome.storage.local içinde "words" dizisi. Yalnızca bu tarayıcıda durur (ve parolalı yedekte).
const DAY = 864e5;
const STEPS = [1, 3, 7, 14, 30, 60, 120]; // her "Bildim"den sonra kaç gün beklenecek
const str = (x, n) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

export const getWords = async () => (await chrome.storage.local.get('words')).words ?? [];
// Defter sayfası ile arka plan aynı anda yazarsa biri diğerini ezmesin.
const change = (fn) => navigator.locks.request('words', async () => {
  const words = await getWords();
  const result = fn(words);
  await chrome.storage.local.set({ words });
  return result;
});
const at = (words, word) => words.findIndex((w) => w.word.toLowerCase() === word.toLowerCase());

const tidy = (w) => ({
  word: str(w.word, 60), tr: str(w.tr, 200), note: str(w.note, 400), sentence: str(w.sentence, 400), title: str(w.title, 150),
  url: /^https?:\/\//.test(w.url ?? '') ? String(w.url).slice(0, 500) : '',
  at: Number(w.at) || Date.now(), due: Number(w.due) || 0, step: Math.min(STEPS.length, Math.max(0, Math.trunc(Number(w.step)) || 0)),
});
export const findWord = async (word) => { const words = await getWords(); return words[at(words, word)]; };
export const addWord = (w) => change((words) => { if (at(words, w.word) < 0) words.unshift(tidy({ ...w, at: Date.now(), due: 0, step: 0 })); });
export const removeWord = (word) => change((words) => { const i = at(words, word); if (i >= 0) words.splice(i, 1); });
export const dueWords = (words, now = Date.now()) => words.filter((w) => w.due <= now);
export const grade = (word, known, now = Date.now()) => change((words) => {
  const w = words[at(words, word)];
  if (!w) return;
  w.due = known ? now + STEPS[Math.min(w.step, STEPS.length - 1)] * DAY : now;
  w.step = known ? Math.min(w.step + 1, STEPS.length) : 0;
});
// Yedekten gelenler: buradaki kayda ve tekrar durumuna dokunmadan eksikleri ekle.
export const mergeWords = (list) => change((words) => {
  for (const w of Array.isArray(list) ? list : []) if (str(w?.word, 60) && at(words, str(w.word, 60)) < 0) words.push(tidy(w));
});

export function toCsv(words) {
  const cell = (s) => `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; // Excel'de formül olarak çalışmasın
  return '\ufeff' + [['İngilizce', 'Türkçe', 'Not', 'Cümle', 'Sayfa'], ...words.map((w) => [w.word, w.tr, w.note, w.sentence, w.url])]
    .map((r) => r.map(cell).join(',')).join('\r\n');
}
