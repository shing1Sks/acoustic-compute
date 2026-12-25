// A small LaTeX typesetter for the paper viewer. It reads the subset of LaTeX that paper.tex uses
// (title block, abstract, sections, paragraphs, lists, maths, figures, tables, citations, references)
// and returns HTML. Anything it does not know is shown in red, so nothing silently disappears.
(function () {
  const PH = '\u0001';                       // placeholder fence: generated HTML is parked behind it
  let parked = [];
  const park = html => PH + (parked.push(html) - 1) + PH;
  const parkB = html => '\n\n' + park(html) + '\n\n';             // block-level: always its own paragraph
  const unpark = s => { for (let i = 0; i < 6 && s.includes(PH); i++) s = s.replace(/\u0001(\d+)\u0001/g, (_, n) => parked[+n]); return s; };
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  // read a balanced {...} group starting at s[i] === '{'; returns [content, indexAfter]
  function group(s, i) {
    let depth = 0;
    for (let j = i; j < s.length; j++) {
      if (s[j] === '\\') { j++; continue; }
      if (s[j] === '{') depth++;
      else if (s[j] === '}' && --depth === 0) return [s.slice(i + 1, j), j + 1];
    }
    return [s.slice(i + 1), s.length];
  }
  // replace every \name[opt]{a1}{a2}... with fn(args, opt)
  function cmd(s, name, nargs, fn) {
    const re = new RegExp('\\\\' + name + '(?![a-zA-Z])', 'g');
    let out = '', last = 0, m;
    while ((m = re.exec(s))) {
      let j = m.index + m[0].length, opt = null, args = [];
      while (s[j] === ' ') j++;
      if (s[j] === '[') { const k = s.indexOf(']', j); opt = s.slice(j + 1, k); j = k + 1; }
      let ok = true;
      for (let a = 0; a < nargs; a++) {
        while (s[j] === ' ' || s[j] === '\n') j++;
        if (s[j] !== '{') { ok = false; break; }
        const [c, k] = group(s, j); args.push(c); j = k;
      }
      if (!ok) continue;
      out += s.slice(last, m.index) + fn(args, opt); last = j; re.lastIndex = j;
    }
    return out + s.slice(last);
  }
  function env(s, name, fn) {
    const re = new RegExp('\\\\begin\\{' + name.replace('*', '\\*') + '\\}(\\[[^\\]]*\\])?(\\{[^}]*\\})?([\\s\\S]*?)\\\\end\\{' + name.replace('*', '\\*') + '\\}', 'g');
    return s.replace(re, (_, opt, arg, body) => fn(body, opt ? opt.slice(1, -1) : null, arg ? arg.slice(1, -1) : null));
  }
  function math(src, display) {
    try { return katex.renderToString(src, { displayMode: display, throwOnError: false, strict: false }); }
    catch (e) { return '<span class="err">' + esc(src) + '</span>'; }
  }

  function render(tex) {
    parked = [];
    const labels = {}, cites = [], bib = {};
    tex = tex.replace(/(^|[^\\])%.*$/gm, '$1');                                       // comments
    const meta = k => { const m = new RegExp('\\\\' + k + '\\{').exec(tex); return m ? group(tex, m.index + m[0].length - 1)[0] : ''; };
    const title = meta('title'), subtitle = meta('subtitle'), author = meta('author'), date = meta('date');
    let body = (tex.split('\\begin{document}')[1] || tex).split('\\end{document}')[0];

    // ---- numbering pre-pass: sections, figures, tables, equations, then the labels that follow them
    let sec = 0, sub = 0, fig = 0, tab = 0, eqn = 0, cur = null, stack = [];
    const tokRe = /\\(section\*?|subsection\*?)\{|\\begin\{(figure\*?|table\*?|equation|align)\}|\\end\{(figure\*?|table\*?|equation|align)\}|\\label\{([^}]*)\}|\\cite\{([^}]*)\}/g;
    let t;
    while ((t = tokRe.exec(body))) {
      if (t[1] === 'section') { sec++; sub = 0; cur = { kind: 'Section', num: String(sec) }; }
      else if (t[1] === 'subsection') { sub++; cur = { kind: 'Section', num: sec + '.' + sub }; }
      else if (t[2]) { const k = t[2].replace('*', ''); const num = k === 'figure' ? ++fig : k === 'table' ? ++tab : ++eqn; stack.push({ kind: k, num: String(num) }); }
      else if (t[3]) stack.pop();
      else if (t[4]) labels[t[4]] = stack.length ? stack[stack.length - 1] : cur;
      else if (t[5]) t[5].split(',').map(x => x.trim()).forEach(k => { if (!cites.includes(k)) cites.push(k); });
    }
    const citeNum = k => cites.indexOf(k) + 1;

    // ---- maths first, so nothing below touches it
    let eqCount = 0;
    const eqBlock = (src, numbered, label) => parkB('<div class="eq"' + (label ? ' id="' + label + '"' : '') + '><div class="eq-body">' + math(src, true) +
      '</div><div class="eq-num">' + (numbered ? '(' + (++eqCount) + ')' : '') + '</div></div>');
    const pullLabel = src => { let l = null; src = src.replace(/\\label\{([^}]*)\}/, (_, k) => { l = k; return ''; }); return [src, l]; };
    body = env(body, 'equation', b => { const [s, l] = pullLabel(b); return eqBlock(s, true, l); });
    body = env(body, 'equation*', b => eqBlock(b, false));
    body = env(body, 'align', b => { const [s, l] = pullLabel(b); return eqBlock('\\begin{aligned}' + s + '\\end{aligned}', true, l); });
    body = env(body, 'align*', b => eqBlock('\\begin{aligned}' + b + '\\end{aligned}', false));
    body = body.replace(/\\\[([\s\S]*?)\\\]/g, (_, b) => eqBlock(b, false));
    body = body.replace(/\$\$([\s\S]*?)\$\$/g, (_, b) => eqBlock(b, false));
    body = body.replace(/\\\(([\s\S]*?)\\\)/g, (_, b) => park(math(b, false)));
    body = body.replace(/(^|[^\\])\$((?:\\\$|[^$])+?)\$/g, (_, pre, b) => pre + park(math(b, false)));

    // ---- urls and verbatim before escaping
    body = cmd(body, 'url', 1, ([u]) => park('<a href="' + u + '" target="_blank">' + esc(u) + '</a>'));
    body = cmd(body, 'href', 2, ([u, x]) => park('<a href="' + u + '" target="_blank">') + x + park('</a>'));
    body = cmd(body, 'texttt', 1, ([x]) => park('<code>' + esc(x) + '</code>'));

    body = esc(body);

    // ---- inline text
    function inline(s) {
      s = cmd(s, 'cite', 1, ([k]) => '[' + k.split(',').map(x => x.trim()).map(x => '<a href="#ref-' + x + '">' + (citeNum(x) || '?') + '</a>').join(', ') + ']');
      s = cmd(s, 'eqref', 1, ([k]) => '(<a href="#' + k + '">' + (labels[k] ? labels[k].num : '??') + '</a>)');
      s = cmd(s, 'ref', 1, ([k]) => '<a href="#' + k + '">' + (labels[k] ? labels[k].num : '??') + '</a>');
      s = cmd(s, 'label', 1, ([k]) => park('<a id="' + k + '"></a>'));
      s = cmd(s, 'url', 1, ([u]) => '<a href="' + u + '" target="_blank">' + u + '</a>');
      s = cmd(s, 'todo', 1, ([x]) => '<span class="todo">' + x + '</span>');
      s = cmd(s, 'textbf', 1, ([x]) => '<b>' + x + '</b>');
      s = cmd(s, 'emph', 1, ([x]) => '<em>' + x + '</em>');
      s = cmd(s, 'textit', 1, ([x]) => '<i>' + x + '</i>');
      s = cmd(s, 'textsc', 1, ([x]) => '<span style="font-variant:small-caps">' + x + '</span>');
      s = cmd(s, 'footnote', 1, ([x]) => ' <span style="color:#666;font-size:.9em">(' + x + ')</span>');
      s = s.replace(/---/g, '\u2014').replace(/--/g, '\u2013').replace(/``/g, '\u201c').replace(/''/g, '\u201d').replace(/`/g, '\u2018')
        .replace(/~/g, '\u00a0').replace(/\\,/g, '\u2009').replace(/\\qquad(?![a-zA-Z])/g, '\u2003\u2003').replace(/\\quad(?![a-zA-Z])/g, '\u2003').replace(/(?<!\\)\\ /g, ' ').replace(/\\%/g, '%').replace(/\\\$/g, '$').replace(/\\_/g, '_')
        .replace(/\\&amp;/g, '&amp;').replace(/\\#/g, '#').replace(/\\(ldots|dots)(?![a-zA-Z])/g, '\u2026').replace(/\\\\/g, '<br>')
        .replace(/\\(noindent|centering|medskip|smallskip|bigskip|newpage|clearpage|small|footnotesize)(?![a-zA-Z])/g, '')
        .replace(/\\([a-zA-Z]+)/g, (m) => '<span class="unknown">' + m + '</span>')
        .replace(/[{}]/g, '');
      return s;
    }

    // ---- blocks
    const blocks = s => {
      s = env(s, 'abstract', b => parkB('<div class="abstract"><div class="abstract-head">Abstract</div>' + paras(b) + '</div>'));
      const figure = (b, wide) => {
        let label = null; b = b.replace(/\\label\{([^}]*)\}/, (_, k) => { label = k; return ''; });
        let cap = ''; b = cmd(b, 'caption', 1, ([c]) => { cap = c; return ''; });
        const imgs = [];
        cmd(b, 'includegraphics', 1, ([p], opt) => {
          const w = opt && /width=([\d.]+)\\(textwidth|linewidth|columnwidth)/.exec(opt);
          imgs.push('<img src="/' + p + '" style="width:' + (w ? (parseFloat(w[1]) * 100).toFixed(1) + '%' : '100%') + '">'); return '';
        });
        cmd(b, 'figph', 1, ([x]) => { imgs.push('<div class="figph">Figure to come: ' + inline(x) + '</div>'); return ''; });
        const n = label && labels[label] ? labels[label].num : '';
        return parkB('<figure' + (wide ? ' class="wide"' : '') + (label ? ' id="' + label + '"' : '') + '><div class="imgs' + (imgs.length > 1 ? ' multi' : '') + '">' + imgs.join('') + '</div>' +
          (cap ? '<figcaption><b>Figure ' + n + '.</b> ' + inline(cap) + '</figcaption>' : '') + '</figure>');
      };
      s = env(s, 'figure*', b => figure(b, true)); s = env(s, 'figure', b => figure(b, false));
      const tabular = (b) => {
        const rows = b.replace(/\\(hline|toprule|midrule|bottomrule)/g, '').split(/\\\\/).map(r => r.trim()).filter(Boolean)
          .map(r => r.split(/(?<!\\)&amp;/).map(c => inline(c.trim())));
        if (!rows.length) return '';
        return '<table><thead><tr>' + rows[0].map(c => '<th>' + c + '</th>').join('') + '</tr></thead><tbody>' +
          rows.slice(1).map(r => '<tr>' + r.map(c => '<td>' + c + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
      };
      const tableEnv = (b, wide) => {
        let label = null; b = b.replace(/\\label\{([^}]*)\}/, (_, k) => { label = k; return ''; });
        let cap = ''; b = cmd(b, 'caption', 1, ([c]) => { cap = c; return ''; });
        let html = ''; env(b, 'tabular', tb => { html = tabular(tb); return ''; });
        const n = label && labels[label] ? labels[label].num : '';
        return parkB('<div class="tablewrap' + (wide ? ' wide' : '') + '"' + (label ? ' id="' + label + '"' : '') + '>' + (cap ? '<div class="tablecap"><b>Table ' + n + '.</b> ' + inline(cap) + '</div>' : '') + html + '</div>');
      };
      s = env(s, 'table*', b => tableEnv(b, true)); s = env(s, 'table', b => tableEnv(b, false));
      s = env(s, 'tabular', b => parkB(tabular(b)));
      for (let k = 0; k < 4; k++) {                                                      // innermost lists first
        s = s.replace(/\\begin\{(itemize|enumerate)\}((?:(?!\\begin\{(?:itemize|enumerate)\})[\s\S])*?)\\end\{\1\}/g, (_, kind, b) => {
          const items = b.split(/\\item(?![a-zA-Z])/).slice(1).map(x => '<li>' + inline(x.trim()) + '</li>').join('');
          return parkB(kind === 'itemize' ? '<ul>' + items + '</ul>' : '<ol>' + items + '</ol>');
        });
      }
      s = env(s, 'thebibliography', b => {
        b.split(/\\bibitem/).slice(1).forEach(it => { const m = /^\{([^}]*)\}([\s\S]*)$/.exec(it.trim()); if (m) bib[m[1]] = inline(m[2].trim()); });
        const used = cites.filter(k => bib[k]).map((k, i) => '<li id="ref-' + k + '"><span>[' + (i + 1) + ']</span><span>' + bib[k] + '</span></li>');
        const missing = cites.filter(k => !bib[k]).map(k => '<li><span class="todo">?</span><span class="todo">missing reference: ' + k + '</span></li>');
        const unused = Object.keys(bib).filter(k => !cites.includes(k)).map(k => '<li class="unused"><span>–</span><span>' + bib[k] + ' <span class="todo">not cited yet</span></span></li>');
        return parkB('<h2>References</h2><ol class="refs">' + used.join('') + missing.join('') + unused.join('') + '</ol>');
      });
      return s;
    };
    function paras(s) {
      return s.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean).map(p => {
        if (/^\u0001\d+\u0001$/.test(p)) return p;                                         // a parked block on its own
        return '<p>' + inline(p) + '</p>';
      }).join('\n');
    }

    body = blocks(body);
    let sn = 0, ssn = 0;
    body = body.replace(/\\maketitle/, () => park('<div class="title-block"><h1>' + inline(esc(title)) + '</h1>' +
      (subtitle ? '<div class="subtitle">' + inline(esc(subtitle)) + '</div>' : '') +
      (author ? '<div class="author">' + inline(esc(author)) + '</div>' : '') + (date ? '<div class="date">' + inline(esc(date)) + '</div>' : '') + '</div>'));
    body = body.replace(/\\(section|subsection)(\*?)\{([^}]*)\}\s*(\\label\{([^}]*)\})?/g, (_, kind, star, text, _l, label) => {
      let num = '';
      if (!star) { if (kind === 'section') { sn++; ssn = 0; num = String(sn); } else { ssn++; num = sn + '.' + ssn; } }
      const tag = kind === 'section' ? 'h2' : 'h3';
      return '\n\n' + park('<' + tag + (label ? ' id="' + label + '"' : '') + '>' + (num ? '<span class="num">' + num + '</span>' : '') + inline(text) + '</' + tag + '>') + '\n\n';
    });
    body = paras(body);
    return unpark(body);
  }
  window.renderLatex = render;
})();
