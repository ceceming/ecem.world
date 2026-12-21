/*
 * ecem.world — renders the portfolio from three files:
 *
 *   content/site.json      name, bio, About, the call to action  (edited in /studio/)
 *   content/posts.json     every project and tool                (edited in /studio/)
 *   content/substack.json  the Substack posts                    (written hourly by
 *                                                                 .github/workflows/substack.yml)
 *
 * The site is one page with a few views, chosen by the address:
 *   #/            Work: the projects, as a short stack of cards
 *   #/slug        one project (or tool), its whole case study
 *   #/tools       the tools        (from the menu only)
 *   #/writing     the writing      (from the menu only)
 *   #/w/slug      one piece of writing, when shown here in full
 *   #/archive     older work       (from the menu only)
 *   #/about       About
 *
 * The order of posts.json IS the order of the site. Only "published" posts
 * show, except in the studio's preview, which shows drafts too, badged.
 * Plain script, no build step, no framework.
 */
(function () {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const slot = (name) => $(`[data-slot="${name}"]`);
  const PREVIEW = new URLSearchParams(location.search).has('preview');
  const PHONE = matchMedia('(max-width: 860px)').matches;
  const TOUCH = matchMedia('(hover: none) and (pointer: coarse)');
  const HOME_TITLE = 'Ecem Öztürk — designer and art director, Toronto';

  let site = {};
  let posts = [];        // projects and tools: published (or all, in preview), in order
  let writing = [];      // Substack posts, newest first
  let mediaBase = '';    // preview only: where not-yet-published media lives

  /* ── Helpers ──────────────────────────────────────────────────────── */

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const has = (v) => String(v ?? '').trim() !== '';
  const src = (path) => (/^(https?:|blob:|data:|\/)/.test(path) ? path : (mediaBase || '/') + path);

  const fmtDate = (iso) => {
    const d = new Date(iso);
    const two = (n) => String(n).padStart(2, '0');
    return `${two(d.getDate())}.${two(d.getMonth() + 1)}.${two(d.getFullYear() % 100)}`;
  };
  const slugFromUrl = (url) => (url.match(/\/p\/([^/?#]+)/) || [, url])[1];

  // Text with blank lines between paragraphs. "# " starts a big question,
  // "## " a small heading; bare links become links.
  const prose = (text) => String(text || '').trim().split(/\n\s*\n/).filter(Boolean)
    .map((p) => {
      if (/^# /.test(p)) return `<h3 class="q">${esc(p.slice(2).trim())}</h3>`;
      if (/^## /.test(p)) return `<h4>${esc(p.slice(3).trim())}</h4>`;
      return `<p>${esc(p).replace(/\n/g, '<br>')
        .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>')}</p>`;
    }).join('');
  // Every Enter starts a new paragraph (the bio, About, case-study fields);
  // a line starting "## " is a small heading.
  const paras = (text) => String(text || '').split(/\n+/).map((l) => l.trim()).filter(Boolean)
    .map((l) => (/^## /.test(l) ? `<h4>${esc(l.slice(3).trim())}</h4>` : `<p>${esc(l)}</p>`)).join('');
  const px = (n, lo, hi) => (Number(n) >= lo && Number(n) <= hi ? `${Number(n)}px` : '');

  const igUrl = (h) => (/^https?:/.test(h) ? h : `https://www.instagram.com/${String(h).replace(/^@/, '').trim()}/`);
  const igName = (h) => `@${String(h).replace(/^https?:\/\/(www\.)?instagram\.com\//, '').replace(/^@|\/$/g, '')}`;

  // "Label: Name" per line → a list of credits.
  const credits = (text) => {
    const rows = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
    if (!rows.length) return '';
    return `<dl class="credits">${rows.map((r) => {
      const i = r.indexOf(':');
      return i > 0 && i <= 32 ? `<dt>${esc(r.slice(0, i))}</dt><dd>${esc(r.slice(i + 1).trim())}</dd>` : `<dd class="wide">${esc(r)}</dd>`;
    }).join('')}</dl>`;
  };

  function embedUrl(url) {
    let m = url.match(/vimeo\.com\/(?:video\/)?(\d+)/);
    if (m) return `https://player.vimeo.com/video/${m[1]}?background=1&autoplay=1&loop=1&muted=1`;
    m = url.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/))([\w-]{11})/);
    if (m) return `https://www.youtube-nocookie.com/embed/${m[1]}?autoplay=1&mute=1&loop=1&playlist=${m[1]}&controls=0&playsinline=1`;
    return url;
  }

  const badge = (p) => (PREVIEW && p.status !== 'published' ? `<span class="badge">${esc(p.status)}</span>` : '');

  /* ── Media ────────────────────────────────────────────────────────── */

  // Phones get the lighter copy of a video (name-phone.mp4, made when it is
  // published), falling back to the original if there is none.
  function videoTag(m, eager, extra = '') {
    const full = src(m.src);
    const light = PHONE && /\.(mp4|m4v|mov)$/i.test(m.src) && !/^https?:/.test(m.src)
      ? full.replace(/\.(mp4|m4v|mov)$/i, '-phone.mp4') : full;
    return `<video ${eager ? 'src' : 'data-src'}="${esc(light)}" ${m.poster ? `poster="${esc(src(m.poster))}"` : ''}
      ${light !== full ? `onerror="if(this.getAttribute('src')&&!this.dataset.full){this.dataset.full=1;this.src='${esc(full)}'}"` : ''}
      autoplay muted loop playsinline disablepictureinpicture disableremoteplayback controlslist="nodownload noremoteplayback"
      preload="${eager ? 'metadata' : 'none'}" aria-label="${esc(m.alt)}" ${extra}></video>`;
  }

  // One piece of media at its own shape: nothing is cropped.
  function frame(m, eager) {
    const r = (m.w && m.h) ? m.w / m.h : (m.type === 'embed' ? 16 / 9 : 1);
    let inner;
    if (m.type === 'video') inner = videoTag(m, eager);
    else if (m.type === 'html') {
      inner = `<iframe src="${esc(src(m.src))}" loading="lazy" sandbox="allow-scripts allow-pointer-lock allow-popups"
        allow="fullscreen; autoplay" title="${esc(m.alt || 'Interactive piece')}"></iframe>`;
    } else if (m.type === 'embed') {
      inner = `<iframe src="${esc(embedUrl(m.src))}" loading="lazy" allow="autoplay; fullscreen; picture-in-picture" title="${esc(m.alt || 'Video')}"></iframe>`;
    } else {
      inner = `<img src="${esc(src(m.src))}" alt="${esc(m.alt)}" ${eager ? '' : 'loading="lazy"'} decoding="async"
        width="${m.w || ''}" height="${m.h || ''}" onload="this.classList.add('loaded')">`;
    }
    return `<div class="frame" style="--r:${r.toFixed(4)}">${inner}</div>`;
  }

  // The picture that stands for a project: the one marked as cover, else the first.
  const coverOf = (p) => (p.media || []).find((m) => m.cover) || (p.media || [])[0];

  // Videos get their file when they come near the screen, and play only
  // while on it (phones and Safari decode only a few at once).
  const nearVideo = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      if (!e.isIntersecting) return;
      const v = e.target; nearVideo.unobserve(v);
      v.preload = 'metadata'; v.muted = true; v.src = v.dataset.src; v.removeAttribute('data-src');
      if (v.dataset.vis !== '0') { const go = v.play(); if (go && go.catch) go.catch(() => {}); }
    });
  }, { rootMargin: '60% 100%' }) : null;
  const onScreen = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      const v = e.target;
      v.dataset.vis = e.isIntersecting ? '1' : '0';
      if (e.isIntersecting) { v.muted = true; if (v.getAttribute('src') || v.currentSrc) { const go = v.play(); if (go && go.catch) go.catch(() => {}); } }
      else if (!v.paused) v.pause();
    });
  }, { rootMargin: '10% 0px' }) : null;
  function watchVideos(root) {
    root.querySelectorAll('video[data-src]').forEach((v) => {
      if (nearVideo) nearVideo.observe(v);
      else { v.src = v.dataset.src; v.removeAttribute('data-src'); }
    });
    if (onScreen) root.querySelectorAll('video[autoplay][loop]:not([data-watched])').forEach((v) => {
      v.dataset.watched = '1';
      v.muted = true;
      v.addEventListener('play', () => { if (v.dataset.vis === '0') v.pause(); });
      onScreen.observe(v);
    });
  }

  // The work isn't offered for download: no right-click "Save as", no
  // dragging images out, no long-press save (with the CSS in site.css).
  document.addEventListener('contextmenu', (e) => { if (e.target.closest && e.target.closest('img, video, .frame, #lightbox, .portrait')) e.preventDefault(); });
  document.addEventListener('dragstart', (e) => { if (e.target.closest && e.target.closest('img, video')) e.preventDefault(); });

  // Substack covers come full size; ask Substack's image service for a copy
  // sized for the list.
  function coverSrc(url) {
    if (!url) return url;
    const gif = /\.gif($|\?)/i.test(decodeURIComponent(url));
    const W = gif ? 'f_webp' : 'w_900,c_limit,f_auto,q_auto:good';
    const fetched = url.match(/^https:\/\/substackcdn\.com\/image\/fetch\/[^/]+\/(https?%3A.+)$/i);
    if (fetched) url = decodeURIComponent(fetched[1]);
    if (/^https:\/\/substack-post-media\.s3\.amazonaws\.com\//.test(url)) return `https://substackcdn.com/image/fetch/${W}/${encodeURIComponent(url)}`;
    return url;
  }

  /* ── Content ──────────────────────────────────────────────────────── */

  function resolve(data) {
    site = data.site || {};
    const sub = site.substack || {};
    const hidden = new Set(sub.hidden || []);
    const reposted = new Set(sub.reposted || []);
    posts = (data.posts || [])
      .filter((p) => (p.type === 'project' || p.type === 'tool') && (PREVIEW ? p.status !== 'archived' : p.status === 'published'))
      .map((p) => ({ ...p, media: p.media || [], tags: p.tags || [] }));
    writing = sub.show === false ? [] : ((data.substack && data.substack.items) || [])
      .filter((s) => !hidden.has(s.id))
      .map((s) => ({ title: s.title, summary: s.subtitle, date: s.date, url: s.url, image: s.image, html: s.html,
        slug: slugFromUrl(s.url), here: sub.mode === 'repost' || reposted.has(s.id) }))
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  }

  // Which list a piece belongs to: the Work page, the archive, or the tools.
  const listOf = (p) => (p.type === 'tool' ? 'tools' : p.section === 'archive' ? 'archive' : 'work');
  const inList = (name) => posts.filter((p) => listOf(p) === name);
  // Tools have no page of their own: they fold open at the foot of Work.
  const LISTS = { work: ['Work', '/'], tools: ['Work', '/'], archive: ['Archive', '/archive'] };

  /* ── The panel ────────────────────────────────────────────────────── */

  function renderPanel() {
    if (site.name) slot('name').textContent = site.name;
    slot('bio').innerHTML = paras(site.bio);
    const cur = slot('currently');
    cur.hidden = !site.currently;
    cur.textContent = site.currently || '';
    if (site.email) slot('email').href = `mailto:${site.email}`;
    if (site.instagram) slot('instagram').href = igUrl(site.instagram);
    // Menu items with nothing behind them stay out of the way.
    document.querySelectorAll('[data-nav="archive"]').forEach((a) => { a.hidden = !inList('archive').length; });
    document.querySelectorAll('[data-nav="writing"]').forEach((a) => { a.hidden = !writing.length; });
  }

  function setNav(key) {
    document.querySelectorAll('[data-nav]').forEach((a) => {
      if (a.dataset.nav === key) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
  }

  /* ── Cards ────────────────────────────────────────────────────────────
     A project on the Work page: its cover on the left, and beside it the
     title, client, role and year, like a folder with a tab. */

  const clientOf = (p) => (p.showClient ? String(p.client || '').trim() : '');

  function facts(p, withTags) {
    const rows = [['Client', clientOf(p)], ['Role', p.role], ['Year', p.year]];
    if (withTags) rows.push([p.type === 'tool' ? 'What it does' : 'Disciplines', p.tags.join(', ')]);
    return rows.filter(([, v]) => has(v));
  }

  function coverHtml(m, eager) {
    if (!m) return '<span class="cover-blank"></span>';
    if (m.type === 'video') return videoTag(m, eager, 'aria-hidden="true"');
    if (m.type === 'image' || m.type === 'gif') return `<img src="${esc(src(m.src))}" alt="${esc(m.alt)}" ${eager ? '' : 'loading="lazy"'} decoding="async">`;
    if (m.poster) return `<img src="${esc(src(m.poster))}" alt="" loading="lazy">`;
    return '<span class="cover-blank"></span>';
  }

  function cardHtml(p, i) {
    const m = coverOf(p);
    const r = m && m.w && m.h ? m.w / m.h : 4 / 3;
    const f = facts(p, false);
    return `<li><a class="card" href="#/${esc(p.slug)}" style="--r:${r.toFixed(4)}">
      <span class="card-tab">${String(i + 1).padStart(2, '0')}</span>
      <span class="card-cover">${coverHtml(m, i < 2)}</span>
      <span class="card-info">
        <span class="card-title">${esc(p.title)}${badge(p)}</span>
        ${f.length ? `<dl class="card-facts">${f.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}
        <span class="card-go">${p.type === 'tool' ? 'See the tool' : 'See the project'} <span aria-hidden="true">→</span></span>
      </span>
    </a></li>`;
  }

  // The call to action: one clear next step, the same everywhere (set in
  // the studio's Site tab).
  function ctaHtml(p) {
    const c = site.cta || {};
    const title = has(c.title) ? c.title : 'Have a project in mind?';
    const text = has(c.text) ? c.text : '';
    const button = has(c.button) ? c.button : 'Start a project';
    const subject = encodeURIComponent(p ? `Project enquiry (seen: ${p.title})` : 'Project enquiry');
    const email = site.email || 'hello@ecem.world';
    return `<aside class="cta" aria-label="Work with me">
      <h2 class="cta-title">${esc(title)}</h2>
      ${text ? `<div class="cta-text">${paras(text)}</div>` : ''}
      <p class="cta-actions">
        <a class="btn" href="mailto:${esc(email)}?subject=${subject}">${esc(button)} <span aria-hidden="true">→</span></a>
        <a class="btn ghost" href="#/offer">What I offer</a>
      </p>
      <p class="cta-mail">or write to <a href="mailto:${esc(email)}">${esc(email)}</a></p>
    </aside>`;
  }

  // The tools, folded away under the Work page: a bar that opens on a tap.
  let toolsOpen = false;
  function toolsFold() {
    const list = inList('tools');
    if (!list.length) return '';
    return `<details class="fold" id="tools"${toolsOpen ? ' open' : ''}>
      <summary><span>Tools <sup>${list.length}</sup></span><span class="fold-note">Small tools I design and build for my own work</span><span class="fold-pm" aria-hidden="true"></span></summary>
      <ol class="apps">${list.map(appHtml).join('')}</ol>
    </details>`;
  }

  // A tool as an app icon: its cover in a rounded square, its name under
  // it. What it is about shows only once it is opened.
  function appHtml(p) {
    const m = p.icon ? { type: 'image', src: p.icon, alt: '' } : coverOf(p);
    return `<li><a class="app" href="#/${esc(p.slug)}" aria-label="${esc(p.title)}">
      <span class="app-icon">${coverHtml(m, false)}</span>
      <span class="app-name">${esc(p.title)}${badge(p)}</span>
    </a></li>`;
  }
  document.addEventListener('toggle', (e) => { if (e.target.id === 'tools') toolsOpen = e.target.open; }, true);

  function listView(name) {
    const [label] = LISTS[name];
    const list = inList(name);
    const intro = name === 'tools' ? '<p class="list-intro">Small tools I design and build for my own work.</p>'
      : name === 'archive' ? '<p class="list-intro">Earlier work: interior design, 3D and experiments.</p>' : '';
    return `<section class="list-view">
      ${name === 'work' ? '' : `<header class="view-head"><h1>${esc(label)}</h1>${intro}</header>`}
      <ol class="cards">${list.map(cardHtml).join('')}</ol>
      ${name === 'work' ? ctaHtml(null) : ''}
      ${name === 'work' ? toolsFold() : ''}
    </section>`;
  }

  /* ── A project's page ─────────────────────────────────────────────────
     In the order a studio reads a case study: what it is (title, the idea
     in one line, client, role, year), the cover, the story (overview, brief,
     idea, process, execution, result), the rest of the pictures, the copy
     written for it, credits, then the next step: get in touch, or the next
     project. */

  const STORY = [['body', 'Overview'], ['problem', 'Brief'], ['idea', 'Idea'], ['process', 'Process'], ['execution', 'Execution'], ['result', 'Result']];

  /* One part of the story, laid out as a row: a headline on the left, the
     text on the right. A first line starting "# " is the headline (without
     one, the part's name stands in); each "## " line starts a smaller row
     of its own. The first sentence of each row is the lead, in full white. */
  const leadIn = (t) => {
    const m = /^(.+?[.!?])(\s+.*)?$/.exec(t);
    return m && m[2] ? `<span class="lead">${esc(m[1])}</span>${esc(m[2])}` : `<span class="lead">${esc(t)}</span>`;
  };
  function storyRows(text, label) {
    const lines = String(text || '').split(/\n+/).map((l) => l.trim()).filter(Boolean);
    let head = '';
    if (lines[0] && /^# /.test(lines[0])) head = lines.shift().slice(2).trim();
    const rows = [{ title: head || label, big: !head, sub: false, paras: [] }];
    for (const l of lines) {
      if (/^##? /.test(l)) rows.push({ title: l.replace(/^##? /, '').trim(), sub: true, paras: [] });
      else rows[rows.length - 1].paras.push(l);
    }
    return rows.filter((r, i) => i === 0 || r.title || r.paras.length).map((r, i) => `<div class="pp-row${r.sub ? ' sub' : ''}">
        ${r.sub ? `<h4 class="pp-hl">${esc(r.title)}</h4>` : i === 0 && !head ? `<h2 class="pp-label">${esc(label)}</h2>` : `<h3 class="pp-hl">${esc(r.title)}</h3>`}
        <div class="pp-text">${r.paras.map((t, i) => `<p>${i === 0 ? leadIn(t) : esc(t)}</p>`).join('')}</div>
      </div>`).join('');
  }

  function tryLinks(p) {
    const links = [
      p.live ? `<a class="btn" href="${esc(/^(https?:|\/)/.test(p.live) ? p.live : '/' + p.live)}" target="_blank" rel="noopener">Try it ↗</a>` : '',
      p.repo ? `<a class="btn ghost" href="${esc(p.repo)}" target="_blank" rel="noopener">Source ↗</a>` : '',
    ].filter(Boolean);
    return links.length ? `<p class="pp-try">${links.join('')}</p>` : '';
  }

  function projectView(p) {
    const list = inList(listOf(p));
    const next = list.length > 1 ? list[(list.indexOf(p) + 1) % list.length] : null;
    const [backLabel, backHref] = LISTS[listOf(p)];
    const cover = coverOf(p);
    const rest = p.media.filter((m) => m !== cover);
    const f = facts(p, true);
    // The one-line idea, unless the overview already opens with it.
    const idea = has(p.summary) && !String(p.body || '').trim().startsWith(`# ${p.summary.trim()}`) ? p.summary.trim() : '';
    const story = STORY.filter(([k]) => has(p[k])).map(([k, label]) => `<section class="pp-sec" id="${k}" data-toc="${label}">
        ${/^# /.test(String(p[k]).trim()) ? `<h2 class="pp-label">${label}</h2>` : ''}${storyRows(p[k], label)}
      </section>`).join('');
    const copy = String(p.copy || '').split('\n').map((t) => t.trim()).filter(Boolean);
    return `<article class="pp">
      <nav class="crumbs" aria-label="Breadcrumb"><a href="#${backHref}">${esc(backLabel)}</a><span aria-hidden="true">/</span><span aria-current="page">${esc(p.title)}</span></nav>
      <header class="pp-head">
        <h1 class="pp-title">${esc(p.title)}${badge(p)}</h1>
        ${idea ? `<p class="pp-idea">${esc(idea)}</p>` : ''}
      </header>
      ${cover ? `<div class="pp-hero">${frame(cover, true)}</div>` : ''}
      ${f.length || tryLinks(p) ? `<div class="pp-meta">
        ${f.length ? `<dl class="pp-facts">${f.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}
        ${tryLinks(p)}
      </div>` : ''}
      ${story ? `<div class="pp-story">${story}</div>` : ''}
      ${rest.length ? `<div class="pp-gallery">${rest.map((m, i) => frame(m, i < 2)).join('')}</div>` : ''}
      ${copy.length ? `<section class="pp-sec pp-copy" id="copy" data-toc="Headlines"><div class="pp-row"><h2 class="pp-label">Headlines &amp; taglines</h2><div class="pp-text">${copy.map((c) => `<p>${esc(c)}</p>`).join('')}</div></div></section>` : ''}
      ${has(p.credits) ? `<section class="pp-sec" id="credits" data-toc="Credits"><div class="pp-row"><h2 class="pp-label">Credits</h2><div class="pp-text">${credits(p.credits)}</div></div></section>` : ''}
      ${ctaHtml(p)}
      ${next ? `<a class="next" href="#/${esc(next.slug)}"><span>Next project</span><strong>${esc(next.title)} <span aria-hidden="true">→</span></strong></a>` : ''}
    </article>`;
  }

  /* ── Writing ──────────────────────────────────────────────────────── */

  const writingLink = (w) => (w.here ? `href="#/w/${esc(w.slug)}"` : `href="${esc(w.url)}" target="_blank" rel="noopener"`);

  function writingView() {
    return `<section class="list-view">
      <header class="view-head"><h1>Writing</h1>
        <p class="list-intro">Notes and essays from <a href="${esc((site.substack && site.substack.url) || 'https://luckbug.substack.com')}" target="_blank" rel="noopener">luck bug</a>, my newsletter on Substack.</p></header>
      <ol class="posts">${writing.map((w) => `<li><a class="post" ${writingLink(w)}>
        <span class="post-cover">${w.image ? `<img src="${esc(coverSrc(w.image))}" alt="" loading="lazy">` : ''}</span>
        <span class="post-info">
          <span class="post-date">${w.date ? esc(fmtDate(w.date)) : ''}</span>
          <span class="post-title">${esc(w.title)}</span>
          ${w.summary ? `<span class="post-sub">${esc(w.summary)}</span>` : ''}
          <span class="card-go">${w.here ? 'Read' : 'Read on Substack ↗'}</span>
        </span>
      </a></li>`).join('')}</ol>
    </section>`;
  }

  // Substack's HTML, kept to the words and pictures.
  function cleanSubstack(html) {
    const doc = new DOMParser().parseFromString(html || '', 'text/html');
    doc.querySelectorAll('script, style, form, button, iframe, .subscription-widget-wrap, .button-wrapper, .subscribe-widget').forEach((n) => n.remove());
    doc.querySelectorAll('*').forEach((n) => { [...n.attributes].forEach((a) => { if (/^on|^style$|^class$/.test(a.name)) n.removeAttribute(a.name); }); });
    doc.querySelectorAll('a').forEach((a) => { a.target = '_blank'; a.rel = 'noopener'; });
    doc.querySelectorAll('img').forEach((img) => { img.loading = 'lazy'; img.removeAttribute('width'); img.removeAttribute('height'); });
    return doc.body.innerHTML;
  }

  function articleView(w) {
    return `<article class="article">
      <a class="back" href="#/writing"><span aria-hidden="true">←</span> Writing</a>
      <p class="post-date">${w.date ? esc(fmtDate(w.date)) : ''}</p>
      <h1>${esc(w.title)}</h1>
      <div class="prose">${cleanSubstack(w.html)}</div>
      <p><a class="btn ghost" href="${esc(w.url)}" target="_blank" rel="noopener">Originally on Substack ↗</a></p>
    </article>`;
  }

  /* ── About ────────────────────────────────────────────────────────── */

  function aboutView() {
    const pic = site.portrait;
    const items = (t) => String(t || '').split('\n').map((l) => l.trim()).filter(Boolean);
    const lists = [['Capabilities', site.aboutCapabilities], ['Tools', site.aboutTools]].filter(([, t]) => items(t).length);
    return `<section class="about">
      <a class="back" href="#/"><span aria-hidden="true">←</span> <span class="wide-only">[ click anywhere to go back ]</span><span class="narrow-only">back</span></a>
      <div class="about-grid">
        ${pic ? `<figure class="portrait" style="aspect-ratio:${pic.w}/${pic.h}">
          <img class="bw" src="${esc(src(pic.bw))}" alt="${esc(pic.alt || site.name || '')}" width="${pic.w}" height="${pic.h}">
          <img class="color" src="${esc(src(pic.color))}" alt="" aria-hidden="true" loading="lazy">
        </figure>` : ''}
        <div class="about-text">
          <div class="lead" style="${px(site.aboutHeroSize, 10, 120) ? `--hero:${px(site.aboutHeroSize, 10, 120)}` : ''}">${paras(site.aboutHero || site.bio)}</div>
          ${site.about ? `<div class="prose" style="${px(site.aboutSize, 10, 60) ? `--body:${px(site.aboutSize, 10, 60)}` : ''}">${paras(site.about)}</div>` : ''}
          ${lists.length ? `<div class="about-lists">${lists.map(([label, t]) => `<div><p class="label">${label}</p><ul>${items(t).map((i) => `<li>${esc(i)}</li>`).join('')}</ul></div>`).join('')}</div>` : ''}
          <dl class="about-links">
            ${site.email ? `<dt>Contact</dt><dd><a href="mailto:${esc(site.email)}">${esc(site.email)}</a></dd>` : ''}
            ${site.instagram ? `<dt>Instagram</dt><dd><a href="${esc(igUrl(site.instagram))}" target="_blank" rel="noopener">${esc(igName(site.instagram))} ↗</a></dd>` : ''}
            <dt>Newsletter</dt><dd><a href="${esc((site.substack && site.substack.url) || 'https://luckbug.substack.com')}" target="_blank" rel="noopener">luck bug, on Substack ↗</a></dd>
            <dt>CV</dt><dd><a href="/cv/">View or download</a></dd>
          </dl>
        </div>
      </div>
    </section>`;
  }

  // On About, as on the CV page, anything that isn't a link or the
  // portrait is a way back. Selecting text or ending a drag doesn't count.
  let downX = 0, downY = 0;
  const view = slot('view');
  view.addEventListener('pointerdown', (e) => { downX = e.clientX; downY = e.clientY; }, { passive: true });
  view.addEventListener('click', (e) => {
    const fig = e.target.closest('.portrait');
    if (fig) { fig.classList.toggle('is-color'); return; }
    if (!view.classList.contains('is-about')) return;
    if (e.target.closest('a, button, input')) return;
    const sel = window.getSelection();
    if (sel && sel.toString().trim()) return;
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 8) return;
    goBack('#/');
  });

  // The back link goes to its list, which comes back scrolled to where it was.
  function goBack(to) { location.hash = to; }

  /* ── What I offer, and the CV ───────────────────────────────────────
     Their own pages (/freelance/, /cv/) still work on their own; here they
     open as pages in the main area, each in a frame sized to its full
     height so the site scrolls as one. */

  function offerView() {
    return `<section class="sub-page">
      <a class="back" href="#/"><span aria-hidden="true">←</span> Work</a>
      <iframe class="page-frame" src="/freelance/?embed" title="What I offer" scrolling="no"></iframe>
    </section>`;
  }

  function cvView() {
    return `<section class="sub-page cv-page">
      <p class="sub-bar">
        <a class="back" href="#/"><span aria-hidden="true">←</span> Work</a>
        <a class="btn ghost" href="/assets/ecem-ozturk-cv.pdf?v=20261207a" download="Ecem-Ozturk-CV-2026.pdf">Download the CV (PDF)</a>
      </p>
      <div class="paper"><iframe class="cv-frame" src="/assets/cv-source.html?embed&v=20261211a" title="Ecem Ozturk, Designer &amp; Art Director — curriculum vitae" scrolling="no"></iframe></div>
    </section>`;
  }

  // A frame as tall as what is inside it (both pages are on this site).
  function fitFrames() {
    const offer = view.querySelector('.page-frame');
    if (offer) {
      const fit = () => { try { const d = offer.contentDocument; if (d && d.body) offer.style.height = d.documentElement.scrollHeight + 'px'; } catch (e) { /* not reachable */ } };
      offer.addEventListener('load', () => {
        fit();
        try { new ResizeObserver(fit).observe(offer.contentDocument.body); } catch (e) { setInterval(fit, 1000); }
      });
    }
    // The CV's real pages are 816px wide (US Letter): scaled to the column,
    // or reflowed at the column's width on a phone.
    const cv = view.querySelector('.cv-frame');
    if (cv) {
      const paper = cv.parentElement;
      const fit = () => {
        let doc; try { doc = cv.contentDocument; } catch (e) { return; }
        if (!doc || !doc.body || !paper.isConnected) return;
        const narrow = paper.clientWidth < 700;
        const W = narrow ? paper.clientWidth : 816;
        cv.style.width = W + 'px';
        const H = doc.documentElement.scrollHeight;
        const k = narrow ? 1 : Math.min(1, paper.clientWidth / W);
        cv.style.height = H + 'px';
        cv.style.transform = `scale(${k})`;
        paper.style.height = Math.ceil(H * k) + 'px';
      };
      cv.addEventListener('load', () => { fit(); setTimeout(fit, 300); setTimeout(fit, 1200); });
      addEventListener('resize', fit);
    }
  }

  /* ── Full size ─────────────────────────────────────────────────────── */

  const lightbox = $('#lightbox');
  let gallery = [];
  let at = 0;
  let swiped = false;

  function showFull(frameEl) {
    const isMedia = (f) => f.querySelector('img, video');
    if (!isMedia(frameEl)) return false;
    gallery = [...view.querySelectorAll('.pp .frame')].filter(isMedia);
    at = Math.max(0, gallery.indexOf(frameEl));
    lightbox.innerHTML = `<div class="lb-stage"></div>${gallery.length > 1 ? `
      <button type="button" class="lb-prev" aria-label="Previous">←</button>
      <button type="button" class="lb-next" aria-label="Next">→</button>
      <p class="lb-count"></p>` : ''}`;
    showAt(at);
    lightbox.showModal();
    lightbox.focus();
    return true;
  }
  function showAt(i) {
    at = (i + gallery.length) % gallery.length;
    const f = gallery[at];
    const img = f.querySelector('img');
    const vid = f.querySelector('video');
    const stage = lightbox.querySelector('.lb-stage');
    stage.innerHTML = img
      ? `<img src="${esc(img.getAttribute('src'))}" alt="${esc(img.alt)}">`
      : `<video src="${esc(vid.getAttribute('src') || vid.dataset.src)}" autoplay loop playsinline controls controlslist="nodownload noremoteplayback noplaybackrate" disablepictureinpicture></video>`;
    if (vid) stage.querySelector('video').muted = vid.muted;
    const count = lightbox.querySelector('.lb-count');
    if (count) count.textContent = `${at + 1} / ${gallery.length}`;
  }
  lightbox.addEventListener('click', (e) => {
    if (swiped) { swiped = false; return; }
    if (e.target.closest('.lb-prev')) return showAt(at - 1);
    if (e.target.closest('.lb-next')) return showAt(at + 1);
    if (!e.target.closest('img, video')) lightbox.close();
  });
  lightbox.addEventListener('keydown', (e) => {
    if (gallery.length < 2) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); showAt(at - 1); }
    if (e.key === 'ArrowRight') { e.preventDefault(); showAt(at + 1); }
  });
  let touchX = null;
  lightbox.addEventListener('touchstart', (e) => { touchX = e.touches[0].clientX; }, { passive: true });
  lightbox.addEventListener('touchend', (e) => {
    if (touchX === null || gallery.length < 2) return;
    const dx = e.changedTouches[0].clientX - touchX;
    touchX = null;
    if (Math.abs(dx) > 40) { swiped = true; showAt(at + (dx < 0 ? 1 : -1)); }
  });
  lightbox.addEventListener('close', () => { lightbox.innerHTML = ''; gallery = []; });
  view.addEventListener('click', (e) => {
    const f = e.target.closest('.pp .frame');
    if (f && !TOUCH.matches && showFull(f)) e.preventDefault();
  });

  /* ── Routing ──────────────────────────────────────────────────────── */

  const scrollAt = {};   // where each list was scrolled to, to come back to it
  let shown = '';

  function route() {
    const h = decodeURIComponent(location.hash.replace(/^#\/?/, '')).replace(/\/$/, '');
    if (shown && LISTS[shown] !== undefined) scrollAt[shown] = scrollY;
    let html, nav, title = HOME_TITLE, key = h || 'work', anim = false;
    view.classList.remove('is-about');

    if (!h || h === 'work') { html = listView('work'); nav = 'work'; key = 'work'; }
    else if (h === 'tools') { toolsOpen = true; location.replace('#/'); return; }
    else if (h === 'archive') { html = listView(h); nav = h; title = `${LISTS[h][0]} — Ecem Öztürk`; }
    else if (h === 'writing') { html = writingView(); nav = 'writing'; title = 'Writing — Ecem Öztürk'; }
    else if (h === 'offer') { html = offerView(); nav = 'offer'; title = 'What I offer — Ecem Öztürk'; anim = true; }
    else if (h === 'cv') { html = cvView(); nav = 'cv'; title = 'CV — Ecem Öztürk'; anim = true; }
    else if (h === 'about') { html = aboutView(); nav = 'about'; title = `About — ${site.name || 'Ecem Öztürk'}`; view.classList.add('is-about'); }
    else if (h.startsWith('w/')) {
      const w = writing.find((x) => x.slug === h.slice(2));
      if (w) { html = articleView(w); nav = 'writing'; title = `${w.title} — Ecem Öztürk`; }
    } else {
      const p = posts.find((x) => x.slug === h);
      if (p) { html = projectView(p); nav = listOf(p); title = `${p.title} — Ecem Öztürk`; }
    }
    if (!html) { html = listView('work'); nav = 'work'; key = 'work'; }
    if (key === 'work' && listOf(posts.find((x) => x.slug === shown) || {}) === 'tools') toolsOpen = true;

    view.innerHTML = html;
    buildToc();
    // What I offer and the CV open like a page being unfolded into place.
    view.classList.remove('opening');
    if (anim) { void view.offsetWidth; view.classList.add('opening'); }
    fitFrames();
    view.dataset.page = key.split('/')[0];
    setNav(nav);
    document.title = title;
    watchVideos(view);
    window.scrollTo(0, LISTS[key] !== undefined ? (scrollAt[key] || 0) : 0);
    shown = key;
  }

  /* On a project page, its parts are listed in the panel, under the menu,
     and the part being read is lit as the page scrolls. A click scrolls to
     the part without changing the address. */
  const toc = slot('toc');
  let spy = null;
  function buildToc() {
    if (spy) { spy.disconnect(); spy = null; }
    const secs = [...view.querySelectorAll('[data-toc]')];
    toc.hidden = secs.length < 2;
    toc.innerHTML = secs.length < 2 ? '' : `<span class="toc-title">On this page</span>` + secs.map((s) => `<a href="#${s.id}" data-to="${s.id}">${esc(s.dataset.toc)}</a>`).join('');
    if (secs.length < 2) return;
    const seen = new Map();
    spy = new IntersectionObserver((es) => {
      es.forEach((e) => seen.set(e.target.id, e.isIntersecting));
      const on = secs.find((s) => seen.get(s.id));
      toc.querySelectorAll('a').forEach((a) => a.classList.toggle('on', !!on && a.dataset.to === on.id));
    }, { rootMargin: '-15% 0px -55% 0px' });
    secs.forEach((s) => spy.observe(s));
  }
  toc.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-to]');
    if (!a) return;
    e.preventDefault();
    const el = document.getElementById(a.dataset.to);
    if (el) window.scrollTo({ top: el.getBoundingClientRect().top + scrollY - 24, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  });

  window.addEventListener('hashchange', route);

  /* ── Loading ──────────────────────────────────────────────────────── */

  const load = (name) => fetch(`/content/${name}.json`, { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : {})).catch(() => ({}));

  function start(data) {
    resolve(data);
    renderPanel();
    route();
  }

  if (PREVIEW) {
    // The studio sends its unsaved copy in; nothing is fetched until it does.
    window.addEventListener('message', (e) => {
      if (e.origin !== location.origin || !e.data || e.data.type !== 'ecem:preview') return;
      mediaBase = e.data.mediaBase || '';
      start(e.data);
    });
    (window.opener || window.parent).postMessage({ type: 'ecem:preview-ready' }, location.origin);
  } else {
    Promise.all([load('site'), load('posts'), load('substack')]).then(([s, p, sub]) => {
      start({ site: s, posts: p.posts || [], substack: sub });
    });
  }

  /* ── The newsletter popup ─────────────────────────────────────────── */

  (function () {
    const dialog = $('#newsletter');
    const link = $('#newsletter-link');
    if (!dialog || typeof dialog.showModal !== 'function') return;
    $('[data-close]', dialog).addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', (event) => {
      const box = $('.panel-pop', dialog).getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
    });
    if (link) link.addEventListener('click', (event) => { event.preventDefault(); if (!dialog.open) dialog.showModal(); });
  })();
})();

// ── The typed line ─────────────────────────────────────────────────────
// Desktop only: three words typed letter by letter up the panel's
// right-hand line, held a few seconds to be read, then deleted (see
// site.css). All three are set in the dotted face of Ecem's "articulate"
// lettering, drawn here dot by dot on its grid: square dots, 12 rows from
// the top of an "l" to the baseline (x-height 8), 4 more below for tails.
// a r t i c u l e are copied from her lettering; the others (m g n d s p y
// and the hyphen) are drawn to match.
(() => {
  const box = document.querySelector('.typeline');
  const about = document.querySelector('.panel .about-link');
  if (!box || !about) return;
  const text = box.querySelector('.tl-text');
  const caret = box.querySelector('.tl-caret');
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.classList.add('tl-svg');
  text.insertBefore(svg, caret);

  // Each glyph: its first row, then its rows of dots (# = dot).
  const X = (rows) => [4, rows];
  const G = {
    a: X(['.###.', '#...#', '....#', '....#', '.####', '#...#', '#..##', '.##.#']),
    r: X(['.##.', '#..#', '#..#', '#...', '#...', '#...', '#...', '#...']),
    t: [2, ['.#..', '.#..', '####', '.#..', '.#..', '.#..', '.#..', '.#..', '.#..', '..##']],
    i: [1, ['#', '#', '.', '#', '#', '#', '#', '#', '#', '#', '#']],
    c: X(['.###.', '#...#', '#....', '#....', '#....', '#....', '#...#', '.###.']),
    u: X(['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '#..##', '.##.#']),
    l: [0, ['#', '#', '#', '#', '#', '#', '#', '#', '#', '#', '#', '#']],
    e: X(['.###.', '#...#', '#...#', '#####', '#....', '#....', '#...#', '.###.']),
    m: X(['##.#.', '#.#.#', '#.#.#', '#.#.#', '#.#.#', '#.#.#', '#.#.#', '#.#.#']),
    n: X(['#.##.', '##..#', '#...#', '#...#', '#...#', '#...#', '#...#', '#...#']),
    g: X(['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '#..##', '.##.#', '....#', '....#', '#...#', '.###.']),
    d: [0, ['....#', '....#', '....#', '....#', '.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '#..##', '.##.#']],
    s: X(['.###.', '#...#', '#....', '.###.', '....#', '....#', '#...#', '.###.']),
    p: X(['#.##.', '##..#', '#...#', '#...#', '#...#', '#...#', '##..#', '#.##.', '#....', '#....', '#....', '#....']),
    y: X(['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '#..##', '.##.#', '....#', '....#', '#...#', '.###.']),
    '-': [8, ['###']],
  };
  const GAP = 2.6;      // from one letter's last column to the next one's first
  const DOT = 0.54;     // a dot's side, in grid steps
  const ROWS = 16;
  const BASE = 11 + DOT; // the baseline: the bottom of row 11's dots

  // Lay a word out on the grid: each letter's dots and where it ends.
  function layout(word) {
    const dots = []; const ends = []; let x = 0;
    for (const ch of word) {
      const [top, rows] = G[ch];
      const w = rows[0].length;
      rows.forEach((row, r) => [...row].forEach((c, k) => { if (c === '#') dots.push([x + k, top + r, ends.length]); }));
      ends.push(x + w - 1 + DOT);
      x += w - 1 + GAP;
    }
    return { word, dots, ends, len: ends[ends.length - 1] };
  }
  const WORDS = ['articulate', 'emerging', 'multi-disciplinary'].map(layout);

  const desktop = matchMedia('(min-width: 861px)');
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let cur = 0;
  let shown = 0;

  // Every word starts at the same point on the line (where "emerging"
  // started when each word was centred on its own: halfway between "About"
  // and the foot of the panel, plus half the line's length from the top to
  // "About") and types upward. One dot size for all three: "articulate" as
  // long as the line from the top to "About" (1.5 × the first size), unless
  // the longest word would then run up past "About".
  const LONGEST = Math.max(...WORDS.map((d) => d.len));
  let step = 0;      // one grid step, in pixels
  function measure() {
    if (!desktop.matches) return;
    const r = about.getBoundingClientRect();
    // The links under the menu: the word stays clear of them.
    const menu = document.querySelector('.panel .menu');
    const below = Math.max(r.bottom, menu ? menu.getBoundingClientRect().bottom : 0);
    const floor = innerHeight - 45;          // where the footer links used to start
    const start = Math.min((r.bottom + floor + r.top) / 2, floor - 16);
    step = Math.min(r.top / WORDS[0].len, (start - below - 16) / LONGEST);
    text.style.top = start + 'px';
    show(cur, shown);
  }

  // Show the first n letters of word i.
  function show(i, n) {
    const d = WORDS[i];
    cur = i; shown = n;
    const k = step;
    text.style.width = d.len * k + 'px';
    text.style.height = ROWS * k + 'px';
    text.style.setProperty('--base', BASE * k + 'px');
    svg.setAttribute('viewBox', `0 0 ${d.len} ${ROWS}`);
    svg.innerHTML = d.dots.filter((p) => p[2] < n)
      .map(([x, y]) => `<rect x="${x}" y="${y}" width="${DOT}" height="${DOT}"/>`).join('');
    // The caret: a column of the grid's height of x, just after the last letter.
    const x = n ? d.ends[n - 1] - DOT + GAP : 0;
    caret.style.width = DOT * k + 'px';
    caret.style.height = (7 + DOT) * k + 'px';
    caret.style.top = 4 * k + 'px';
    caret.style.left = x * k + 'px';
  }

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  async function run() {
    await document.fonts.ready;
    addEventListener('resize', measure);
    for (let i = 0; ; i = (i + 1) % WORDS.length) {
      if (!desktop.matches) { await wait(1000); continue; }
      measure();                                   // the bio may have loaded since
      const len = WORDS[i].ends.length;
      if (still.matches) { show(i, len); await wait(3500); continue; }
      box.classList.add('typing');
      for (let n = 1; n <= len; n++) { show(i, n); await wait(70 + Math.random() * 110); }
      box.classList.remove('typing');
      await wait(2800);                            // held, to be read
      box.classList.add('typing');
      for (let n = len - 1; n >= 0; n--) { show(i, n); await wait(35 + Math.random() * 25); }
      box.classList.remove('typing');
      await wait(700);
    }
  }
  run();
})();
