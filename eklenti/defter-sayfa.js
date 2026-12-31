import { getWords, removeWord, dueWords, grade, toCsv } from './defter.js';
import { today } from './settings.js';
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(Boolean)); return e; };

// Cümlede sözcüğün geçtiği yeri vurgula
function marked(sentence, word) {
  const i = sentence.toLowerCase().indexOf(word.toLowerCase());
  return el('div', { className: 'dim', lang: 'en' }, ...(i < 0 ? [sentence]
    : [sentence.slice(0, i), el('mark', { textContent: sentence.slice(i, i + word.length) }), sentence.slice(i + word.length)]));
}

let current = null, open = false;
async function drawCard() {
  // En uzun süredir bekleyen önce; "Bilmedim" denen kuyruğun sonuna gider.
  const due = dueWords(await getWords()).sort((a, b) => a.due - b.due || a.at - b.at);
  current = due[0] ?? null; open = false;
  if (!current) {
    const all = await getWords(), next = Math.min(...all.map((w) => w.due));
    $('card').replaceChildren(el('div', { className: 'word', textContent: all.length ? 'Bugünlük bitti.' : 'Defter boş.' }),
      all.length ? el('div', { className: 'dim', textContent: `Sıradaki tekrar: ${new Date(next).toLocaleDateString('tr', { day: 'numeric', month: 'long' })}` }) : '');
    return;
  }
  const show = el('button', { className: 'main', textContent: 'Anlamını göster', onclick: reveal });
  $('card').replaceChildren(el('div', { className: 'dim', textContent: `${due.length} sözcük bekliyor` }),
    el('div', { className: 'word', lang: 'en', textContent: current.word }),
    ...(current.sentence ? [marked(current.sentence, current.word)] : []), el('div', { className: 'row' }, show));
}
function reveal() {
  if (!current || open) return;
  open = true;
  $('card').lastElementChild.replaceWith(el('div', { className: 'tr', textContent: current.tr }), ...(current.note ? [el('div', { textContent: current.note })] : []),
    el('div', { className: 'row' }, el('button', { textContent: 'Bilmedim (1)', onclick: () => rate(false) }), el('button', { className: 'main', textContent: 'Bildim (2)', onclick: () => rate(true) })));
}
async function rate(known) {
  if (!current || !open) return;
  const { word } = current;
  open = false;
  await grade(word, known);
  await draw();
}
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
  if (e.key === ' ' && !open && current && e.target.localName !== 'button') { e.preventDefault(); reveal(); }
  if (e.key === '1') rate(false);
  if (e.key === '2') rate(true);
});

async function drawList() {
  const words = await getWords();
  $('count').textContent = `${words.length} sözcük`;
  $('csv').disabled = !words.length;
  $('list').replaceChildren(...words.map((w) => el('li', {},
    el('div', {}, el('strong', { lang: 'en', textContent: w.word }), ` – ${w.tr}`),
    w.sentence ? marked(w.sentence, w.word) : null,
    w.url ? el('a', { href: w.url, target: '_blank', rel: 'noreferrer', textContent: w.title || new URL(w.url).hostname }) : null,
    el('button', { textContent: 'Sil', ariaLabel: `${w.word} sil`, onclick: async () => { await removeWord(w.word); draw(); } }))));
}
const draw = () => Promise.all([drawCard(), drawList()]);
$('csv').onclick = async () => {
  const url = URL.createObjectURL(new Blob([toCsv(await getWords())], { type: 'text/csv' }));
  el('a', { href: url, download: `kelime-defteri-${today()}.csv` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
};
// Başka sekmede sözcük eklenince listeyi yenile; açık kartı bozma.
chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.words) { drawList(); if (!current) drawCard(); } });
draw();
