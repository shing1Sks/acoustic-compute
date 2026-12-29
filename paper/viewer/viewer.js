// Paper viewer: renders paper.tex, re-renders when it changes. Notes: select text -> a small box floats up; the passage
// stays highlighted, and clicking it opens its note (with Claude's reply under it). No side column.
(function () {
  const paper = document.getElementById('paper');
  const pop = document.getElementById('pop');
  const countEl = document.getElementById('note-count');
  const statusEl = document.getElementById('status');
  const showResolved = document.getElementById('show-resolved');
  let notes = [], mtime = 0, openId = null;
  const WRITE = false;                                       // the side-by-side dictation page, retired 2026-12-29
  const NOTES = false;                                       // notes off: questions now go through chat            // the side-by-side page: the paper, and a copy with boxes for the text
  let mirror = null, draft = { boxes: {} };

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
      if (WRITE) await buildMirror();
      statusEl.textContent = 'rendered ' + new Date().toLocaleTimeString();
    } catch (e) {
      paper.innerHTML = '<pre class="err">' + e.stack + '</pre>';
      statusEl.textContent = 'render error';
    }
    await Promise.all([...paper.querySelectorAll('img')].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })));
    window.scrollTo(0, y);
    layoutNotes();
  }

  // ---------- the write page: a copy of every page beside the paper, each block of body text replaced by an empty
  // bounded box of the same size and place, to dictate into. Boxes are keyed by section + their order in it.
  const TEXT = '.abstract > p, .cols > p, .cols > ul:not(.refs), .cols > ol:not(.refs)';
  async function buildMirror() {
    if (!mirror) {
      mirror = document.createElement('div'); mirror.id = 'mirror'; mirror.className = 'paper mirror';
      paper.parentElement.appendChild(mirror); paper.parentElement.classList.add('write');
      draft = await (await fetch('/api/draft', { cache: 'no-store' })).json(); draft.boxes = draft.boxes || {};
    }
    mirror.innerHTML = '';
    const counts = {}; let section = 'Title';
    const order = [...paper.querySelectorAll('h1, h2, h3, .abstract-head, ' + TEXT)];
    const keyOf = new Map();
    order.forEach(el => {
      if (el.matches('h1, h2, h3, .abstract-head')) { section = norm(el.innerText.replace(/^(\d+(\.\d+)?)/, '$1 ')); return; }
      counts[section] = (counts[section] || 0) + 1; keyOf.set(el, { key: section + ' #' + counts[section], section });
    });
    const z = parseFloat(paper.style.zoom) || 1;
    [...paper.querySelectorAll('.page')].forEach(page => {
      const copy = page.cloneNode(true); mirror.appendChild(copy);
      copy.querySelectorAll(TEXT).forEach(el => { el.style.visibility = 'hidden'; });   // same layout, text hidden
      const pr = page.getBoundingClientRect();
      [...page.querySelectorAll(TEXT)].forEach(el => {
        const k = keyOf.get(el); if (!k) return;
        [...el.getClientRects()].forEach((r, part) => {                  // one box per column the text occupies
          const key = k.key + (part ? '.' + (part + 1) : ''), box = document.createElement('div');
          box.className = 'dict'; box.contentEditable = 'true'; box.dataset.ph = k.section;
          Object.assign(box.style, { left: (r.left - pr.left) / z + 'px', top: (r.top - pr.top) / z + 'px', width: r.width / z + 'px', height: r.height / z + 'px' });
          box.innerText = (draft.boxes[key] && draft.boxes[key].text) || '';
          box.addEventListener('paste', e => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); });
          box.addEventListener('input', () => { draft.boxes[key] = { section: k.section, text: box.innerText.replace(/\n$/, '') }; saveDraft(); });
          copy.appendChild(box);
        });
      });
    });
  }
  let draftTimer = null;
  function saveDraft() {
    clearTimeout(draftTimer); statusEl.textContent = 'typing…';
    draftTimer = setTimeout(async () => {
      const r = await (await fetch('/api/draft', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft) })).json();
      statusEl.textContent = 'saved ' + r.saved.slice(11);
    }, 700);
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
  let located = [];                                     // [{note, range}] for the notes whose text is on the page

  function layoutNotes() {
    if (!NOTES) { if (window.CSS && CSS.highlights) CSS.highlights.clear(); countEl.textContent = ''; return; }
    const nodes = textNodes(), text = fullText(nodes);
    located = []; const lost = [];
    visible().forEach(n => { const r = findQuote(nodes, text, n.quote, n.nth || 0); if (r) located.push({ note: n, range: r }); else lost.push(n); });
    if (window.CSS && CSS.highlights) {
      CSS.highlights.set('notes', new Highlight(...located.filter(x => x.note.id !== openId && !x.note.reply).map(x => x.range)));
      CSS.highlights.set('note-replied', new Highlight(...located.filter(x => x.note.id !== openId && x.note.reply).map(x => x.range)));
      CSS.highlights.set('note-active', new Highlight(...located.filter(x => x.note.id === openId).map(x => x.range)));
    }
    const open = notes.filter(n => n.status !== 'resolved').length;
    countEl.innerHTML = (open ? open + ' note' + (open > 1 ? 's' : '') : '') + (lost.length ? ' · <a href="#" id="lost">' + lost.length + ' detached</a>' : '');
    const l = document.getElementById('lost'); if (l) l.onclick = e => { e.preventDefault(); showLost(lost, l); };
  }

  // the floating box, placed under a rectangle on screen (fixed position: it goes away on scroll)
  function placePop(rect) {
    pop.hidden = false; pop.style.left = '0px'; pop.style.top = '0px';
    const w = pop.offsetWidth, h = pop.offsetHeight;
    let x = Math.min(Math.max(8, rect.left), innerWidth - w - 8), y = rect.bottom + 8;
    if (y + h > innerHeight - 8) y = Math.max(56, rect.top - h - 8);
    pop.style.left = x + 'px'; pop.style.top = y + 'px';
  }
  function closePop() { pop.hidden = true; pop.innerHTML = ''; if (openId) { openId = null; layoutNotes(); } }
  const esc = t => (t || '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

  function newNoteBox(range) {
    const nodes = textNodes(), text = fullText(nodes);
    const quote = range.toString().replace(/\s+$/, '').replace(/^\s+/, ''); if (!quote) return;
    const start = offsetOf(nodes, range.startContainer, range.startOffset);
    let nth = 0, i = text.indexOf(quote);
    while (i >= 0 && i < start - 1) { nth++; i = text.indexOf(quote, i + 1); }
    const h = [...paper.querySelectorAll('h2, h3')].filter(x => x.compareDocumentPosition(range.startContainer) & Node.DOCUMENT_POSITION_FOLLOWING).pop();
    const rect = range.getBoundingClientRect();
    pop.innerHTML = '<textarea placeholder="Note…" rows="3"></textarea><div class="pop-row"><span>Enter to save · Shift+Enter new line · Esc to cancel</span><button class="save">Save</button></div>';
    pop.className = 'pop new'; placePop(rect);
    const ta = pop.querySelector('textarea'); setTimeout(() => ta.focus(), 0);
    const save = async () => {
      const t = ta.value.trim(); if (!t) return closePop();
      const note = { id: Math.random().toString(16).slice(2, 10), quote, nth, section: h ? norm(h.innerText.replace(/^(\d+(\.\d+)?)/, '$1 ')) : '', text: t, status: 'open' };
      notes = await api({ note }); window.getSelection().removeAllRanges(); closePop(); layoutNotes();
    };
    ta.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); save(); } if (e.key === 'Escape') closePop(); });
    pop.querySelector('.save').onclick = save;
  }

  function viewNote(n, range) {
    openId = n.id; layoutNotes();
    pop.className = 'pop view' + (n.status === 'resolved' ? ' resolved' : '');
    pop.innerHTML = '<button class="x" title="Close">×</button><textarea rows="2"></textarea>' +
      (n.reply ? '<div class="reply"><b>Claude:</b> ' + esc(n.reply) + '</div>' : '<div class="waiting">no reply yet</div>') +
      '<div class="pop-row"><span>' + esc(n.updated || '') + '</span><span><button class="res">' + (n.status === 'resolved' ? 'Reopen' : 'Resolve') +
      '</button><button class="del">Delete</button></span></div>';
    placePop(range.getBoundingClientRect());
    const ta = pop.querySelector('textarea'); ta.value = n.text || '';
    const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(220, ta.scrollHeight + 2) + 'px'; }; grow(); ta.addEventListener('input', grow);
    placePop(range.getBoundingClientRect());
    let timer = null;
    ta.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(async () => { notes = await api({ note: { ...n, text: ta.value } }); }, 500); });
    ta.addEventListener('keydown', e => { if (e.key === 'Escape') closePop(); });
    pop.querySelector('.x').onclick = closePop;
    pop.querySelector('.res').onclick = async () => { notes = await api({ note: { ...n, text: ta.value, status: n.status === 'resolved' ? 'open' : 'resolved' } }); closePop(); layoutNotes(); };
    const del = pop.querySelector('.del');
    del.onclick = async () => {                                                     // two clicks instead of a browser dialog
      if (!del.dataset.armed) { del.dataset.armed = 1; del.textContent = 'Really delete?'; setTimeout(() => { delete del.dataset.armed; del.textContent = 'Delete'; }, 2500); return; }
      notes = await api({ op: 'delete', id: n.id }); closePop(); layoutNotes();
    };
  }

  function showLost(lost, anchor) {                                                 // notes whose quoted text was rewritten
    pop.className = 'pop view';
    pop.innerHTML = '<button class="x">×</button><div class="lost-head">These notes\' text was rewritten:</div>' +
      lost.map(n => '<div class="lost"><i>“' + esc(n.quote.slice(0, 90)) + (n.quote.length > 90 ? '…' : '') + '”</i><div>' + esc(n.text) + '</div>' +
        (n.reply ? '<div class="reply"><b>Claude:</b> ' + esc(n.reply) + '</div>' : '') + '<button data-id="' + n.id + '" class="res">Resolve</button></div>').join('');
    placePop(anchor.getBoundingClientRect());
    pop.querySelector('.x').onclick = closePop;
    pop.querySelectorAll('.lost .res').forEach(b => b.onclick = async () => { const n = notes.find(x => x.id === b.dataset.id); notes = await api({ note: { ...n, status: 'resolved' } }); closePop(); layoutNotes(); });
  }

  // selecting text opens the box; clicking a highlighted passage opens its note
  paper.addEventListener('mouseup', e => {
    if (!NOTES) return;
    setTimeout(() => {
      const sel = window.getSelection();
      if (sel.rangeCount && !sel.isCollapsed && paper.contains(sel.anchorNode)) { openId = null; return newNoteBox(sel.getRangeAt(0).cloneRange()); }
      const c = document.caretRangeFromPoint && document.caretRangeFromPoint(e.clientX, e.clientY);
      const hit = c && located.filter(x => x.range.isPointInRange(c.startContainer, c.startOffset)).sort((p, q) => p.note.quote.length - q.note.quote.length)[0];   // overlaps: the smaller passage
      if (hit) viewNote(hit.note, hit.range); else if (!pop.contains(e.target)) closePop();
    }, 0);
  });
  document.addEventListener('mousedown', e => { if (!pop.hidden && !pop.contains(e.target) && !paper.contains(e.target)) closePop(); });
  window.addEventListener('scroll', () => { if (!pop.hidden && !pop.contains(document.activeElement)) closePop(); }, { passive: true });

  // fit the page to the window (the paper is a fixed A4 sheet)
  function fit() {
    const z = WRITE ? Math.min(1, (innerWidth / 2 - 22) / 794) : Math.min(1, (innerWidth - 24) / 794);
    paper.style.zoom = z; if (mirror) mirror.style.zoom = z;
  }
  fit();

  showResolved.addEventListener('change', layoutNotes);
  document.getElementById('print').addEventListener('click', () => window.print());
  window.addEventListener('resize', () => { fit(); layoutNotes(); });

  // ---------- inside the side-by-side /write page: no top bar, and jump to a section on request
  if (new URLSearchParams(location.search).has('embed')) document.body.classList.add('embed');
  window.addEventListener('message', e => {
    const want = e.data && e.data.goto; if (!want) return;
    const key = norm(want).toLowerCase();
    const el = [...paper.querySelectorAll('h1, h2, h3, .abstract-head, .subtitle')].find(h => norm(h.innerText).toLowerCase().replace(/^[\d.]+\s*/, '') === key)
      || [...paper.querySelectorAll('h1, h2, h3')].find(h => norm(h.innerText).toLowerCase().includes(key));
    if (el) window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top - 24, behavior: 'smooth' });
  });

  // ---------- live reload: the paper when paper.tex changes, notes when Claude replies (unless you are typing)
  async function poll() {
    try {
      const m = (await (await fetch('/api/mtime')).json()).mtime;
      if (m !== mtime && !(WRITE && document.activeElement && document.activeElement.classList.contains('dict'))) { mtime = m; await loadPaper(); fit(); }
      if (!(document.activeElement && document.activeElement.tagName === 'TEXTAREA')) {
        const fresh = await api();
        if (JSON.stringify(fresh) !== JSON.stringify(notes)) { notes = fresh; layoutNotes(); }
      }
    } catch (e) { statusEl.textContent = 'viewer server not reachable'; }
    setTimeout(poll, 1200);
  }
  (async () => { notes = await api(); poll(); })();
})();
