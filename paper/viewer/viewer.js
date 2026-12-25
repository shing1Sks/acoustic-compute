// Paper viewer: renders paper.tex, re-renders when it changes, and keeps side notes anchored to selected text.
(function () {
  const paper = document.getElementById('paper');
  const cardsEl = document.getElementById('cards');
  const orphansEl = document.getElementById('orphans');
  const addBtn = document.getElementById('add-note');
  const statusEl = document.getElementById('status');
  const showResolved = document.getElementById('show-resolved');
  let notes = [], mtime = 0, activeId = null, pending = null;

  // ---------- text index: every visible text node of the paper, in order, so a quote can be found again
  function textNodes() {
    const w = document.createTreeWalker(paper, NodeFilter.SHOW_TEXT, {
      acceptNode: n => n.parentElement.closest('.katex-mathml') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
    const out = []; let pos = 0, n;
    while ((n = w.nextNode())) { out.push({ node: n, start: pos }); pos += n.data.length; }
    return out;
  }
  const fullText = nodes => nodes.map(x => x.node.data).join('');
  function offsetOf(nodes, node, off) {
    for (const x of nodes) if (x.node === node) return x.start + off;
    // selection boundary on an element: use the first text node inside it
    const el = node.nodeType === 1 ? node.childNodes[off] || node : node;
    for (const x of nodes) if (el.contains && el.contains(x.node)) return x.start;
    return -1;
  }
  function rangeAt(nodes, a, b) {
    const r = document.createRange(); let set = 0;
    for (const x of nodes) {
      const end = x.start + x.node.data.length;
      if (!set && a >= x.start && a <= end) { r.setStart(x.node, a - x.start); set = 1; }
      if (set && b <= end) { r.setEnd(x.node, b - x.start); return r; }
    }
    return null;
  }
  const norm = s => s.replace(/\s+/g, ' ').trim();
  function findQuote(nodes, text, quote, nth) {
    // exact first, then whitespace-tolerant
    let idx = -1, from = 0;
    for (let k = 0; k <= nth; k++) { idx = text.indexOf(quote, from); if (idx < 0) break; from = idx + 1; }
    if (idx >= 0) return rangeAt(nodes, idx, idx + quote.length);
    const first = text.indexOf(quote.slice(0, 24));
    return first >= 0 ? rangeAt(nodes, first, Math.min(text.length, first + quote.length)) : null;
  }

  // ---------- rendering the paper
  async function loadPaper() {
    const y = window.scrollY;
    try {
      const tex = await (await fetch('/paper.tex', { cache: 'no-store' })).text();
      const stage = document.createElement('div'); stage.className = 'stage'; stage.innerHTML = window.renderLatex(tex);
      paper.innerHTML = ''; paper.appendChild(stage);
      await Promise.all([...stage.querySelectorAll('img')].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })));
      // fonts (the maths fonts load lazily) must be ready before measuring, or text overflows the columns later
      stage.style.cssText = 'position:absolute;visibility:hidden;width:339px';
      await document.fonts.ready; await new Promise(r => setTimeout(r, 50)); await document.fonts.ready;
      stage.style.cssText = '';
      paginate(stage);
      statusEl.textContent = 'rendered ' + new Date().toLocaleTimeString();
    } catch (e) {
      paper.innerHTML = '<pre class="err">' + e.stack + '</pre>';
      statusEl.textContent = 'render error';
    }
    await Promise.all([...paper.querySelectorAll('img')].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })));
    window.scrollTo(0, y);
    layoutNotes();
  }

  // ---------- two-column pages: blocks flow into fixed-size pages, paragraphs and lists split across columns,
  // wide figures/tables float to the top of the next page (as figure* does in LaTeX)
  function paginate(stage) {
    const blocks = [...stage.children]; stage.remove();
    let page, cols, pageNo = 0; const floats = [];
    const over = () => cols.scrollWidth > cols.clientWidth + 2;
    function newPage() {
      page = document.createElement('section'); page.className = 'page';
      const top = document.createElement('div'); top.className = 'page-top'; page.appendChild(top);
      cols = document.createElement('div'); cols.className = 'cols'; page.appendChild(cols);
      const foot = document.createElement('div'); foot.className = 'page-foot'; foot.textContent = ++pageNo; page.appendChild(foot);
      paper.appendChild(page);
      while (floats.length) { top.appendChild(floats.shift()); }
      cols.style.height = (page.clientHeight - parseFloat(getComputedStyle(page).paddingTop) - parseFloat(getComputedStyle(page).paddingBottom) - top.offsetHeight - 28) + 'px';
    }
    const textLen = el => { let n = 0; const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); while (w.nextNode()) n += w.currentNode.data.length; return n; };
    function splitAt(el, k) {                      // move everything after text offset k into a copy of el
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let n = 0, node;
      while ((node = w.nextNode())) { if (n + node.data.length >= k) break; n += node.data.length; }
      if (!node) return null;
      const r = document.createRange(); r.setStart(node, k - n); r.setEndAfter(el.lastChild);
      const rest = el.cloneNode(false); rest.appendChild(r.extractContents()); rest.classList.add('cont'); return rest;
    }
    function place(el) {
      cols.appendChild(el);
      if (!over()) return;
      if (el.tagName === 'P') {                    // largest word-boundary prefix that fits
        const html = el.innerHTML, cuts = [];
        { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let pos = 0;      // cut only at spaces outside maths
          while (w.nextNode()) { const t = w.currentNode, inMath = t.parentElement.closest('.katex');
            if (!inMath) for (let i = 1; i < t.data.length; i++) if (t.data[i] === ' ' && t.data[i - 1] !== ' ') cuts.push(pos + i);
            pos += t.data.length; } }
        let lo = 0, hi = cuts.length - 1, best = -1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1; el.innerHTML = html; const rest = splitAt(el, cuts[mid]);
          if (rest && !over()) { best = mid; lo = mid + 1; } else hi = mid - 1;
        }
        el.innerHTML = html;
        if (best >= 0) { const rest = splitAt(el, cuts[best]); newPage(); place(rest); return; }
      } else if ((el.tagName === 'UL' || el.tagName === 'OL') && el.children.length > 1) {
        const rest = el.cloneNode(false); rest.classList.add('cont');
        while (over() && el.children.length > 1) rest.prepend(el.lastElementChild);
        if (!over()) { if (el.tagName === 'OL') rest.start = (el.start || 1) + el.children.length; newPage(); place(rest); return; }
        while (rest.firstChild) el.appendChild(rest.firstChild);
      }
      el.remove();
      if (!cols.children.length) { cols.appendChild(el); return; }   // too big for an empty page: let it be
      newPage(); place(el);
    }
    newPage();
    blocks.forEach(el => {
      if (el.classList.contains('title-block') || el.classList.contains('abstract')) {
        page.querySelector('.page-top').appendChild(el);
        cols.style.height = (parseFloat(cols.style.height) - el.offsetHeight - 14) + 'px';
      } else if (el.classList.contains('wide')) {
        floats.push(el);
        if (!cols.children.length && !page.querySelector('.page-top').children.length) { page.querySelector('.page-top').appendChild(floats.shift()); cols.style.height = (parseFloat(cols.style.height) - el.offsetHeight - 14) + 'px'; }
      } else place(el);
    });
    if (floats.length) newPage();
  }

  // ---------- notes
  async function api(body) {
    const r = await fetch('/api/notes', body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    return r.json();
  }
  const visible = () => notes.filter(n => showResolved.checked || n.status !== 'resolved');

  function layoutNotes() {
    const nodes = textNodes(), text = fullText(nodes), ranges = [], activeRanges = [];
    const top0 = cardsEl.getBoundingClientRect().top;
    const placed = [];
    cardsEl.innerHTML = ''; orphansEl.innerHTML = '';
    visible().forEach(n => {
      const r = findQuote(nodes, text, n.quote, n.nth || 0);
      const card = makeCard(n, !r);
      if (r) {
        (n.id === activeId ? activeRanges : ranges).push(r);
        placed.push({ card, y: r.getBoundingClientRect().top - top0 });
        cardsEl.appendChild(card);
      } else orphansEl.appendChild(card);
    });
    placed.sort((a, b) => a.y - b.y);
    let floor = 0;
    placed.forEach(p => { const y = Math.max(p.y, floor); p.card.style.top = y + 'px'; floor = y + p.card.offsetHeight + 10; });
    cardsEl.style.height = floor + 'px';
    if (window.CSS && CSS.highlights) {
      CSS.highlights.set('notes', new Highlight(...ranges));
      CSS.highlights.set('note-active', new Highlight(...activeRanges));
    }
    document.getElementById('note-count').textContent = notes.filter(n => n.status !== 'resolved').length ? '· ' + notes.filter(n => n.status !== 'resolved').length + ' open' : '';
  }

  function makeCard(n, orphan) {
    const c = document.createElement('div'); c._id = n.id;
    c.className = 'card' + (orphan ? ' orphan' : '') + (n.status === 'resolved' ? ' resolved' : '') + (n.id === activeId ? ' active' : '');
    c.innerHTML = (orphan ? '<div class="tag">the quoted text changed</div>' : '') +
      '<div class="quote"></div><textarea placeholder="Write a note…"></textarea>' +
      (n.reply ? '<div class="reply"></div>' : '') +
      '<div class="row"><span>' + (n.updated || '') + '</span><span><button class="res">' + (n.status === 'resolved' ? 'Reopen' : 'Resolve') +
      '</button> &nbsp; <button class="del">Delete</button></span></div>';
    c.querySelector('.quote').textContent = '“' + n.quote + '”';
    const ta = c.querySelector('textarea'); ta.value = n.text || '';
    if (n.reply) c.querySelector('.reply').textContent = n.reply;
    let timer = null;
    ta.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => save({ ...n, text: ta.value }), 500); });
    ta.addEventListener('focus', () => setActive(n.id, false));
    c.querySelector('.quote').addEventListener('click', () => setActive(n.id, true));
    c.querySelector('.res').addEventListener('click', async () => { notes = await api({ note: { ...n, text: ta.value, status: n.status === 'resolved' ? 'open' : 'resolved' } }); layoutNotes(); });
    c.querySelector('.del').addEventListener('click', async () => { if (!ta.value || confirmDelete(c)) { notes = await api({ op: 'delete', id: n.id }); layoutNotes(); } });
    if (n.id === pending) { setTimeout(() => ta.focus(), 30); pending = null; }
    return c;
  }
  function confirmDelete(card) {                                                       // two clicks instead of a browser dialog
    const b = card.querySelector('.del');
    if (b.dataset.armed) return true;
    b.dataset.armed = 1; b.textContent = 'Really delete?'; setTimeout(() => { delete b.dataset.armed; b.textContent = 'Delete'; }, 2500);
    return false;
  }
  async function save(n) {
    const i = notes.findIndex(x => x.id === n.id); if (i >= 0) notes[i] = n;
    const fresh = await api({ note: n });
    notes = fresh;
  }
  function setActive(id, scroll) {
    activeId = id;
    document.querySelectorAll('.card').forEach(c => c.classList.remove('active'));
    const nodes = textNodes(), n = notes.find(x => x.id === id);
    const r = n && findQuote(nodes, fullText(nodes), n.quote, n.nth || 0);
    const others = [];
    visible().forEach(x => { if (x.id !== id) { const rr = findQuote(nodes, fullText(nodes), x.quote, x.nth || 0); if (rr) others.push(rr); } });
    if (CSS.highlights) { CSS.highlights.set('notes', new Highlight(...others)); CSS.highlights.set('note-active', new Highlight(...(r ? [r] : []))); }
    if (r && scroll) window.scrollTo({ top: window.scrollY + r.getBoundingClientRect().top - 140, behavior: 'smooth' });
    [...cardsEl.children, ...orphansEl.children].forEach(c => { if (c._id === id) c.classList.add('active'); });
  }

  // ---------- selecting text -> "+ Note"
  document.addEventListener('mouseup', e => {
    if (e.target === addBtn) return;
    setTimeout(() => {
      const sel = window.getSelection();
      if (!sel.rangeCount || sel.isCollapsed || !paper.contains(sel.anchorNode)) { addBtn.hidden = true; return; }
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      addBtn.style.left = (rect.right + window.scrollX + 6) + 'px';
      addBtn.style.top = (rect.top + window.scrollY - 34) + 'px';
      addBtn.hidden = false;
    }, 0);
  });
  addBtn.addEventListener('mousedown', e => e.preventDefault());
  addBtn.addEventListener('click', async () => {
    const sel = window.getSelection(); if (!sel.rangeCount) return;
    const range = sel.getRangeAt(0), nodes = textNodes(), text = fullText(nodes);
    const quote = range.toString().replace(/\s+$/, '').replace(/^\s+/, '');
    if (!quote) return;
    const start = offsetOf(nodes, range.startContainer, range.startOffset);
    let nth = 0, i = text.indexOf(quote);
    while (i >= 0 && i < start - 1) { nth++; i = text.indexOf(quote, i + 1); }
    const h = [...paper.querySelectorAll('h2, h3')].filter(x => x.compareDocumentPosition(range.startContainer) & Node.DOCUMENT_POSITION_FOLLOWING).pop();
    const note = { id: Math.random().toString(16).slice(2, 10), quote, nth, section: h ? norm(h.innerText.replace(/^(\d+(\.\d+)?)/, '$1 ')) : '', text: '', status: 'open' };
    pending = note.id; activeId = note.id;
    notes = await api({ note });
    sel.removeAllRanges(); addBtn.hidden = true;
    layoutNotes();
  });

  showResolved.addEventListener('change', layoutNotes);
  document.getElementById('print').addEventListener('click', () => window.print());
  window.addEventListener('resize', () => layoutNotes());

  // ---------- live reload: the paper when paper.tex changes, notes when Claude replies (unless you are typing)
  async function poll() {
    try {
      const m = (await (await fetch('/api/mtime')).json()).mtime;
      if (m !== mtime) { mtime = m; await loadPaper(); }
      if (!(document.activeElement && document.activeElement.tagName === 'TEXTAREA')) {
        const fresh = await api();
        if (JSON.stringify(fresh) !== JSON.stringify(notes)) { notes = fresh; layoutNotes(); }
      }
    } catch (e) { statusEl.textContent = 'viewer server not reachable'; }
    setTimeout(poll, 1200);
  }
  (async () => { notes = await api(); poll(); })();
})();
