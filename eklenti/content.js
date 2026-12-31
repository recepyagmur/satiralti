(() => {
  // Eklenti yenilenirse eski kopya ölür; yaşayan kopya varsa ikinci kez başlama.
  if (globalThis.__satiralti?.alive()) return;
  globalThis.__satiralti?.stop();

  const OUT = 'satiralti-t';
  const words = (s) => s.match(/[\p{L}\p{N}][\p{L}\p{N}'’.-]*/gu)?.length ?? 0;

  // ───────────── Neyin çevrileceğine karar veren kurallar ─────────────

  // Hiçbir koşulda girilmeyen etiketler.
  const HARD = new Set(('SCRIPT STYLE NOSCRIPT TEMPLATE TEXTAREA INPUT SELECT OPTION BUTTON PRE SVG CANVAS ' +
    'VIDEO AUDIO IFRAME OBJECT EMBED IMG PICTURE HR').split(' '));
  // "Bu alanı da çevir" kuralıyla açılabilen arayüz bölgeleri.
  const SOFT = 'nav, footer, dialog, menu, label, [role=navigation], [role=menu], [role=menubar], [role=menuitem], ' +
    '[role=button], [role=tab], [role=tablist], [role=toolbar], [role=dialog], [role=alertdialog], ' +
    '[role=switch], [role=combobox], [role=listbox], [role=tooltip], [role=banner], [role=contentinfo], [role=complementary], ' +
    '[role=search], [role=tree], [role=doc-bibliography], [role=doc-endnotes], .references, .reflist, .refbegin, .navbox, .infobox, .ltx_bibliography, [role=progressbar], [contenteditable=""], [contenteditable=true], [translate=no], .notranslate, [aria-hidden=true]';
  const UI_NAME = /^(side-?bar|nav-?bar|nav|menu|breadcrumbs?|footer|toc|table-of-contents|pagination|toolbar|tooltip|dropdown|modal|(cookie|consent|cky|onetrust|gdpr)([-_][\w-]*)?)$/i;
  const ATOM = 'code, kbd, samp, var, math, .katex, .MathJax, mjx-container, [translate=no], .notranslate';
  const BLOCKS = 'p,div,ul,ol,li,dl,table,section,article,blockquote,pre,h1,h2,h3,h4,h5,h6,figure';
  const HEADING = 'h1,h2,h3,h4,h5,h6,[role=heading]';
  const CONTROLS = 'button, select, textarea, input:not([type=hidden]), [role=button], [role=combobox], [role=switch], [role=listbox], a.btn, a.button';
  const FOREIGN = '.immersive-translate-target-wrapper'; // başka çeviri eklentisinin çıktısı

  let rules = { exclude: [], include: [] };
  const matchesAny = (el, list) => list.some((s) => { try { return el.matches(s); } catch { return false; } });

  function isUiRegion(el) {
    if (el === document.body) return false;
    if (el.matches(SOFT)) return true;
    // Makalenin içindeki "alert" bir not kutusudur (bazı belge sitelerinde böyle), dışındaki arayüz bildirimidir.
    if (el.matches('[role=alert], [role=status]')) return !el.closest('article');
    const inArticle = () => el.parentElement?.closest('main, article, [role=main]');
    // Yazının başlığını taşıyan <header> içeriktir; menü veya arama taşıyan site üst çubuğudur.
    if (el.tagName === 'HEADER') return !inArticle() && (!el.querySelector('h1') || !!el.querySelector('nav, input, [role=navigation]'));
    if (el.tagName === 'ASIDE') return !inArticle() || linkShare(el) > 0.5;
    if ([...el.classList, el.id].some((n) => UI_NAME.test(n))) return !el.querySelector('main, article, [role=main]');
    return false;
  }

  function linkShare(el) {
    const all = el.textContent.trim().length;
    if (!all) return 0;
    let n = 0;
    for (const a of el.querySelectorAll('a')) n += a.textContent.trim().length;
    return n / all;
  }

  const TR_STOP = new Set(('ve bir bu için ile da de olarak olan daha çok gibi kadar sonra ama veya ne her en değil var yok ise ' +
    'şu o ki mi mı nasıl neden göre tüm bütün ancak hem ya üzere').split(' '));
  function isTurkish(text) {
    const w = text.toLocaleLowerCase('tr').match(/\p{L}+/gu) ?? [];
    if (!w.length) return false;
    // "de", "o", "en" başka dillerde de var: Türkçeye özgü harf de aranır.
    const special = w.filter((x) => /[ğşı]/.test(x) && x !== 'ı').length;
    const stops = w.filter((x) => TR_STOP.has(x)).length;
    // İngilizce büyük "I" harfi tr küçültmede "ı" olur; o yüzden özgün metinde de bak.
    return /[ğşıİ]/.test(text) && (special + stops) / w.length >= 0.15;
  }

  // Küçük kutuda buton/seçim alanı varsa bu bir arayüz panelidir (ör. ayar kutusu).
  let panelCache = new Map();
  function isPanel(el) {
    if (panelCache.has(el)) return panelCache.get(el);
    let own = el.textContent;
    let n = null;
    if (own.length < 20000) {
      n = words(own);
      for (const t of el.querySelectorAll(OUT)) n -= words(t.textContent);
    }
    let res;
    if (n === null || n >= 150) res = 'big';
    else {
      const controls = [...el.querySelectorAll(CONTROLS)].filter((c) => {
        if (c.closest(HEADING) || !c.checkVisibility()) return false;
        // Kod bloğunun kopyala butonu paneli belirlemez.
        for (let p = c.parentElement, i = 0; p && p !== el.parentElement && i < 3; p = p.parentElement, i++) {
          if (p.querySelector('pre')) return false;
        }
        return true;
      }).length;
      res = controls && n / controls < 40 ? 'panel' : 'small';
    }
    panelCache.set(el, res);
    return res;
  }
  function inPanel(el) {
    for (let p = el; p && p !== document.body; p = p.parentElement) {
      const r = isPanel(p);
      if (r === 'big') return false;
      if (r === 'panel') return true;
    }
    return false;
  }

  // 'ok' | 'short' | 'no'
  function judge(c) {
    const letters = c.plain.match(/\p{L}/gu)?.length ?? 0;
    if (letters < 2 || letters / c.plain.replace(/\s/g, '').length < 0.5) return 'no';
    // Yalnızca koddan oluşan parça çevrilmez.
    if (!/\p{L}{2}/u.test(c.src.replace(/<x\d+>.*?<\/x\d+>/g, ''))) return 'no';
    if (isTurkish(c.plain)) return 'no';
    if (c.included) return 'ok';
    if (c.level) return 'ok'; // başlıklar ayrıca bölümüne göre elenir
    const inP = c.el.closest('p, blockquote, figcaption, dd');
    if (c.label) return 'no';
    if (c.pointer && !inP && c.words < 12) return 'no';
    if (c.linkShare > 0.8 && !(inP && c.words >= 10)) return 'no';
    // Cevap kutusu olan sorular panel gibi görünür ama okunacak yazıdır.
    const question = c.words >= 6 && /\?$/.test(c.plain);
    if (c.words < 25 && !question && inPanel(c.el)) return 'no';
    // "Asked 14 years, 6 months ago" gibi tarih ve sayaç satırları
    const numeric = c.plain.match(/\S*\d\S*/g)?.length ?? 0;
    if (!inP && !c.el.closest('li') && c.words < 10 && numeric / c.words >= 0.3) return 'no';
    const ends = /[.!?:;…]["'”’)]*$/.test(c.plain);
    if (inP || c.el.closest('li, td, th')) return c.words >= 4 || (c.words >= 2 && ends) ? 'ok' : 'short';
    return c.words >= 6 || (c.words >= 4 && ends) ? 'ok' : 'short';
  }

  // ───────────── Sayfayı metin parçalarına ayırma ─────────────

  const isOurs = (n) => n.nodeType === 1 && (n.localName === OUT || n.matches(FOREIGN));

  function kindOf(el, inFlexText) {
    const tag = el.tagName.toUpperCase();
    if (tag === 'BR') return 'br';
    if (tag === 'WBR') return 'drop';
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return 'drop';
    // Yalnızca ekran okuyucuya görünen yazılar ("Copy link" vb.)
    if (cs.position === 'absolute' && (el.offsetWidth <= 1 || el.offsetHeight <= 1 || cs.clipPath === 'inset(50%)') && el.textContent.trim()) return 'drop';
    if (cs.opacity === '0' && el.matches('h1 *, h2 *, h3 *, h4 *, h5 *, h6 *')) return 'drop';
    // Chrome satır içi formül için "math", blok formül için "block math" döndürür.
    const inline = cs.display.startsWith('inline') || cs.display.startsWith('ruby') || cs.display === 'math' || inFlexText;
    if (HARD.has(tag)) return inline ? 'drop' : 'wall';
    if (el.matches(ATOM)) {
      if (inline) return 'atom';
      if (tag === 'MATH') return 'wall';
    }
    // Wikipedia başlıkları satır içi gösterir; yine de kendi başına bir parçadır.
    if (!inline || el.matches(HEADING) || el.querySelector(BLOCKS)) return 'block';
    if (matchesAny(el, rules.exclude) || el.matches('[role=button], [aria-hidden=true]')) return 'drop';
    // Başlık yanındaki "#" / "¶" bağlantıları
    if (tag === 'A' && !/[\p{L}\p{N}]/u.test(el.textContent)) return 'drop';
    return 'inline';
  }

  function sameLook(el) {
    const a = getComputedStyle(el), b = getComputedStyle(el.parentElement);
    return ['color', 'fontWeight', 'fontStyle', 'backgroundColor', 'textDecorationLine', 'verticalAlign', 'fontFamily']
      .every((k) => a[k] === b[k] || (k === 'backgroundColor' && a[k] === 'rgba(0, 0, 0, 0)'));
  }

  function serialize(nodes, inFlexText) {
    const tags = new Map();
    let n = 0;
    const ser = (node, top) => {
      if (node.nodeType === 3) return node.nodeValue.replace(/\s+/g, ' ');
      if (node.nodeType !== 1 || isOurs(node)) return '';
      const kind = kindOf(node, top && inFlexText);
      if (kind === 'br') { const id = `x${++n}`; tags.set(id, node); return `<${id}></${id}>`; }
      if (kind === 'atom') {
        const text = node.textContent.replace(/\s+/g, ' ').trim();
        if (!text) return '';
        const id = `x${++n}`; tags.set(id, node);
        return `<${id}>${text}</${id}>`;
      }
      if (kind !== 'inline') return '';
      const keep = node.tagName === 'A' || !sameLook(node);
      const id = keep && `g${++n}`;
      const inner = [...node.childNodes].map((c) => ser(c, false)).join('');
      if (!keep || !inner.trim()) return inner;
      tags.set(id, node);
      return `<${id}>${inner}</${id}>`;
    };
    let src = nodes.map((x) => ser(x, true)).join('').replace(/\s+/g, ' ').trim();
    src = src.replace(/^(<x\d+><\/x\d+>\s*)+|(\s*<x\d+><\/x\d+>)+$/g, '').trim();
    // Parçanın tamamı tek etiketin içindeyse etiketi modele hiç gösterme.
    let outer = null;
    const m = /^<(g\d+)>(.*)<\/\1>$/.exec(src);
    if (m) { outer = tags.get(m[1]); src = m[2].trim(); }
    return { src, tags, outer };
  }

  function collect() {
    panelCache = new Map();
    const found = [], visited = new Set();

    const add = (el, run, included, cs, flexText) => {
      while (run.length && run.at(-1).nodeType === 3 && !run.at(-1).nodeValue.trim()) run.pop();
      if (!run.length) return;
      const { src, tags, outer } = serialize(run, flexText);
      const plain = src.replace(/<\/?[gx]\d+>/g, ' ').replace(/\s+/g, ' ').trim();
      if (!plain) return;
      const h = el.closest(HEADING);
      let links = 0;
      for (const n of run) {
        if (n.nodeType !== 1) continue;
        for (const a of n.localName === 'a' ? [n] : n.querySelectorAll('a')) links += a.textContent.trim().length;
      }
      found.push({
        el, src, tags, outer, plain, included, flexText,
        last: run.at(-1),
        label: run.every((n) => (n.nodeType === 3 ? !n.nodeValue.trim() : n.localName === 'label')),
        words: words(plain),
        pointer: cs.cursor === 'pointer',
        linkShare: el.closest('a') ? 1 : links / plain.length,
        level: h ? Number(h.getAttribute('aria-level') || h.tagName[1]) || 2 : 0,
      });
    };

    const walk = (el, included) => {
      if (visited.has(el)) return;
      visited.add(el);
      const cs = getComputedStyle(el);
      const flexText = /flex|grid/.test(cs.display) &&
        [...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim());
      let run = [];
      const flush = () => { add(el, run, included, cs, flexText); run = []; };
      for (const child of el.childNodes) {
        if (child.nodeType === 3) { if (run.length || child.nodeValue.trim()) run.push(child); continue; }
        if (child.nodeType !== 1 || isOurs(child)) continue;
        const kind = kindOf(child, flexText);
        // Metne katılmaz ama satırın parçasıdır; çeviri bunun da arkasına konur.
        if (kind === 'drop') { if (run.length) run.push(child); continue; }
        if (kind === 'br') {
          const prev = run.findLast((n) => n.nodeType !== 3 || n.nodeValue.trim());
          if (prev?.nodeName === 'BR') flush();
          else if (run.length) run.push(child);
        } else if (kind === 'inline' || kind === 'atom') run.push(child);
        else {
          flush();
          if (kind === 'wall') continue;
          const inc = matchesAny(child, rules.include);
          if (!inc && matchesAny(child, rules.exclude)) continue;
          // Ekrana sabitlenmiş küçük kutular: çerez bildirimi, duyuru, sohbet penceresi
          const floating = () => getComputedStyle(child).position === 'fixed' && words(child.textContent) < 150;
          if (inc || included || !(isUiRegion(child) || floating())) walk(child, inc || included);
        }
      }
      flush();
    };

    // Sayfanın ana bölümü belliyse üst duyuru, yan sütun gibi dış kısımlara bakma.
    const mains = [...document.querySelectorAll('main, [role=main]')].filter((m) => m.checkVisibility() && !m.parentElement.closest('main, [role=main]'));
    const big = mains.filter((m) => words(m.innerText) >= 150);
    for (const root of big.length ? big : [document.body]) walk(root, false);
    // Atlanan bir bölgenin (menü vb.) içindeki "da çevir" alanları
    for (const sel of rules.include) {
      let els = [];
      try { els = document.querySelectorAll(sel); } catch { /* bozuk kural */ }
      for (const el of els) if (!HARD.has(el.tagName) && el.checkVisibility()) walk(el, true);
    }

    for (const c of found) c.verdict = judge(c);
    // Bir listenin uzun maddesi çevriliyorsa kısa maddeleri de çevrilir.
    const lists = new Set(found.filter((c) => c.verdict === 'ok').map((c) => c.el.closest('li')?.parentElement).filter(Boolean));
    for (const c of found) if (c.verdict === 'short' && lists.has(c.el.closest('li')?.parentElement)) c.verdict = 'ok';
    // Başlık, ancak altında çevrilen bir yazı varsa çevrilir.
    found.forEach((c, i) => {
      // Haber listelerindeki uzun kart başlıkları kendi başına yazıdır.
      if (!c.level || c.included || c.verdict !== 'ok' || c.words >= 6) return;
      let hasText = false;
      for (let j = i + 1; j < found.length; j++) {
        if (found[j].level && found[j].level <= c.level) break;
        if (!found[j].level && found[j].verdict === 'ok') { hasText = true; break; }
      }
      if (!hasText) c.verdict = 'no';
    });
    return found.filter((c) => c.verdict === 'ok');
  }

  // ───────────── Çeviriyi sayfaya yerleştirme ─────────────

  function cleanClone(node, deep) {
    const c = node.cloneNode(deep);
    for (const e of [c, ...c.querySelectorAll('*')]) {
      for (const a of [...e.attributes]) if (a.name === 'id' || a.name === 'name' || a.name.startsWith('on')) e.removeAttribute(a.name);
    }
    return c;
  }

  // Bazı siteler vurguyu da kod gibi gösterir (`all`, `two`, `step by step`). Model böyle
  // sıradan sözcükleri çevirdiyse çevirisi kullanılır; komut, yol, seçenek ve kısaltmalar asla değişmez.
  const PLAIN_CODE = /^(?=..)[A-Z]?[a-z]+(?:[ ,'’]+[A-Z]?[a-z]+)*$/;
  function atomOutput(orig, said) {
    const src = orig.textContent.replace(/\s+/g, ' ').trim();
    const text = said.replace(/\s+/g, ' ').trim();
    const swap = orig.matches('code, kbd, samp, var') && text && text !== src && !/[<>]/.test(text) &&
      text.length <= src.length * 3 + 10 && (PLAIN_CODE.test(src) || (/^\d+([.,]\d+)?%$/.test(src) && text === '%' + src.slice(0, -1)));
    const el = cleanClone(orig, !swap);
    if (swap) el.append(text);
    return el;
  }

  // Modelin yanıtı yalnızca metin düğümü olarak eklenir, HTML olarak yorumlanmaz.
  function buildOutput(u, text) {
    const root = document.createDocumentFragment();
    let top = root;
    if (u.outer) { top = cleanClone(u.outer, false); root.append(top); }
    const stack = [{ node: top }];
    const put = (s) => s && stack.at(-1).node.append(s);
    const re = /<(\/?)([gx]\d+)\s*\/?>/g;
    let pos = 0, m;
    while ((m = re.exec(text))) {
      put(text.slice(pos, m.index));
      pos = re.lastIndex;
      const [, close, id] = m;
      const orig = u.tags.get(id);
      if (!orig) continue;
      if (close) {
        const at = stack.findLastIndex((s) => s.id === id);
        if (at > 0) stack.length = at;
      } else if (id[0] === 'x') {
        const end = text.indexOf(`</${id}>`, pos);
        put(atomOutput(orig, end >= 0 ? text.slice(pos, end) : ''));
        if (end >= 0) { pos = end + id.length + 3; re.lastIndex = pos; }
      } else {
        const el = cleanClone(orig, false);
        put(el);
        stack.push({ node: el, id });
      }
    }
    put(text.slice(pos));
    return root;
  }

  const units = new Map(); // öğe -> parçalar
  const churn = new WeakMap(); // öğe -> metni değiştiği anlar

  function place(u) {
    if (!u.out) {
      u.out = document.createElement(OUT);
      u.out.className = 'notranslate';
      u.out.translate = false;
      u.out.lang = 'tr';
      if (u.flexText) u.out.dataset.flex = '';
      if (getComputedStyle(u.el).textAlign === 'center') u.out.dataset.center = '';
    }
    if (u.flexText && !u.el.style.flexWrap) { u.el.style.flexWrap = 'wrap'; u.wrapped = true; }
    u.last.after(u.out);
  }
  function drop(u) {
    u.dead = true;
    u.out?.remove();
    if (u.wrapped) u.el.style.flexWrap = '';
  }

  // ───────────── Görünür olanı sıraya alma ve gönderme ─────────────

  let active = false, io, mo, scanTimer, flushTimer, running = 0, lastScroll = 0;
  let queue = [];
  let runs = []; // gönderilen parçalar, gönderiliş sırasıyla
  const SEEN_CHARS = 1500, MAX_CHARS = 2500, MAX_ITEMS = 16, PARALLEL = 2;
  const AHEAD = 900, BEHIND = 200; // ekranın altından ve üstünden kaç piksel çevrilsin

  function enqueue(u) {
    if (u.dead || u.state !== 'new') return;
    u.state = 'queued';
    queue.push(u);
    const since = Date.now();
    const flush = () => {
      // Hızlı kaydırma sürerken geçilen yerleri isteme; okur durunca (en çok yarım saniye) başla.
      if (Date.now() - lastScroll < 120 && Date.now() - since < 500) { flushTimer = setTimeout(flush, 60); return; }
      flushTimer = null; pump();
    };
    flushTimer ??= setTimeout(flush, 80);
  }

  function pump() {
    while (active && running < PARALLEL) {
      const pos = new Map(), stay = [];
      for (const u of queue) {
        if (u.dead) continue;
        const b = u.el.getBoundingClientRect();
        // Kaydırılıp geçilmiş yazıyı bırak; yeniden yaklaşınca sıraya girer.
        if (b.top - innerHeight > AHEAD + 100 || -b.bottom > BEHIND + 100) { u.state = 'new'; watch(u.el); continue; }
        pos.set(u, { far: Math.max(0, b.top - innerHeight, -b.bottom), top: b.top });
        stay.push(u);
      }
      queue = stay;
      if (!queue.length) return;
      // Önce ekrandaki, üstten alta; sonra ona en yakın olan.
      queue.sort((a, b) => pos.get(a).far - pos.get(b).far || pos.get(a).top - pos.get(b).top);
      const limit = pos.get(queue[0]).far ? MAX_CHARS : SEEN_CHARS;
      const batch = [];
      let size = 0;
      while (queue.length && batch.length < MAX_ITEMS && (!batch.length || size + queue[0].src.length <= limit)) {
        size += queue[0].src.length;
        batch.push(queue.shift());
      }
      running++;
      send(batch).finally(() => { running--; pump(); });
    }
  }

  const onScreen = (u) => { const b = u.el.getBoundingClientRect(); return b.bottom > 0 && b.top < innerHeight; };
  // Yukarıdan aşağıya göster: önceki istek ekranda hâlâ yazılıyorsa sonrakinin yanıtı bekler (takıldıysa beklemez).
  let renderTimer;
  function render() {
    if (!active) return;
    let blocked = false;
    for (const run of [...runs]) {
      if (blocked) { renderTimer ??= setTimeout(() => { renderTimer = null; render(); }, 500); return; }
      for (const [i, [text, done]] of run.parts) show(run.batch[i], text, done);
      run.parts.clear();
      if (run.ended) { runs = runs.filter((r) => r !== run); run.finish(); }
      else blocked = Date.now() - run.at < 4000 && run.batch.some((u) => !u.dead && u.state === 'queued' && onScreen(u));
    }
  }
  function onPart({ run: id, i, text, done }) {
    const run = runs.find((r) => r.id === id);
    if (!run?.batch[i]) return;
    run.parts.set(i, [text, done]);
    run.at = Date.now();
    render();
  }

  function show(u, text, done) {
    if (u.dead || u.state === 'done') return;
    u.out.replaceChildren(buildOutput(u, text));
    delete u.out.dataset.wait;
    if (!done) { u.out.dataset.live = ''; return; }
    delete u.out.dataset.live;
    u.state = 'done';
    // Çevirisi aslıyla aynıysa (ör. "Visual Studio") ikinci kez basma.
    const flat = (s) => s.replace(/\s+/g, '').toLowerCase();
    if (flat(u.out.textContent) === flat(u.plain)) { u.same = true; u.out.remove(); }
  }

  // Modele konuyu anlatan kısa bağlam: sayfa başlıkları, bulunulan bölüm ve hemen önceki iki yazı.
  // Yalnızca çevrilmek üzere seçilmiş yazılardan alınır; menü ve form metinleri girmez.
  const cut = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);
  function contextOf(batch) {
    const all = [...units.values()].flat().filter((u) => !u.dead && u.last.isConnected)
      .sort((a, b) => (a.last === b.last ? 0 : a.last.compareDocumentPosition(b.last) & 4 ? -1 : 1));
    const headings = [];
    let size = 0;
    for (const u of all) {
      if (!u.level) continue;
      const h = cut(u.plain, 80);
      if ((size += h.length) > 500) break;
      headings.push(h);
    }
    const prior = all.slice(0, Math.max(0, all.indexOf(batch[0])));
    const section = batch[0].level ? '' : cut(prior.findLast((u) => u.level)?.plain ?? '', 80);
    const before = prior.filter((u) => !u.level).slice(-2)
      .map((u) => [cut(u.plain, 300), u.state === 'done' && !u.same ? cut(u.out.textContent.trim(), 300) : '']);
    return { title: cut(document.title, 150), headings, section, before };
  }

  async function send(batch) {
    const context = contextOf(batch);
    for (const u of batch) { place(u); u.out.dataset.wait = ''; u.out.textContent = '…'; u.sent = true; }
    const run = { id: crypto.randomUUID?.() ?? String(Math.random()), batch, parts: new Map(), at: Date.now(), ended: false };
    runs.push(run);
    let r;
    try {
      r = await chrome.runtime.sendMessage({ type: 'translate', run: run.id, texts: batch.map((u) => u.src), context });
    } catch (e) {
      if (!alive()) return stop();
      r = { error: 'Eklentiye ulaşılamadı.', code: 'FAILED' };
    }
    if (!active) return;
    batch.forEach((u, i) => { if (r?.results?.[i]) run.parts.set(i, [r.results[i], true]); });
    run.ended = true;
    run.finish = () => {
      for (const u of batch) if (!u.dead && u.state !== 'done') { u.state = 'failed'; u.out.remove(); }
      if (r?.error && !answering) toast(r.error, [
        ['Tekrar dene', retryFailed],
        ['Ayarlar', () => chrome.runtime.sendMessage({ type: 'openOptions' })],
      ]);
    };
    render();
  }

  function retryFailed() {
    for (const list of units.values()) for (const u of list) if (u.state === 'failed') { u.state = 'new'; watch(u.el); }
  }

  const watch = (el) => { io.unobserve(el); io.observe(el); };

  function scan() {
    if (!active) return;
    const byEl = new Map();
    for (const c of collect()) byEl.has(c.el) ? byEl.get(c.el).push(c) : byEl.set(c.el, [c]);

    for (const [el, list] of units) {
      const next = byEl.get(el);
      const keep = list.filter((u) => {
        const c = next?.find((c) => !c.taken && c.src === u.src);
        if (c) { c.taken = true; Object.assign(u, { last: c.last, tags: c.tags, outer: c.outer }); return true; }
        if (u.sent && next) churn.set(el, [...(churn.get(el) ?? []), Date.now()]);
        drop(u);
        return false;
      });
      if (keep.length) units.set(el, keep);
      else { units.delete(el); io.unobserve(el); }
      // Site çevirimizi sildiyse geri koy; ısrar ederse vazgeç.
      for (const u of keep) if (u.state === 'done' && !u.same && !u.out.isConnected && (u.back = (u.back ?? 0) + 1) <= 3) place(u);
    }

    for (const [el, list] of byEl) {
      const fresh = list.filter((c) => !c.taken);
      if (!fresh.length) continue;
      // Sürekli değişen metin (sayaç vb.) para yakmasın: dakikada en çok 5 kez.
      const recent = (churn.get(el) ?? []).filter((t) => Date.now() - t < 60000);
      if (recent.length >= 5) continue;
      const added = fresh.map((c) => ({ ...c, state: 'new' }));
      units.set(el, [...(units.get(el) ?? []), ...added]);
      // Yeni değişmiş metin önce durulsun.
      if (recent.length) setTimeout(() => { if (active && added.some((u) => !u.dead)) watch(el); }, 1000);
      else watch(el);
    }
  }

  let lastCost = 0;
  function scheduleScan(delay = 400) {
    scanTimer ??= setTimeout(() => {
      scanTimer = null;
      const t = performance.now();
      scan();
      lastCost = performance.now() - t;
    }, Math.max(delay, lastCost * 10)); // ağır sayfada seyrek tara
  }

  const onScroll = () => { lastScroll = Date.now(); };
  const onClick = () => scheduleScan(600); // açılır bölümler
  const oursOnly = (m) => (m.target.nodeType === 1 ? m.target : m.target.parentElement)?.closest(OUT) ||
    (m.type === 'childList' && [...m.addedNodes, ...m.removedNodes].every((n) => isOurs(n)));

  function start() {
    if (active) return;
    active = true;
    // Kaydırdıkça çevir: yalnızca bir ekran kadar önden git ki uzaktaki yazı ekrandakiyle yarışmasın.
    const margin = `${BEHIND}px 0px ${AHEAD}px 0px`;
    io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        io.unobserve(e.target);
        units.get(e.target)?.forEach(enqueue);
      }
    }, { rootMargin: margin, scrollMargin: margin });
    mo = new MutationObserver((ms) => { if (!ms.every(oursOnly)) scheduleScan(); });
    mo.observe(document.body, { childList: true, characterData: true, subtree: true });
    document.addEventListener('click', onClick, true);
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    scan();
  }

  function stop() {
    active = false;
    io?.disconnect(); mo?.disconnect();
    clearTimeout(scanTimer); clearTimeout(flushTimer);
    scanTimer = flushTimer = null;
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('scroll', onScroll, true);
    for (const list of units.values()) list.forEach(drop);
    units.clear();
    queue = [];
    runs = [];
  }

  // ───────────── Bildirim ve alan seçici (sayfanın stilinden yalıtılmış) ─────────────

  const UI_CSS = `:host{all:initial}
    .bar{position:fixed;right:16px;bottom:16px;max-width:380px;z-index:2147483647;background:#1f2229;color:#e6ebf5;
      font:14px/1.45 system-ui,sans-serif;padding:12px 14px;border-radius:8px;border:1px solid #3a3f4a;box-shadow:0 6px 24px #0006}
    .text{white-space:pre-wrap;overflow-wrap:anywhere;max-height:50vh;overflow:auto}
    .head{font-weight:600;margin-bottom:6px}
    .row{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
    button{font:inherit;color:inherit;background:#2d313a;border:1px solid #4a505d;border-radius:6px;padding:5px 10px;cursor:pointer}
    label{display:block;margin-top:8px}
    input{display:block;box-sizing:border-box;width:100%;margin-top:3px;font:inherit;color:inherit;background:#16181d;border:1px solid #4a505d;border-radius:6px;padding:6px 9px}
    button.main{background:#5aa9ff;border-color:#5aa9ff;color:#16181d}
    button:focus-visible,input:focus-visible{outline:2px solid #5aa9ff;outline-offset:2px}
    .box{position:fixed;z-index:2147483646;pointer-events:none;border:2px solid #5aa9ff;background:#5aa9ff22;border-radius:4px}`;
  let ui;
  function panel(text, buttons) {
    closePanel();
    ui = document.createElement(OUT); // kendi etiketimiz: tarama bunu görmezden gelir
    ui.style.cssText = 'all:initial!important;position:fixed!important';
    const sh = ui.attachShadow({ mode: 'closed' });
    const css = document.createElement('style'); css.textContent = UI_CSS;
    const bar = document.createElement('div'); bar.className = 'bar'; bar.setAttribute('role', 'status');
    const msg = document.createElement('div'); msg.className = 'text'; msg.textContent = text;
    const row = document.createElement('div'); row.className = 'row';
    for (const [label, fn, main] of buttons) {
      const b = document.createElement('button');
      b.textContent = label;
      if (main) b.className = 'main';
      b.onclick = (e) => { e.stopPropagation(); fn(); };
      row.append(b);
    }
    bar.append(msg, row);
    sh.append(css, bar);
    document.documentElement.append(ui);
    return { sh, msg };
  }
  function closePanel() { ui?.remove(); ui = null; answering = null; clearTimeout(toastTimer); }

  let toastTimer, answering = null; // açık açıklama kutusu; arka plandaki çeviri hatası onu kapatmasın
  function toast(text, buttons = []) {
    if (picking) return;
    clearTimeout(toastTimer);
    panel(text, [...buttons.map(([l, f]) => [l, () => { closePanel(); f(); }]), ['Kapat', closePanel]]);
    toastTimer = setTimeout(() => { if (!picking) closePanel(); }, 12000);
  }

  let lastTarget = null, lastY = 0, picking = false;
  document.addEventListener('contextmenu', (e) => { lastTarget = e.composedPath()[0]; lastY = e.clientY; }, true);

  // Sağ tıklanan yazı: çevirinin veya aslının üstü olabilir.
  function clickedUnit() {
    const el = lastTarget?.nodeType === 1 ? lastTarget : lastTarget?.parentElement;
    const out = el?.closest(OUT);
    if (out) return [...units.values()].flat().find((u) => u.out === out);
    for (let p = el; p && p !== document.body; p = p.parentElement) {
      const list = units.get(p)?.filter((u) => u.state === 'done');
      // Bir kutuda birden çok yazı varsa çevirisi tıklanan yerin altında kalan ilk yazı
      if (list?.length) return list.find((u) => u.out.isConnected && u.out.getBoundingClientRect().bottom >= lastY) ?? list.at(-1);
    }
  }
  function replaceText(src, text) {
    for (const u of [...units.values()].flat()) {
      if (u.dead || u.src !== src || u.state !== 'done') continue;
      Object.assign(u, { state: 'queued', same: false });
      if (!u.out.isConnected) place(u);
      show(u, text, true);
    }
  }
  async function again() {
    if (!active) return toast('Önce çeviriyi aç (Alt+T).');
    const u = clickedUnit();
    if (u?.state !== 'done') return toast('Burada çevrilmiş bir yazı yok. Çevrilen yazının üstüne sağ tıkla.');
    if (u.busy) return;
    u.busy = true;
    u.out.dataset.wait = '';
    toast('Yeniden çevriliyor…');
    const ask = (msg) => chrome.runtime.sendMessage(msg).catch(() => ({ error: 'Eklentiye ulaşılamadı.' }));
    const r = await ask({ type: 'again', text: u.src, context: contextOf([u]) });
    u.busy = false;
    delete u.out.dataset.wait;
    if (!alive()) return stop();
    if (!active) return;
    if (r?.text) {
      replaceText(u.src, r.text);
      toast(`${r.by} yeniden çevirdi.`, r.undo ? [['Öncekine dön', async () => {
        const back = await ask({ type: 'undoAgain', text: u.src });
        if (back?.text) replaceText(u.src, back.text);
      }]] : []);
    } else toast(r?.same ? 'Yeniden denendi, aynı çeviri geldi.' : r?.error ?? 'Yeniden çevrilemedi.');
  }

  // ── Seçileni çevir, basitçe açıkla, kelime defteri ──
  const cloneText = (frag) => { // bizim çevirilerimiz hariç metin; blok sınırları satır olur
    frag.querySelectorAll(`${OUT},script,style`).forEach((x) => x.remove());
    const w = document.createTreeWalker(frag, 4);
    for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/\s+/g, ' ');
    frag.querySelectorAll('p,li,div,h1,h2,h3,h4,h5,h6,tr,br,pre,dd,dt,blockquote').forEach((x) => { x.before('\n'); x.after('\n'); });
    return frag.textContent.split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
  };
  function blockOf(node) {
    let e = node?.nodeType === 1 ? node : node?.parentElement;
    e = e?.closest(OUT)?.parentElement ?? e;
    while (e && e !== document.body && getComputedStyle(e).display.startsWith('inline')) e = e.parentElement;
    return e && e !== document.body && e !== document.documentElement && e.textContent.length < 20000 ? e : null;
  }
  // Seçim veya sağ tıklanan yazı, geçtiği cümle ve paragrafıyla
  function picked(menuText) {
    const sel = getSelection(), range = sel?.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0) : null;
    const outOf = (n) => (n?.nodeType === 1 ? n : n?.parentElement)?.closest(OUT);
    const inOut = !!range && !!outOf(range.startContainer) && !!outOf(range.endContainer);
    const block = blockOf(range ? range.startContainer : lastTarget);
    const paragraph = block ? cloneText(block.cloneNode(true)).replace(/\n/g, ' ') : '';
    const text = (range ? cloneText(range.cloneContents()) : '') || (menuText ?? '').trim();
    let sentence = '';
    if (range && block?.contains(range.startContainer) && !inOut) {
      const pre = document.createRange();
      pre.setStart(block, 0); pre.setEnd(range.startContainer, range.startOffset);
      const from = cloneText(pre.cloneContents()).length;
      for (const { segment, index } of new Intl.Segmenter('en', { granularity: 'sentence' }).segment(paragraph)) {
        if (!segment.includes(text)) continue;
        sentence = segment.trim();
        if (index + segment.length > from) break;
      }
    }
    const heads = block ? [...document.querySelectorAll(HEADING)].filter((h) => h !== block && h.compareDocumentPosition(block) & 4) : [];
    const section = heads.length ? cloneText(heads.at(-1).cloneNode(true)).replace(/\n/g, ' ').replace(/\s*[#¶]$/, '') : '';
    return { text, inOut, sentence: cut(sentence, 400), about: { title: cut(document.title, 150), section: cut(section, 80), paragraph: cut(paragraph, 1200) } };
  }

  function answerPanel(title, text, buttons = []) {
    const { sh, msg } = panel(text, [...buttons, ['Kapat', closePanel]]);
    const head = document.createElement('div'); head.className = 'head'; head.textContent = title;
    msg.before(head);
    return (answering = { id: crypto.randomUUID?.() ?? String(Math.random()), msg, sh });
  }
  const bg = (msg) => chrome.runtime.sendMessage(msg).catch(() => ({ error: 'Eklentiye ulaşılamadı. Sayfayı yenile.' }));
  const short = (t) => (t.length > 70 ? `${t.slice(0, 70)}…` : t).replace(/\n/g, ' ');
  const isWord = (t) => t.length <= 60 && !t.includes('\n') && words(t) >= 1 && words(t) <= 4;
  const trimWord = (t) => t.replace(/^[\s"'“”‘’`(),.;:!?]+|[\s"'“”‘’`(),.;:!?]+$/g, '');
  const meaning = (v) => v.tr + (v.note ? `\n${v.note}` : '');

  async function explain(menuText, from) {
    if (picking) return;
    const p = from ?? picked(menuText);
    const text = p.text || clickedUnit()?.plain || p.about.paragraph;
    if (!text) return toast('Açıklanacak yazı bulunamadı. Yazının üstüne sağ tıkla veya bir bölüm seç.');
    if (text.length > 3000) return toast('Çok uzun. En fazla birkaç paragraf seç.');
    const a = answerPanel(`Açıklama: ${short(text)}`, 'Düşünüyor…');
    const about = { ...p.about, paragraph: p.about.paragraph === text ? '' : p.about.paragraph };
    const r = await bg({ type: 'explain', run: a.id, text, about });
    if (answering !== a) return; // kullanıcı kapattı veya başka kutu açtı
    a.msg.textContent = r?.value ?? r?.error ?? 'Yanıt alınamadı.';
  }
  async function translateSelection(menuText) {
    if (picking) return;
    const p = picked(menuText);
    if (!p.text) return toast('Önce çevrilecek yazıyı seç.');
    if (p.inOut || isTurkish(p.text)) return toast('Bu yazı zaten Türkçe.');
    if (p.text.length > 3000) return toast('Çok uzun. En fazla birkaç paragraf seç.');
    const word = trimWord(p.text), single = isWord(word);
    const a = answerPanel(short(p.text), 'Çevriliyor…');
    // Tek sözcüğün anlamı cümleye bağlıdır, bu yüzden sözlük sorusu olarak gider.
    const lines = p.text.split('\n').slice(0, 40);
    const r = single ? await bg({ type: 'lookupWord', word, sentence: p.sentence, about: p.about })
      : await bg({ type: 'translate', texts: lines, context: { title: p.about.title, section: p.about.section, before: lines.length === 1 && p.about.paragraph !== p.text ? [[cut(p.about.paragraph, 600), '']] : [] } });
    if (answering !== a) return;
    const done = single ? r?.value && meaning(r.value) : r?.results?.some(Boolean) && r.results.map((t, i) => t ?? lines[i]).join('\n\n');
    if (!done) { a.msg.textContent = r?.error ?? 'Çevrilemedi.'; return; }
    answerPanel(short(p.text), done, [['Basitçe açıkla', () => explain('', p)], ...(single ? [['Deftere ekle', () => addWord('', p)]] : [])]);
  }
  async function addWord(menuText, from) {
    if (picking) return;
    const p = from ?? picked(menuText), word = trimWord(p.text);
    if (p.inOut) return toast('Sözcüğü çeviriden değil, İngilizce yazıdan seç.');
    if (!isWord(word)) return toast('Defter için en fazla dört sözcük seç.');
    const a = answerPanel(word, 'Anlamına bakılıyor…');
    const r = await bg({ type: 'addWord', word, sentence: p.sentence, about: p.about });
    if (!r?.value) { if (answering === a) a.msg.textContent = r?.error ?? 'Eklenemedi.'; return; }
    if (answering !== a) return;
    answerPanel(word, `${meaning(r.value)}\n\n${r.exists ? 'Zaten defterde.' : 'Deftere eklendi.'}`, [
      ['Defteri aç', () => bg({ type: 'openWords' })],
      ...(r.exists ? [] : [['Geri al', async () => { closePanel(); await bg({ type: 'removeWord', word }); }]]),
    ]);
  }

  // "Terim ekle": seçilen sözcüğün hep nasıl çevrileceğini sorar.
  async function addTerm(selected) {
    if (picking) return;
    let term = selected.replace(/\s+/g, ' ').replace(/^[\s"'“”‘’`(),.;:!?]+|[\s"'“”‘’`(),.;:!?]+$/g, '');
    if (term.length > 60) return toast('Terim için yalnızca bir veya birkaç sözcük seç.');
    // Çevirinin içinden Türkçe bir sözcük seçildiyse İngilizcesi bilinmez, kullanıcı yazar.
    const at = getSelection()?.anchorNode;
    const u = [...units.values()].flat().find((u) => u.out && u.out === at?.parentElement?.closest(OUT));
    const fromOut = u && !u.plain.toLowerCase().includes(term.toLowerCase());
    if (fromOut) term = '';
    const known = term ? (await chrome.runtime.sendMessage({ type: 'currentTerm', term }).catch(() => null))?.tr : undefined;
    picking = true;
    clearTimeout(toastTimer);
    const close = () => { picking = false; closePanel(); };
    const save = async (keep) => {
      if (!en.value.trim()) { msg.textContent = 'Terimin İngilizcesini yaz.'; en.focus(); return; }
      if (!keep && !tr.value.trim()) { msg.textContent = 'Türkçesini yaz veya "İngilizce kalsın"a bas.'; tr.focus(); return; }
      const list = [...units.values()].flat().filter((u) => !u.dead);
      const ask = { type: 'addTerm', term: en.value, tr: keep ? '' : tr.value, texts: list.map((u) => u.src) };
      close();
      const r = await chrome.runtime.sendMessage(ask).catch(() => null);
      if (!r?.hit) return toast(r?.error ?? 'Terim kaydedilemedi.');
      let n = 0;
      for (const i of r.hit) {
        const u = list[i];
        if (u.dead || !['done', 'failed'].includes(u.state)) continue;
        Object.assign(u, { state: 'new', same: false }); // ekrana yakınsa hemen, değilse kaydırınca çevrilir
        watch(u.el); n++;
      }
      toast(`"${r.term}" listeye eklendi.${n ? ` Bu sayfada ${n} yazı yeniden çevriliyor.` : ''} Ayarlar > Terimler'den değiştirebilirsin.`);
    };
    const { sh, msg } = panel(known === undefined ? 'Bu terim bundan sonra hep nasıl çevrilsin?' : known ? 'Bu terim listede var, karşılığını değiştirebilirsin.' : 'Bu terim listede: şu an İngilizce kalıyor.',
      [['Kaydet', () => save(false), true], ['İngilizce kalsın', () => save(true)], ['Vazgeç', close]]);
    const field = (text, value) => {
      const l = document.createElement('label'), i = document.createElement('input');
      i.value = value; i.maxLength = 80; i.spellcheck = false;
      l.append(text, i); sh.querySelector('.row').before(l);
      return i;
    };
    const en = field('İngilizcesi', term), tr = field('Türkçesi', fromOut ? selected.trim() : known ?? '');
    // Yazılan harfler sitenin kısayollarını tetiklemesin.
    for (const type of ['keydown', 'keyup', 'keypress']) sh.querySelector('.bar').addEventListener(type, (e) => {
      e.stopPropagation();
      if (type === 'keydown' && e.key === 'Escape') close();
      if (type === 'keydown' && e.key === 'Enter' && e.target.localName === 'input') save(false);
    });
    (term ? tr : en).focus();
  }

  function selectorOf(el) {
    const part = (e) => {
      if (e.id && /^[a-z][a-z_-]{2,}$/i.test(e.id)) return `${e.localName}#${CSS.escape(e.id)}`;
      const cls = [...e.classList].filter((c) => /^[a-z][a-z0-9_-]{2,30}$/i.test(c) && !/\d{3}|^(css|sc|jsx|svelte)-/.test(c)).slice(0, 3);
      return e.localName + cls.map((c) => '.' + CSS.escape(c)).join('');
    };
    let sel = part(el);
    for (let p = el.parentElement, i = 0; p && p !== document.documentElement && i < 5; p = p.parentElement, i++) {
      if (sel.includes('#') || document.querySelectorAll(sel).length === 1) break;
      sel = `${part(p)} > ${sel}`;
    }
    return sel;
  }

  function pick(mode) {
    let el = lastTarget?.nodeType === 1 ? lastTarget : lastTarget?.parentElement;
    el = el?.closest(OUT)?.parentElement ?? el;
    if (!el?.isConnected || el === document.documentElement || el === document.body) {
      return toast('Alan seçilemedi. İstediğin yazının üstüne sağ tıklayıp tekrar dene.');
    }
    while (getComputedStyle(el).display.startsWith('inline') && el.parentElement !== document.body) el = el.parentElement;
    picking = true;
    const path = [];
    const box = document.createElement('div'); box.className = 'box';
    let frame;
    const done = () => { picking = false; cancelAnimationFrame(frame); closePanel(); document.removeEventListener('keydown', onKey, true); };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(); } };
    const { sh, msg } = panel('', [
      ['Kaydet', async () => {
        const selector = selectorOf(el);
        done();
        const r = await chrome.runtime.sendMessage({ type: 'addRule', mode, selector });
        if (r?.exclude) rules = r;
        active ? scan() : start();
      }, true],
      ['Genişlet', () => { if (el.parentElement && el.parentElement !== document.body) { path.push(el); el = el.parentElement; show(); } }],
      ['Daralt', () => { if (path.length) { el = path.pop(); show(); } }],
      ['Vazgeç', done],
    ]);
    sh.append(box);
    const show = () => {
      const n = document.querySelectorAll(selectorOf(el)).length;
      msg.textContent = (mode === 'exclude' ? 'Bu alan bundan sonra çevrilmesin mi?' : 'Bu alan da çevrilsin mi?') +
        (n > 1 ? ` Kural bu sayfada benzer ${n} yere uygulanır.` : '');
    };
    const follow = () => {
      const r = el.getBoundingClientRect();
      box.style.cssText = `left:${r.left - 4}px;top:${r.top - 4}px;width:${r.width + 4}px;height:${r.height + 4}px`;
      frame = requestAnimationFrame(follow);
    };
    document.addEventListener('keydown', onKey, true);
    show(); follow();
  }

  // ───────────── Eklentiyle haberleşme ─────────────

  const alive = () => { try { return !!chrome.runtime?.id; } catch { return false; } };
  const ready = chrome.runtime.sendMessage({ type: 'config' }).then((c) => {
    if (c?.rules) rules = c.rules;
    if (c?.auto) start();
  }).catch(() => {});

  chrome.runtime.onMessage.addListener((msg, _s, reply) => {
    if (msg.type === 'part') { onPart(msg); return; }
    if (msg.type === 'answer') { if (answering?.id === msg.run) answering.msg.textContent = msg.text; return; }
    ready.then(() => {
      if (msg.type === 'toggle') active ? stop() : start();
      if (msg.type === 'start') start();
      if (msg.type === 'stop') stop();
      if (msg.type === 'pick') pick(msg.mode);
      if (msg.type === 'again') again();
      if (msg.type === 'term') addTerm(msg.text);
      if (msg.type === 'explain') explain(msg.text);
      if (msg.type === 'selection') translateSelection(msg.text);
      if (msg.type === 'word') addWord(msg.text);
      reply({ active });
    });
    return true;
  });

  globalThis.__satiralti = { alive, stop };
})();
