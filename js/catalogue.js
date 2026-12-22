/* The catalogue page (work.html): the same works as the gallery, laid out as a printed book.
   All content comes from js/projects.js, so there is nothing to edit here. */
(() => {
const $ = id => document.getElementById(id), P = window.GALLERY_PROFILE, F = window.GALLERY_FINALE;
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const paras = d => [].concat(d || []).map(t => el('p', '', t));
const link = l => { const a = el('a', '', l.label); a.href = l.url; if (!/^mailto:/.test(l.url)) { a.target = '_blank'; a.rel = 'noopener'; } return a; };
const roman = n => [[10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']].reduce((s, [v, r]) => { while (n >= v) { s += r; n -= v; } return s; }, '');

$('name').textContent = P.name; $('role').textContent = P.role; $('open').textContent = P.open;
for (const id of ['contact', 'contact2']) $(id).append(...window.GALLERY_CONTACT.map(link));

(window.GALLERY_PROJECTS || []).forEach((p, i) => {
  const s = el('article', 'plate'); s.id = p.id;
  // pictures: the painting large, the rest as a strip that swaps with it
  const pics = [{ src: p.cover, caption: p.title }, ...(p.media || [])].filter(m => m.src);
  const fig = el('figure'), im = el('img'), cap = el('figcaption', '', ''); im.loading = i ? 'lazy' : 'eager';
  const mount = el('div', 'mount'); mount.append(im); fig.append(mount);
  const strip = el('div', 'strip');
  const show = k => { im.src = pics[k].src; im.alt = pics[k].caption || p.title; cap.textContent = k ? pics[k].caption : ''; [...strip.children].forEach((b, j) => b.setAttribute('aria-pressed', j === k)); };
  if (pics.length > 1) { pics.forEach((m, k) => { const b = el('button'), t = el('img'); b.type = 'button'; b.setAttribute('aria-label', m.caption || p.title); t.src = m.src; t.alt = ''; t.loading = 'lazy'; b.append(t); b.onclick = () => show(k); strip.append(b); }); fig.append(strip); }
  fig.append(cap); if (pics.length) show(0);

  const tx = el('div', 'text');
  tx.append(el('p', 'num', roman(i + 1)), el('h2', '', p.title), el('p', 'tagline', p.tagline));
  const meta = [p.role, p.year].filter(Boolean).join(', '); if (meta) tx.append(el('p', 'meta', meta));
  tx.append(...paras(p.description));
  if (p.tags) tx.append(el('p', 'medium', p.tags.join(', ')));
  const go = el('nav', 'go'); go.setAttribute('aria-label', p.title + ' links');
  go.append(...(p.links || []).map(link)); const w = el('a', 'wall', 'See it on the wall'); w.href = 'index.html#' + p.id; go.append(w); tx.append(go);
  s.append(fig, tx); $('plates').append(s);
});

$('aTitle').textContent = F.title; $('aBody').append(...paras(F.description)); $('aTools').textContent = (F.tags || []).join(', ');
if (location.hash) { const t = $(decodeURIComponent(location.hash.slice(1))); if (t) t.scrollIntoView(); }
})();
