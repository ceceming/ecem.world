/*
 * ecem.world — renders the portfolio from three files:
 *
 *   content/site.json      name, bio, Substack settings      (edited in /studio/)
 *   content/posts.json     every project, image and writing  (edited in /studio/)
 *   content/substack.json  the Substack feed                 (written hourly by
 *                                                             .github/workflows/substack.yml)
 *
 * The order of posts.json IS the order of the site. Only posts whose status
 * is "published" are shown; "draft" and "archived" stay in the file but never
 * reach the page — except in the studio's preview, which shows them badged.
 *
 * Plain script, no build step, no framework — same as the rest of the site.
 */
(function () {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const slot = (name) => $(`[data-slot="${name}"]`);

  const PREVIEW = new URLSearchParams(location.search).has('preview');

  let site = {};
  let posts = [];        // published (or all, in preview), in order, resolved
  let writingIndex = []; // every visible Substack post, newest first
  let mediaBase = '';    // preview only: where not-yet-deployed media lives
  let filter = 'all';
  const SECTIONS = [['selected', 'Selected work'], ['lab', 'Lab / Tools'], ['writing', 'Writing'], ['archive', 'Archive']];

  /* ── Helpers ──────────────────────────────────────────────────────── */

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // Media paths are kept relative to the site root (media/…); this page lives
  // at /portfolio/, so they are resolved from the root, or from the preview's
  // base while the studio shows unpublished work.
  const src = (path) => (/^(https?:|blob:|data:|\/)/.test(path) ? path : (mediaBase || '/') + path);

  // 18.09.26 — short and even.
  const fmtDate = (iso) => {
    const d = new Date(iso);
    const two = (n) => String(n).padStart(2, '0');
    return `${two(d.getDate())}.${two(d.getMonth() + 1)}.${two(d.getFullYear() % 100)}`;
  };

  const slugFromUrl = (url) => (url.match(/\/p\/([^/?#]+)/) || [, url])[1];

  // Plain text with blank lines between paragraphs; bare links become links.
  // A paragraph starting "# " is a big question-style title, "## " a small
  // section heading (for case-study texts); everything else a paragraph.
  const prose = (text) => String(text || '').trim().split(/\n\s*\n/).filter(Boolean)
    .map((p) => {
      if (/^# /.test(p)) return `<h2 class="case-q">${esc(p.slice(2).trim())}</h2>`;
      if (/^## /.test(p)) return `<h3 class="case-h">${esc(p.slice(3).trim())}</h3>`;
      return `<p>${esc(p).replace(/\n/g, '<br>')
        .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>')}</p>`;
    }).join('');

  // Short texts set in the studio (the bio, the About page): every Enter
  // starts a new paragraph.
  const paras = (text) => String(text || '').split(/\n+/).map((l) => l.trim()).filter(Boolean)
    .map((l) => `<p>${esc(l)}</p>`).join('');
  // A size typed in the studio, in px, kept within reason.
  const px = (n, lo, hi) => (Number(n) >= lo && Number(n) <= hi ? `${Number(n)}px` : '');

  // "@ecem.zip", "ecem.zip" or a full link → the profile's address.
  const igUrl = (h) => (/^https?:/.test(h) ? h : `https://www.instagram.com/${String(h).replace(/^@/, '').trim()}/`);
  const igName = (h) => `@${String(h).replace(/^https?:\/\/(www\.)?instagram\.com\//, '').replace(/^@|\/$/g, '')}`;

  // "Label: Name" per line → a definition list.
  const credits = (text) => {
    const rows = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
    if (!rows.length) return '';
    return `<dl>${rows.map((r) => {
      const i = r.indexOf(':');
      // "Label: Name" only when the label is short; a sentence that happens
      // to contain a colon stays one line.
      return i > 0 && i <= 32 && !/·/.test(r.slice(0, i)) ? `<dt>${esc(r.slice(0, i))}</dt><dd>${esc(r.slice(i + 1).trim())}</dd>` : `<dd>${esc(r)}</dd>`;
    }).join('')}</dl>`;
  };

  function embedUrl(url) {
    let m = url.match(/vimeo\.com\/(?:video\/)?(\d+)/);
    if (m) return `https://player.vimeo.com/video/${m[1]}?background=1&autoplay=1&loop=1&muted=1`;
    m = url.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/))([\w-]{11})/);
    if (m) return `https://www.youtube-nocookie.com/embed/${m[1]}?autoplay=1&mute=1&loop=1&playlist=${m[1]}&controls=0&playsinline=1`;
    return url;
  }

  // One piece of media, sized by its own ratio. Video is muted, looping,
  // autoplaying and control-free, as on every reference site.
  // Each image's size, chosen in the studio: a share of the largest an
  // image may show (--max-w × --max-h in site.css). Unset = large.
  const SIZE = { s: 0.5, m: 0.75, l: 1 };

  // A phone-sized screen: lighter video copies.
  const PHONE = matchMedia('(max-width: 860px)').matches;

  function frame(m, eager) {
    const r = (m.w && m.h) ? m.w / m.h : (m.type === 'embed' ? 16 / 9 : 1);
    let inner;
    if (m.type === 'video') {
      // Phones get the lighter copy (name-phone.mp4, made automatically when
      // a video is published); if there is none yet, the original.
      const full = src(m.src);
      const light = PHONE && /\.(mp4|m4v|mov)$/i.test(m.src) && !/^https?:/.test(m.src)
        ? full.replace(/\.(mp4|m4v|mov)$/i, '-phone.mp4') : full;
      // Only the first posts' videos load at once; the rest get their file
      // when scrolled near (see watchVideos), then autoplay as usual.
      inner = `<video ${eager ? 'src' : 'data-src'}="${esc(light)}" ${m.poster ? `poster="${esc(src(m.poster))}"` : ''}
        ${light !== full ? `onerror="if(this.getAttribute('src')&&!this.dataset.full){this.dataset.full=1;this.src='${esc(full)}'}"` : ''}
        autoplay muted loop playsinline disablepictureinpicture disableremoteplayback controlslist="nodownload noremoteplayback" preload="${eager ? 'metadata' : 'none'}" aria-label="${esc(m.alt)}"></video>`;
    } else if (m.type === 'html') {
      // An HTML piece runs sealed off from the site (no access to its pages
      // or to the studio's sign-in), and loads only when scrolled near.
      inner = `<iframe src="${esc(src(m.src))}" loading="lazy" sandbox="allow-scripts allow-pointer-lock allow-popups"
        allow="fullscreen; autoplay" title="${esc(m.alt || 'Interactive piece')}"></iframe>`;
    } else if (m.type === 'embed') {
      inner = `<iframe src="${esc(embedUrl(m.src))}" loading="lazy" allow="autoplay; fullscreen; picture-in-picture"
        title="${esc(m.alt || 'Video')}"></iframe>`;
    } else {
      inner = `<img src="${esc(src(m.src))}" alt="${esc(m.alt)}" ${eager ? '' : 'loading="lazy"'} decoding="async"
        width="${m.w || ''}" height="${m.h || ''}" onload="this.classList.add('loaded')">`;
    }
    return `<div class="frame" style="--r:${r.toFixed(4)};--sz:${SIZE[m.size] || 1}">${inner}</div>`;
  }

  // Substack covers come at full size (often 1–2 MB; one GIF is 18 MB); ask
  // Substack's own image service for a copy sized for the feed. Animated
  // GIFs become animated WebP: every frame kept, about a third of the weight.
  function coverSrc(url) {
    if (!url) return url;
    const gif = /\.gif($|\?)/i.test(decodeURIComponent(url));
    const W = gif ? 'f_webp' : 'w_900,c_limit,f_auto,q_auto:good';
    // Already from Substack's image service: take the original address out
    // (its options are signed, so they aren't edited) and size it afresh.
    const fetched = url.match(/^https:\/\/substackcdn\.com\/image\/fetch\/[^/]+\/(https?%3A.+)$/i);
    if (fetched) url = decodeURIComponent(fetched[1]);
    if (/^https:\/\/substack-post-media\.s3\.amazonaws\.com\//.test(url)) {
      return `https://substackcdn.com/image/fetch/${W}/${encodeURIComponent(url)}`;
    }
    return url;
  }

  // Videos further down get their file only when they come within about
  // half a screen of view (or into a gallery's reach), so the first
  // screen isn't waiting behind every video on the page.
  const nearVideo = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      if (!e.isIntersecting) return;
      const v = e.target; nearVideo.unobserve(v);
      v.preload = 'metadata'; v.muted = true; v.src = v.dataset.src; v.removeAttribute('data-src');
      if (v.dataset.vis !== '0') { const go = v.play(); if (go && go.catch) go.catch(() => {}); }
    });
  }, { rootMargin: '60% 100%' }) : null;
  // Looping videos play only while on screen and pause when scrolled away:
  // phones and Safari decode only a few videos at once, and the ones over the
  // limit stay black. Muted is set as a property too; Safari wants that
  // before it will autoplay.
  const onScreen = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      const v = e.target;
      v.dataset.vis = e.isIntersecting ? '1' : '0';
      if (e.isIntersecting) { v.muted = true; if (v.getAttribute('src') || v.currentSrc) { const go = v.play(); if (go && go.catch) go.catch(() => {}); } }
      else if (!v.paused) v.pause();
    });
  }, { rootMargin: '10% 0px' }) : null;
  function watchVideos(root) {
    (root || document).querySelectorAll('video[data-src]').forEach((v) => {
      if (nearVideo) nearVideo.observe(v);
      else { v.src = v.dataset.src; v.removeAttribute('data-src'); }
    });
    if (onScreen) (root || document).querySelectorAll('video[autoplay][loop]:not([data-watched])').forEach((v) => {
      v.dataset.watched = '1';
      v.muted = true;
      v.addEventListener('play', () => { if (v.dataset.vis === '0') v.pause(); });
      onScreen.observe(v);
    });
  }
  new MutationObserver(() => watchVideos()).observe(document.documentElement, { childList: true, subtree: true });

  // The work shown here isn't offered for download: no right-click "Save
  // as", no dragging images out, no long-press save on phones (with the CSS
  // in site.css). Links, text and the CV download are unaffected.
  const MEDIA = 'img, video, picture, .frame, .w-cover, #lightbox, .portrait';
  document.addEventListener('contextmenu', (e) => { if (e.target.closest && e.target.closest(MEDIA)) e.preventDefault(); });
  document.addEventListener('dragstart', (e) => { if (e.target.closest && e.target.closest('img, video')) e.preventDefault(); });

  const badge = (p) => (PREVIEW && p.status !== 'published' ? `<span class="badge">${esc(p.status)}</span>` : '');

  /* ── Resolving content ────────────────────────────────────────────── */

  function resolve(data) {
    site = data.site || {};
    const feed = (data.substack && data.substack.items) || [];
    const sub = site.substack || {};
    const hidden = new Set(sub.hidden || []);
    const reposted = new Set(sub.reposted || []);
    const visible = (s) => !hidden.has(s.id);

    const asWriting = (s, extra) => ({
      type: 'writing', status: 'published', ...extra,
      title: s.title, summary: s.subtitle, date: s.date, url: s.url, image: s.image, html: s.html,
      slug: slugFromUrl(s.url), repost: sub.mode === 'repost' || reposted.has(s.id), fromSubstack: true,
    });

    const byUrl = new Map(feed.map((s) => [s.url, s]));
    posts = (data.posts || [])
      .filter((p) => PREVIEW || p.status === 'published')
      .map((p) => {
        if (p.type === 'writing' && p.substack) {
          const s = byUrl.get(p.substack);
          return s ? asWriting(s, { id: p.id, status: p.status }) : null;  // not synced yet
        }
        return { ...p, media: p.media || [], tags: p.tags || [] };
      })
      .filter(Boolean);

    writingIndex = sub.show === false ? [] : feed.filter(visible).map((s) => asWriting(s, {}));
    // Writing written here rather than on Substack counts too.
    posts.filter((p) => p.type === 'writing' && !p.fromSubstack).forEach((p) => writingIndex.push(p));
    writingIndex.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  }

  /* ── The panel ────────────────────────────────────────────────────── */

  function renderPanel() {
    if (site.name) slot('name').textContent = site.name;
    slot('bio').innerHTML = paras(site.bio);
    const cur = slot('currently');
    cur.hidden = !site.currently;
    cur.textContent = site.currently || '';
    if (site.email) { const a = slot('email'); if (!a.dataset.label) a.textContent = site.email; a.href = `mailto:${site.email}`; }
    if (site.instagram) slot('instagram').href = igUrl(site.instagram);

    const count = (t) => (t === 'writing' ? writingIndex.length : posts.filter((p) => p.type === t).length);
    const inPart = (k) => (k === 'writing' ? writingIndex.length
      : posts.filter((p) => p.type !== 'writing' && (p.section || (p.type === 'project' ? 'selected' : 'lab')) === k).length);
    document.querySelectorAll('[data-jump]').forEach((b) => {
      b.innerHTML = `${esc(b.textContent.replace(/\d+$/, ''))}<sup>${inPart(b.dataset.jump)}</sup>`;
      b.hidden = !inPart(b.dataset.jump);
    });
    document.querySelectorAll('[data-filter]').forEach((b) => {
      const t = b.dataset.filter;
      b.innerHTML = `${esc(b.textContent.replace(/\d+$/, ''))}${t === 'all' ? '' : `<sup>${count(t)}</sup>`}`;
      b.hidden = t !== 'all' && count(t) === 0;
      b.setAttribute('aria-pressed', String(t === filter));
    });

  }

  // Projects open over the page. Writing opens here when reposted, otherwise
  // on Substack. Standalone images just scroll into view.
  function linkFor(p) {
    if (p.type === 'writing' && !p.repost && p.url) return `href="${esc(p.url)}" target="_blank" rel="noopener"`;
    if (p.type === 'writing') return `href="#/w/${esc(p.slug)}"`;
    return `href="#/${esc(p.slug)}"`;
  }

  /* ── The feed ─────────────────────────────────────────────────────── */

  function renderFeed() {
    let shown = filter === 'writing'
      ? writingIndex
      : posts.filter((p) => filter === 'all' || p.type === filter);

    // Substack posts join "All" after the ordered work, newest first — new
    // ones included as they sync — unless turned off in the studio. A post
    // already placed in the feed by hand keeps its place and is not repeated.
    if (filter === 'all' && (site.substack || {}).feed !== false) {
      const placed = new Set(posts.filter((p) => p.fromSubstack).map((p) => p.url));
      shown = shown.concat(writingIndex.filter((w) => w.fromSubstack && !placed.has(w.url)));
    }

    if (!shown.length) {
      slot('feed').innerHTML = `<p class="empty">Nothing here yet.</p>`;
      return;
    }

    const itemHtml = (p, i) => {
      const eager = i < 2;
      if (p.type === 'writing') {
        return `<article class="item writing" id="w-${esc(p.slug)}">
          <a class="card${p.image ? '' : ' no-cover'}" ${linkFor(p)}>
            <div class="w-meta"><span>${p.fromSubstack ? 'Substack' : 'Writing'}${badge(p)}</span><span>${p.date ? esc(fmtDate(p.date)) : ''}</span></div>
            <h2>${esc(p.title)}</h2>
            ${p.summary ? `<p>${esc(p.summary)}</p>` : ''}
            ${p.image ? `<div class="w-cover"><img src="${esc(coverSrc(p.image))}" alt="" loading="lazy"></div>` : ''}
            <span class="go">${p.repost || !p.url ? 'Read' : 'Read on Substack ↗'}</span>
          </a></article>`;
      }

      // Projects and tools open in place: a click unfolds the rest of the
      // project below its caption, another click folds it away again.
      const isProject = p.type === 'project' || p.type === 'tool';
      const media = isProject ? feedMedia(p) : p.media.slice(0, 1);
      const mid = p.tags.join(', ');
      const small = p.type === 'image' && p.size !== 'large' ? ' is-small' : '';
      // The pieces not chosen for the feed wait inside the project and only
      // load once it is opened (see detailsHtml).
      // Set per post in the studio: stacked (one under another), one sliding
      // gallery, or stacked on desktop but sliding on phones ('phone-gallery'), and whether that gallery moves on its own, every N seconds.
      const layout = p.feedLayout || (p.type === 'image' ? 'gallery' : 'stack');
      const auto = Number(p.autoplay) > 0 ? Math.min(30, Math.max(1, Number(p.autoplay))) : 0;
      const frames = (layout === 'gallery' || (layout === 'phone-gallery' && PHONE)) && media.length > 1
        ? carousel(media, eager, auto)
        : `<div class="frames">${media.map((m) => frame(m, eager)).join('')}</div>`;

      if (!isProject && p.media.length > 1) {
        // Several images: all of them, the first included, as a sliding
        // gallery (or stacked, if chosen). The note, when there is one, folds
        // under the caption.
        const note = (p.body || '').trim();
        return `<article class="item ${p.type} has-gallery" id="p-${esc(p.slug)}">
          ${(layout === 'gallery' || (layout === 'phone-gallery' && PHONE)) ? carousel(p.media, eager, auto) : `<div class="frames">${p.media.map((m) => frame(m, eager)).join('')}</div>`}
          <div class="caption">
            <span>${esc(p.title)}${badge(p)}</span>
            <span class="c-end">${esc(p.year)}${mid ? ` <span class="more">· ${esc(mid)}</span>` : ''}</span>
          </div>
          ${note ? `${moreBar('', `d-${esc(p.slug)}`, esc(p.slug), 'Note')}
          <div class="details" id="d-${esc(p.slug)}"><div class="details-inner"></div></div>` : ''}
        </article>`;
      }

      if (!isProject) {
        // A single image's note: beside the image when "noteBeside" is ticked
        // in the studio; otherwise laid over the image itself, behind a small
        // + in its corner (− folds it again), like a note on a moodboard.
        const note = (p.body || '').trim();
        const beside = note && p.noteBeside;
        return `<article class="item ${p.type}${beside ? ' has-note' : small}" id="p-${esc(p.slug)}">
          ${beside ? `<div class="with-note">${frames}<div class="note prose">${prose(note)}</div></div>`
            : note ? frames.replace(/<\/div><\/div>$/, `<div class="note-over" id="n-${esc(p.slug)}"><div class="prose">${prose(note)}</div></div>
                <button type="button" class="note-pm" aria-expanded="false" aria-controls="n-${esc(p.slug)}" aria-label="Show the note"></button></div></div>`)
            : frames}
          <div class="caption">
            <span>${esc(p.title)}${badge(p)}</span>
            <span class="c-end">${esc(p.year)}${mid ? ` <span class="more">· ${esc(mid)}</span>` : ''}</span>
          </div>
        </article>`;
      }

      // Phones: the project's pictures as one sideways swipe, ending on a
      // paper "story" card (its question and first lines) that opens the
      // whole project as a page. No "Read more" bar.
      if (PHONE) {
        const st = storyHtml(p, media[0]);
        const slides = media.length + (st ? 1 : 0);
        return `<article class="item ${p.type} phone-story" id="p-${esc(p.slug)}">
          <div class="pstrip${st && media.length ? ' has-hint' : ''}">${media.map((m) => frame(m, eager)).join('')}${st}</div>
          ${slides > 1 ? `<div class="pdots" aria-hidden="true">${Array.from({ length: slides }, (_, i) => `<span class="${i ? '' : 'on'}${st && i === slides - 1 ? ' txt' : ''}"></span>`).join('')}</div>` : ''}
          <div class="caption">
            <span>${esc(p.title)}${badge(p)}${p.live || p.repo ? tryLinks(p, 'try-line', 'span') : ''}</span>
            <span class="c-end">${esc(p.year)}</span>
          </div>
        </article>`;
      }

      // Images are for looking at (a tap shows one full size); the project
      // opens only from its "Read more" bar, so the two can't be confused.
      return `<article class="item ${p.type}" id="p-${esc(p.slug)}">
        ${frames}
        <div class="caption">
          <span>${esc(p.title)}${badge(p)}${p.live || p.repo ? tryLinks(p, 'try-line', 'span') : ''}</span>
          <span class="c-end">${esc(p.year)}${mid ? ` <span class="more">· ${esc(mid)}</span>` : ''}</span>
        </div>
        ${moreBar('', `d-${esc(p.slug)}`, esc(p.slug))}
        <div class="details" id="d-${esc(p.slug)}"><div class="details-inner"></div></div>
      </article>`;
    };

    // "All" is the site's one page, in four parts: the strongest work first,
    // then the lab (tools and experiments), writing, and the archive (the
    // interior architecture). A project's part is set in the studio
    // ("Section"); unset, a project is selected work and a tool lab.
    if (filter === 'all') {
      const sectionOf = (p) => p.section || (p.type === 'project' ? 'selected' : 'lab');
      const parts = SECTIONS.map(([key, label]) => {
        const list = key === 'writing' ? writingIndex : posts.filter((p) => p.type !== 'writing' && sectionOf(p) === key);
        return [key, label, list];
      }).filter(([, , list]) => list.length);
      let n = 0;
      slot('feed').innerHTML = parts.map(([key, label, list]) => `<section class="fsec" id="s-${key}" aria-labelledby="h-${key}">
        <h2 class="fsec-h" id="h-${key}">${esc(label)}</h2>
        ${list.map((p) => itemHtml(p, n++)).join('')}
      </section>`).join('');
    } else {
      slot('feed').innerHTML = shown.map(itemHtml).join('');
    }
    slot('feed').querySelectorAll('.carousel').forEach(initCarousel);
    slot('feed').querySelectorAll('.pstrip').forEach(initStrip);
  }

  // The story card at the end of a phone strip: the case study's question
  // (a "# " line in the project text), or the title; then its first lines.
  function storyHtml(p, first) {
    const paras = String(p.body || '').trim().split(/\n\s*\n/).map((t) => t.trim()).filter(Boolean);
    const q = paras.find((t) => /^# /.test(t));
    const lead = paras.find((t) => !/^#/.test(t)) || p.problem || p.idea || '';
    const more = paras.length || p.summary || p.process || p.problem || p.idea || p.media.length > feedMedia(p).length;
    if (!more) return '';
    let text = (q ? lead : (p.summary || lead)).replace(/\s+/g, ' ');
    if (text.length > 150) text = text.slice(0, 150).replace(/\s+\S*$/, '') + '…';
    const r = first && first.w && first.h ? (first.w / first.h).toFixed(4) : '0.75';
    return `<a class="story${Number(r) > 1 ? ' compact' : ''}" href="#/${esc(p.slug)}" style="--r:${r}">
      <small>${q ? 'Case study' : (p.type === 'tool' ? 'Tool' : 'Project')}</small>
      <strong>${esc(q ? q.slice(2).trim() : p.title)}</strong>
      ${text ? `<span class="st-text">${esc(text)}</span>` : ''}
      <em>Read the story <span aria-hidden="true">→</span></em>
    </a>`;
  }

  // A phone strip: dots follow the swipe; the hint goes after the first one.
  function initStrip(strip) {
    const dots = strip.parentElement.querySelectorAll('.pdots span');
    strip.addEventListener('scroll', () => {
      strip.classList.add('swiped');
      const kids = [...strip.children];
      const x = strip.scrollLeft;
      let at = 0;
      kids.forEach((k, i) => { if (k.offsetLeft - kids[0].offsetLeft <= x + strip.clientWidth / 2) at = i; });
      if (x >= strip.scrollWidth - strip.clientWidth - 4) at = kids.length - 1;
      dots.forEach((d, i) => d.classList.toggle('on', i === at));
    }, { passive: true });
  }

  // Phones: a project opened from its story card, as a page over the feed.
  // A piece's own page (from the index, the carousel, or a phone's story
  // card): its title, then what a studio reads first (role, client, brief),
  // then every picture, then the rest of the story.
  function openProject(p) {
    sheet.classList.remove('is-writing');
    sheet.classList.add('is-project');
    document.querySelector('.about-link').removeAttribute('aria-current');
    const isTool = p.type === 'tool';
    const client = p.showClient ? String(p.client || '').trim() : '';
    const facts = [['Role', p.role], ['Client', client], ['Brief', p.problem]]
      .filter(([, v]) => String(v || '').trim());
    const rest = { ...p, role: '', client: '', problem: '', showClient: false };
    slot('sheet-title').innerHTML = `<b>${esc(p.title)}</b>${p.year ? ` · ${esc(p.year)}` : ''}`;
    slot('sheet-body').innerHTML = `<div class="proj-page">
      <header class="pp-head">
        <h2 class="pp-title">${esc(p.title)}</h2>
        ${p.tags.length ? `<p class="pp-meta">${esc(p.tags.join(', '))}${p.year ? ` · ${esc(p.year)}` : ''}</p>` : ''}
        ${facts.length ? `<div class="case-grid pp-facts">${facts.map(([k, v]) => `<div class="cg-row"><span class="cg-k">${k}</span><div class="cg-v">${paras(v)}</div></div>`).join('')}</div>` : ''}
        ${p.live || p.repo ? tryLinks(p, 'try-line') : ''}
      </header>
      <div class="pp-media">${p.media.map((m, i) => frame(m, i < 2)).join('')}</div>
      <div class="sheet-text"><div>
        ${p.summary && !String(p.body || '').trim().startsWith(`# ${p.summary.trim()}`) ? `<p class="lead">${esc(p.summary)}</p>` : ''}
        <div class="prose">${p.type === 'image' ? paras(p.body) : prose(p.body)}</div>
        ${caseBlock(rest)}
        ${isTool && p.process ? `<h2 class="sub">How it was made</h2><div class="prose">${prose(p.process)}</div>` : ''}
        ${credits(p.credits)}
      </div></div>
    </div>`;
    document.title = `${p.title} — Ecem Öztürk`;
    if (!sheet.open) sheet.showModal();
    sheet.scrollTop = 0;
    watchVideos(slot('sheet-body'));
  }

  // The pieces shown before a project is opened. Chosen per image in the
  // studio ("In feed"); until any is chosen, the first three.
  function feedMedia(p) {
    if (!p.media.some((m) => typeof m.feed === 'boolean')) return p.media.slice(0, 3);
    const chosen = p.media.filter((m) => m.feed);
    return chosen.length ? chosen : p.media.slice(0, 1);
  }

  // Everything a project shows once opened: the pieces not already in the
  // feed, its text and credits, and for a tool a way to try it.
  // A row of pieces that slides sideways, with arrows (see slide()).
  const carousel = (list, eager = false, auto = 0) => `<div class="carousel"${auto ? ` data-auto="${auto}"` : ''}>
      <div class="frames more-frames">${list.map((m, i) => frame(m, eager && i < 2).replace('style="', `style="--i:${i};`)).join('')}</div>
      <button type="button" class="car-prev" aria-label="Previous images">←</button>
      <button type="button" class="car-next" aria-label="More images">→</button>
    </div>`;

  // Arrows show only where there is somewhere to go.
  function initCarousel(car) {
    const strip = car.querySelector('.more-frames');
    const sync = () => {
      const end = strip.scrollWidth - strip.clientWidth;
      car.classList.toggle('at-start', strip.scrollLeft <= 4);
      car.classList.toggle('at-end', strip.scrollLeft >= end - 4);
    };
    strip.addEventListener('scroll', sync, { passive: true });
    window.addEventListener('resize', sync);
    strip.querySelectorAll('img').forEach((im) => im.addEventListener('load', sync));
    sync();

    // A gallery set to move on its own: one image every N seconds, only
    // while it is on screen, pausing while a pointer rests on it or a finger
    // has just touched it. Never for someone who asked for less motion.
    const secs = Number(car.dataset.auto);
    if (!secs || TOUCH.matches || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let visible = false, held = false, resume;
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; }, { threshold: 0.4 }).observe(car);
    car.addEventListener('mouseenter', () => { held = true; });
    car.addEventListener('mouseleave', () => { held = false; });
    strip.addEventListener('touchstart', () => { held = true; clearTimeout(resume); }, { passive: true });
    strip.addEventListener('touchend', () => { resume = setTimeout(() => { held = false; }, 4000); }, { passive: true });
    setInterval(() => {
      if (visible && !held && !document.hidden && car.isConnected && !lightbox.open) slide(car, 1, true);
    }, secs * 1000);
  }

  // Every case in the same order: Role, Client, Problem, Idea, Execution,
  // Result; then the headlines and taglines written for it. Set in the
  // studio; empty ones are left out. The client shows only when ticked.
  const CASE_ROWS = [['role', 'Role'], ['client', 'Client'], ['problem', 'Problem'], ['idea', 'Idea'], ['execution', 'Execution'], ['result', 'Result']];
  function caseBlock(p) {
    const val = (k) => String((k === 'client' ? (p.showClient ? p.client : '') : p[k]) || '').trim();
    const rows = CASE_ROWS.filter(([k]) => val(k));
    const copy = String(p.copy || '').split('\n').map((t) => t.trim()).filter(Boolean);
    if (!rows.length && !copy.length) return '';
    return `${rows.length ? `<div class="case-grid">${rows.map(([k, label]) => `<div class="cg-row"><span class="cg-k">${label}</span><div class="cg-v">${paras(val(k))}</div></div>`).join('')}</div>` : ''}
      ${copy.length ? `<div class="case-copy"><span class="cg-k">Headlines &amp; taglines</span>${copy.map((c) => `<p class="cc-line">${esc(c)}</p>`).join('')}</div>` : ''}`;
  }

  function detailsHtml(p) {
    // A Works post's note, folded under its caption.
    if (p.type === 'image') return `<div class="note prose">${paras(p.body)}</div>`;
    const isTool = p.type === 'tool';
    const shown = new Set(feedMedia(p));
    const extra = p.media.filter((m) => !shown.has(m));
    return `
      ${extra.length ? carousel(extra) : ''}
      <div class="sheet-text">
        <div>
          ${p.summary ? `<p class="lead">${esc(p.summary)}</p>` : ''}
          <div class="prose">${prose(p.body)}</div>
          ${caseBlock(p)}
          ${isTool && p.process ? `<h2 class="sub">How it was made</h2><div class="prose">${prose(p.process)}</div>` : ''}
        </div>
        <div>
          ${p.tags.length ? `<dl><dt>${isTool ? 'What it does' : 'Disciplines'}</dt><dd>${esc(p.tags.join(', '))}</dd></dl>` : ''}
          ${credits(p.credits)}
        </div>
      </div>
      <button type="button" class="fold" data-toggle="${esc(p.slug)}">Close <span aria-hidden="true">↑</span></button>`;
  }

  // The opened project's extra images: one row that slides, image by image.
  function slide(car, dir, wrap = false) {
    const strip = car.querySelector('.more-frames');
    const x = strip.scrollLeft;
    // Moving on its own: from the end, glide back to the start.
    if (wrap && dir > 0 && x >= strip.scrollWidth - strip.clientWidth - 4) {
      strip.scrollTo({ left: 0, behavior: 'smooth' });
      return;
    }
    const lefts = [...strip.children].map((f) => f.offsetLeft - strip.firstElementChild.offsetLeft);
    const to = dir > 0 ? lefts.find((l) => l > x + 4) : [...lefts].reverse().find((l) => l < x - 4);
    strip.scrollTo({ left: to === undefined ? (dir > 0 ? strip.scrollWidth : 0) : to, behavior: 'smooth' });
  }

  // Touch screens (phones, tablets): no pointer that hovers, a finger.
  const TOUCH = matchMedia('(hover: none) and (pointer: coarse)');

  // fromTap: opened or closed by the visitor's tap (not by the address).
  function setOpen(slug, open, { scroll = false, fromTap = false } = {}) {
    const p = posts.find((q) => q.slug === slug);
    if (!p) return;
    // A tool is not in the "All" feed; opening one (from a
    // link) switches to Tools first so there is something to unfold.
    if (!document.getElementById(`p-${slug}`) && p.type === 'tool') { filter = 'tool'; render(); }
    const item = document.getElementById(`p-${slug}`);
    if (!item) return;
    const inner = item.querySelector('.details-inner');
    if (open && !inner.childElementCount) {
      inner.innerHTML = detailsHtml(p);
      inner.querySelectorAll('.carousel').forEach(initCarousel);
    }
    item.classList.toggle('is-open', open);
    item.querySelectorAll('[aria-expanded]').forEach((a) => a.setAttribute('aria-expanded', String(open)));
    // The address follows what is open, so it can be copied and shared. A
    // tap that opens a project adds one step to the back button, so Back
    // folds it again instead of leaving the site; closing it by tap takes
    // that step back out.
    const want = open ? `#/${slug}` : '';
    if (fromTap && open && location.hash !== want) {
      history.pushState({ opened: slug }, '', location.pathname + location.search + want);
    } else if (fromTap && !open && history.state && history.state.opened === slug) {
      history.back();
    } else if (fromTap && location.hash !== want) {
      history.replaceState(null, '', location.pathname + location.search + want);
    }
    // Folding a long project away from below: bring its top back into view.
    if (scroll || (!open && item.getBoundingClientRect().top < 0)) {
      item.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (open) {
      // Opened from low on the screen: glide up with it, so the unfolding is
      // seen rather than happening below the fold.
      const cap = item.querySelector('.caption').getBoundingClientRect();
      const aim = innerHeight * 0.3;
      if (cap.top > aim) window.scrollBy({ top: cap.top - aim, behavior: 'smooth' });
    }
  }

  /* ── Full size ─────────────────────────────────────────────────────── */

  const lightbox = $('#lightbox');

  // A gallery of every image and video in the piece (the feed's and, once
  // opened, the rest), stepped through with the arrows, the arrow keys or a
  // swipe. A click or tap outside the image (or Escape) puts the page back.
  let gallery = [];
  let at = 0;

  function showFull(frameEl) {
    const isMedia = (f) => f.querySelector('img, video');
    if (!isMedia(frameEl)) return false;       // embeds play where they are
    const item = frameEl.closest('.item');
    gallery = [...(item || frameEl).querySelectorAll('.frame')].filter(isMedia);
    at = Math.max(0, gallery.indexOf(frameEl));
    lightbox.innerHTML = `<div class="lb-stage"></div>${gallery.length > 1 ? `
      <button type="button" class="lb-prev" aria-label="Previous">←</button>
      <button type="button" class="lb-next" aria-label="Next">→</button>
      <p class="lb-count"></p>` : ''}`;
    showAt(at);
    lightbox.showModal();
    lightbox.focus();   // not the ← button, so no ring shows on it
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
  let swiped = false;   // a swipe is not also a tap that closes
  lightbox.addEventListener('touchstart', (e) => { touchX = e.touches[0].clientX; }, { passive: true });
  lightbox.addEventListener('touchend', (e) => {
    if (touchX === null || gallery.length < 2) return;
    const dx = e.changedTouches[0].clientX - touchX;
    touchX = null;
    if (Math.abs(dx) > 40) { swiped = true; showAt(at + (dx < 0 ? 1 : -1)); }
  });
  lightbox.addEventListener('close', () => { lightbox.innerHTML = ''; gallery = []; });

  slot('feed').addEventListener('click', (e) => {
    // A tap on an image shows it full size (and does not open or close its
    // project — the caption does that).
    const pm = e.target.closest('.note-pm');
    if (pm) {
      const on = pm.closest('.frame').classList.toggle('note-open');
      pm.setAttribute('aria-expanded', String(on));
      pm.setAttribute('aria-label', on ? 'Hide the note' : 'Show the note');
      return;
    }
    if (e.target.closest('.note-over')) return;   // reading the note, not opening the image
    const step = e.target.closest('.car-prev, .car-next');
    if (step) { slide(step.closest('.carousel'), step.classList.contains('car-next') ? 1 : -1); return; }
    const f = e.target.closest('.frame');
    // On touch screens a tap on a picture does nothing: images already fill
    // the phone's width, and the full-size view only got in the way.
    if (f && !TOUCH.matches && showFull(f)) { e.preventDefault(); return; }
    const n = e.target.closest('.note-toggle');
    if (n) {
      const item = n.closest('.item');
      n.setAttribute('aria-expanded', String(item.classList.toggle('is-open')));
      return;
    }
    const t = e.target.closest('[data-toggle]');
    if (!t) return;
    e.preventDefault();
    const item = document.getElementById(`p-${t.dataset.toggle}`);
    setOpen(t.dataset.toggle, !item.classList.contains('is-open'), { fromTap: true });
  });

  // The one control that opens and closes a project or a folded note: a
  // full-width bar, "Read more" in italics over a solid line.
  function moreBar(cls, controls, slug, label = 'Read more') {
    return `<button type="button" class="more-bar ${cls}" ${slug ? `data-toggle="${slug}"` : ''} aria-expanded="false" aria-controls="${controls}">
      <span class="when-closed">${esc(label)}</span><span class="when-open">Close</span><span class="arrow" aria-hidden="true">↓</span>
    </button>`;
  }

  // "Try it ↗" and "Source ↗" for a tool, as a caption line or as buttons.
  function tryLinks(p, cls, tag = 'p') {
    const links = [
      p.live ? `<a href="${esc(/^(https?:|\/)/.test(p.live) ? p.live : '/' + p.live)}" target="_blank" rel="noopener">Try it ↗</a>` : '',
      p.repo ? `<a href="${esc(p.repo)}" target="_blank" rel="noopener">Source ↗</a>` : '',
    ].filter(Boolean);
    return links.length ? `<${tag} class="${cls}">${links.join('')}</${tag}>` : '';
  }

  /* ── Writing and About, opened over the page ──────────────────────── */

  const sheet = $('#sheet');

  // Substack's HTML is her own writing, but it arrives with subscribe
  // buttons, scripts and inline styles meant for Substack's page. Keep the
  // words and pictures; drop the rest.
  function cleanSubstack(html) {
    const doc = new DOMParser().parseFromString(html || '', 'text/html');
    doc.querySelectorAll('script, style, form, button, iframe, .subscription-widget-wrap, .button-wrapper, .subscribe-widget')
      .forEach((n) => n.remove());
    doc.querySelectorAll('*').forEach((n) => {
      [...n.attributes].forEach((a) => { if (/^on|^style$|^class$/.test(a.name)) n.removeAttribute(a.name); });
    });
    doc.querySelectorAll('a').forEach((a) => { a.target = '_blank'; a.rel = 'noopener'; });
    doc.querySelectorAll('img').forEach((img) => { img.loading = 'lazy'; img.removeAttribute('width'); img.removeAttribute('height'); });
    return doc.body.innerHTML;
  }

  function openSheet(p) {
    sheet.classList.remove('is-project');
    sheet.classList.toggle('is-writing', p.type === 'writing');
    document.querySelector('.about-link').removeAttribute('aria-current');
    let title, body;

    if (p.type === 'writing') {
      title = `<b>${esc(p.title)}</b>${p.date ? ` · ${esc(fmtDate(p.date))}` : ''}`;
      body = `<div class="sheet-text"><div>
        <h2>${esc(p.title)}</h2>
        <div class="prose">${p.fromSubstack ? cleanSubstack(p.html) : prose(p.body)}</div>
        ${p.url ? `<p><a href="${esc(p.url)}" target="_blank" rel="noopener" class="more">Originally on Substack ↗</a></p>` : ''}
      </div></div>`;
    }

    slot('sheet-title').innerHTML = title;
    slot('sheet-body').innerHTML = body;

    document.title = `${p.title} — Ecem Öztürk`;
    if (!sheet.open) sheet.showModal();
    sheet.scrollTop = 0;
  }

  // The About page's two lists, side by side: one item per line in the studio.
  function lists(cols) {
    const items = (t) => String(t || '').split('\n').map((l) => l.trim()).filter(Boolean);
    const shown = cols.filter(([, t]) => items(t).length);
    if (!shown.length) return '';
    return `<div class="about-lists">${shown.map(([label, t]) => `<div>
        <p class="label">${esc(label)}</p>
        <ul>${items(t).map((i) => `<li>${esc(i)}</li>`).join('')}</ul>
      </div>`).join('')}</div>`;
  }

  function openAbout() {
    const pic = site.portrait;
    sheet.classList.remove('is-writing');
    sheet.classList.add('is-about');
    slot('sheet-title').innerHTML = `<b>About</b>`;
    slot('sheet-body').innerHTML = `<div class="about">
      ${pic ? `<figure class="portrait" style="aspect-ratio:${pic.w}/${pic.h}" title="">
        <img class="bw" src="${esc(src(pic.bw))}" alt="${esc(pic.alt || site.name || '')}" width="${pic.w}" height="${pic.h}">
        <img class="color" src="${esc(src(pic.color))}" alt="" aria-hidden="true" loading="lazy">
      </figure>` : ''}
      <div class="about-text">
        <div class="lead" style="${px(site.aboutHeroSize, 10, 120) ? `--hero:${px(site.aboutHeroSize, 10, 120)}` : ''}">${paras(site.aboutHero || site.bio)}</div>
        ${site.about ? `<div class="prose" style="${px(site.aboutSize, 10, 60) ? `--body:${px(site.aboutSize, 10, 60)}` : ''}">${paras(site.about)}</div>` : ''}
        ${lists([['Tools', site.aboutTools], ['Capabilities', site.aboutCapabilities]])}
        <dl>
          ${site.email ? `<dt>Contact</dt><dd><a href="mailto:${esc(site.email)}">${esc(site.email)}</a></dd>` : ''}
          ${site.instagram ? `<dt>Instagram</dt><dd><a href="${esc(igUrl(site.instagram))}" target="_blank" rel="noopener">${esc(igName(site.instagram))} ↗</a></dd>` : ''}
          <dt>Newsletter</dt><dd><a href="${esc((site.substack && site.substack.url) || 'https://luckbug.substack.com')}" target="_blank" rel="noopener">luck bug, on Substack ↗</a></dd>
          <dt>CV</dt><dd><a href="/cv/">View or download</a></dd>
        </dl>
      </div>
    </div>`;
    const fig = slot('sheet-body').querySelector('.portrait');
    if (fig) fig.addEventListener('click', () => fig.classList.toggle('is-color'));
    document.title = `About — ${site.name || 'Ecem Öztürk'}`;
    document.querySelector('.about-link').setAttribute('aria-current', 'page');
    document.querySelector('[data-work]').removeAttribute('aria-current');
    if (!sheet.open) sheet.showModal();
    sheet.scrollTop = 0;
  }

  // On About, as on the CV page, everything that is not a link or the
  // portrait is a way back. Selecting text or ending a drag doesn't count.
  let downX = 0, downY = 0;
  sheet.addEventListener('pointerdown', (e) => { downX = e.clientX; downY = e.clientY; }, { passive: true });
  sheet.addEventListener('click', (e) => {
    if (!sheet.classList.contains('is-about')) return;
    if (e.target.closest('a, button, input, .portrait')) return;
    const sel = window.getSelection();
    if (sel && sel.toString().trim()) return;
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 8) return;
    closeSheet();
  });

  function closeSheet() {
    sheet.classList.remove('is-about');
    const about = document.querySelector('.about-link');
    if (about) about.removeAttribute('aria-current');
    document.querySelector('[data-work]').setAttribute('aria-current', 'page');
    if (sheet.open) sheet.close();
    document.title = 'Ecem Öztürk — designer and art director, Toronto';
  }

  // Closing About (or a piece of writing) takes its address back out: if it
  // was reached from within the site, step back; if the page was opened on
  // it, just clear it. Either way Back doesn't bring it up again.
  let sheetFromNav = false;
  sheet.addEventListener('close', () => {
    if (location.hash.length <= 2) return;
    if (sheetFromNav) history.back();
    else history.replaceState(null, '', location.pathname + location.search);
  });
  $('[data-close]', sheet).addEventListener('click', closeSheet);

  /* ── Routing: #/slug and #/w/slug ─────────────────────────────────── */

  // fromNav: the address changed while on the site (a link, Back, Forward).
  function route(fromNav = false) {
    sheetFromNav = fromNav;
    const h = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
    if (!h) {
      // Back to the plain feed: fold whatever is open.
      document.querySelectorAll('.feed .item.is-open').forEach((it) => setOpen(it.id.slice(2), false));
      return closeSheet();
    }
    if (h === 'about') return openAbout();
    if (h.startsWith('w/')) {
      const p = writingIndex.find((q) => q.slug === h.slice(2)) || posts.find((q) => q.type === 'writing' && q.slug === h.slice(2));
      return p ? openSheet(p) : closeSheet();
    }
    const p = posts.find((q) => q.slug === h);
    if (!p) return closeSheet();
    if (PHONE && (p.type === 'project' || p.type === 'tool')) return openProject(p);
    // From the index or the carousel, any piece opens as its own page.
    if (view !== 'feed') return openProject(p);
    if (p.type === 'project' || p.type === 'tool' || (p.type === 'image' && p.media.length > 1 && (p.body || '').trim())) { closeSheet(); return setOpen(p.slug, true, { scroll: true }); }
    // A standalone image has nothing more to open: bring it into view.
    closeSheet();
    const el = document.getElementById(`p-${p.slug}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
    }
  }

  window.addEventListener('hashchange', () => route(true));

  // The menu jumps to a part of the page (everything is on the one page).
  document.querySelectorAll('[data-jump]').forEach((b) => b.addEventListener('click', () => {
    if (view === 'carousel') { const i = cv.sections[b.dataset.jump]; if (i != null) goTo(i); return; }
    const el = document.getElementById(`s-${b.dataset.jump}`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
  // "Work" is the page itself: close whatever is open, back to the top.
  document.querySelectorAll('[data-work]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    if (location.hash.length > 1) location.hash = '';
    if (view === 'carousel') goTo(0);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }));
  document.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => {
    filter = b.dataset.filter;
    render();
    window.scrollTo({ top: 0 });
  }));

  /* ── The carousel ─────────────────────────────────────────────────────
     The other view of the work: one row of cards to drag, scroll or arrow
     through. What the visitor moves runs at the full frame rate (the cards
     follow the hand); what reacts to it runs in steps, drawn by hand:
       · each card's torn edge redraws at 12 fps, only while the row moves,
         and holds still once it stops;
       · the label under the middle card changes at 8 fps, cut in, never faded.
     A click on the middle card opens it; on another card, brings it in. */
  const VIEW_KEY = 'ecem.world:view';
  const CAROUSEL = false;   // switched off for now (December 2026)
  let view = 'grid';
  try { const v = localStorage.getItem(VIEW_KEY); if ((CAROUSEL && v === 'carousel') || v === 'feed') view = v; } catch (e) {}
  const STILL = matchMedia('(prefers-reduced-motion: reduce)');
  const cv = { cards: [], items: [], pos: 0, target: 0, vel: 0, dragging: false, moved: 0, at: -1, sections: {} };

  function carouselItems() {
    const sectionOf = (p) => p.section || (p.type === 'project' ? 'selected' : 'lab');
    const out = [];
    SECTIONS.forEach(([key]) => {
      const list = key === 'writing' ? writingIndex : posts.filter((p) => p.type !== 'writing' && sectionOf(p) === key);
      if (list.length) cv.sections[key] = out.length;
      list.forEach((p) => out.push(p));
    });
    return out;
  }

  // A card's face: the first piece shown in the feed, or a writing cover.
  function cardFace(p, i) {
    if (p.type === 'writing') {
      return p.image
        ? { r: 4 / 3, html: `<img src="${esc(coverSrc(p.image))}" alt="" draggable="false" loading="${i < 4 ? 'eager' : 'lazy'}">` }
        : { r: 3 / 4, html: `<div class="cv-paper"><small>Writing</small><strong>${esc(p.title)}</strong></div>` };
    }
    const m = (p.type === 'project' || p.type === 'tool' ? feedMedia(p) : p.media)[0];
    if (!m) return { r: 3 / 4, html: `<div class="cv-paper"><strong>${esc(p.title)}</strong></div>` };
    const r = m.w && m.h ? m.w / m.h : 1;
    if (m.type === 'video') {
      return { r, video: true, html: `<video data-src="${esc(src(m.src))}" ${m.poster ? `poster="${esc(src(m.poster))}"` : ''} muted loop playsinline preload="none" disablepictureinpicture aria-hidden="true"></video>` };
    }
    if (m.type !== 'image' && m.poster) return { r, html: `<img src="${esc(src(m.poster))}" alt="" draggable="false">` };
    if (m.type === 'html' || m.type === 'embed') return { r: 3 / 4, html: `<div class="cv-paper"><small>${p.type === 'tool' ? 'Tool' : 'Project'}</small><strong>${esc(p.title)}</strong></div>` };
    return { r, html: `<img src="${esc(src(m.src))}" alt="" draggable="false" loading="${i < 4 ? 'eager' : 'lazy'}" decoding="async">` };
  }

  function renderCarousel() {
    const root = slot('cview');
    const track = root.querySelector('.cv-track');
    cv.sections = {};
    cv.items = carouselItems();
    track.innerHTML = cv.items.map((p, i) => {
      const f = cardFace(p, i);
      return `<a class="cv-card" ${linkFor(p)} data-i="${i}" style="--r:${Math.min(1.8, Math.max(0.56, f.r)).toFixed(4)}" aria-label="${esc(p.title)}" draggable="false">${f.html}</a>`;
    }).join('');
    cv.cards = [...track.children];
    cv.cards.forEach((c) => { c.dataset.seed = Math.random().toFixed(4); tear(c, true); });
    layoutCarousel();
    cv.at = -1;
  }

  // Where each card sits along the row (its centre), from its height.
  function layoutCarousel() {
    const root = slot('cview');
    if (root.hidden) return;
    const h = root.querySelector('.cv-track').clientHeight;
    const maxW = root.clientWidth * 0.78;   // never wider than most of the screen
    let x = 0;
    cv.centres = cv.cards.map((c) => {
      const r = Number(c.style.getPropertyValue('--r'));
      const w = Math.min(h * r, maxW);
      c.style.width = w + 'px';
      c.style.height = w / r + 'px';
      c.style.top = (h - w / r) / 2 + 'px';
      const centre = x + w / 2;
      x += w + Math.max(28, h * 0.09);
      return centre;
    });
    cv.pos = cv.target = cv.centres[Math.max(0, cv.at)] || 0;
  }

  // A torn edge: the card's outline, each side broken into a few uneven
  // steps, cut fresh at every call.
  function tear(card, calm) {
    const j = calm ? 0.6 : 1.6;          // how far an edge wanders, in %
    const pts = [];
    const side = (n, f) => { for (let k = 0; k < n; k++) pts.push(f(k / n)); };
    const r = () => (Math.random() * j).toFixed(2);
    side(5, (t) => `${(t * 100).toFixed(2)}% ${r()}%`);
    side(5, (t) => `${100 - r()}% ${(t * 100).toFixed(2)}%`);
    side(5, (t) => `${(100 - t * 100).toFixed(2)}% ${100 - r()}%`);
    side(5, (t) => `${r()}% ${(100 - t * 100).toFixed(2)}%`);
    card.style.clipPath = `polygon(${pts.join(',')})`;
  }

  function nearest(pos) {
    let best = 0;
    (cv.centres || []).forEach((c, i) => { if (Math.abs(c - pos) < Math.abs(cv.centres[best] - pos)) best = i; });
    return best;
  }
  function goTo(i) { cv.target = cv.centres[Math.max(0, Math.min(cv.cards.length - 1, i))]; }

  let lastTear = 0; let lastStep = 0; let snapTimer = 0;
  function tick(now) {
    const root = slot('cview');
    if (!root.hidden && cv.cards.length) {
      // Full frame rate: the row itself.
      if (!cv.dragging) cv.pos += (cv.target - cv.pos) * (STILL.matches ? 1 : 0.14);
      const moving = cv.dragging || Math.abs(cv.target - cv.pos) > 0.5;
      const mid = root.clientWidth / 2;
      cv.cards.forEach((c, i) => {
        const x = cv.centres[i] - cv.pos;
        if (Math.abs(x) > root.clientWidth) { c.style.visibility = 'hidden'; return; }
        c.style.visibility = '';
        c.style.transform = `translate(${(mid + x).toFixed(1)}px, 0) translateX(-50%)`;
      });
      // 12 fps, only while moving: the torn edges.
      if (moving && !STILL.matches && now - lastTear > 1000 / 12) {
        lastTear = now;
        cv.cards.forEach((c) => { if (c.style.visibility !== 'hidden') tear(c, false); });
      }
      // 8 fps: the label (which cuts, never fades).
      if (now - lastStep > 1000 / 8) {
        lastStep = now;
        const i = nearest(cv.pos);
        const card = cv.cards[i];
        const box = card.getBoundingClientRect();
        const rb = root.getBoundingClientRect();
        if (i !== cv.at) {
          if (cv.at >= 0 && cv.cards[cv.at]) cv.cards[cv.at].classList.remove('is-mid');
          card.classList.add('is-mid');
          cv.at = i;
          const p = cv.items[i];
          const label = root.querySelector('.cv-label');
          const kind = p.type === 'writing' ? 'Writing' : (p.year || '');
          label.innerHTML = `<span>${esc(p.title)}</span><span>→ ${String(i + 1).padStart(3, '0')}<i>/${String(cv.cards.length).padStart(3, '0')}${kind ? ` · ${esc(kind)}` : ''}</i></span>`;
          label.style.top = box.bottom - rb.top + 26 + 'px';
          // Only the videos near the middle play.
          cv.cards.forEach((c, k) => {
            const v = c.querySelector('video'); if (!v) return;
            if (Math.abs(k - i) <= 1) { if (v.dataset.src) { v.src = v.dataset.src; v.removeAttribute('data-src'); } const go = v.play(); if (go && go.catch) go.catch(() => {}); }
            else if (!v.paused) v.pause();
          });
        } else if (!moving) {
          slot('cview').querySelector('.cv-label').style.top = box.bottom - rb.top + 26 + 'px';
        }
      }
    }
    requestAnimationFrame(tick);
  }

  function initCarouselView() {
    const root = slot('cview');
    const track = root.querySelector('.cv-track');
    let startX = 0; let startPos = 0; let lastX = 0; let lastT = 0;
    // Pointer moves are followed on the window (not captured), so a click
    // still lands on the card under it.
    track.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      cv.dragging = true; cv.moved = 0; cv.vel = 0;
      startX = lastX = e.clientX; startPos = cv.pos; lastT = e.timeStamp;
      root.classList.add('grabbing');
    });
    addEventListener('pointermove', (e) => {
      if (!cv.dragging) return;
      cv.moved = Math.max(cv.moved, Math.abs(e.clientX - startX));
      cv.pos = startPos - (e.clientX - startX);
      const dt = Math.max(1, e.timeStamp - lastT);
      cv.vel = (lastX - e.clientX) / dt;
      lastX = e.clientX; lastT = e.timeStamp;
    });
    const end = () => {
      if (!cv.dragging) return;
      cv.dragging = false;
      root.classList.remove('grabbing');
      cv.target = cv.centres[nearest(cv.pos + cv.vel * 220)];
    };
    addEventListener('pointerup', end);
    addEventListener('pointercancel', end);
    // A drag is not a click; a click on a side card brings it in.
    track.addEventListener('click', (e) => {
      const card = e.target.closest('.cv-card');
      if (!card) return;
      if (cv.moved > 6) { e.preventDefault(); return; }
      const i = Number(card.dataset.i);
      if (i !== cv.at) { e.preventDefault(); goTo(i); }
    });
    root.addEventListener('wheel', (e) => {
      e.preventDefault();
      cv.target += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      cv.target = Math.max(cv.centres[0], Math.min(cv.centres[cv.centres.length - 1], cv.target));
      clearTimeout(snapTimer);
      snapTimer = setTimeout(() => goTo(nearest(cv.target)), 140);
    }, { passive: false });
    document.addEventListener('keydown', (e) => {
      if (root.hidden || sheet.open || /input|textarea/i.test(e.target.tagName)) return;
      if (e.key === 'ArrowRight') { goTo(nearest(cv.target) + 1); e.preventDefault(); }
      if (e.key === 'ArrowLeft') { goTo(nearest(cv.target) - 1); e.preventDefault(); }
    });
    addEventListener('resize', () => { layoutCarousel(); cv.at = -1; });
    document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
    requestAnimationFrame(tick);
  }

  function setView(v) {
    view = v;
    try { localStorage.setItem(VIEW_KEY, v); } catch (e) {}
    const on = v === 'carousel';
    document.documentElement.classList.toggle('view-carousel', on);
    slot('cview').hidden = !on;
    slot('feed').hidden = v !== 'feed';
    slot('gview').hidden = v !== 'grid';
    document.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === v)));
    if (on && CAROUSEL) { layoutCarousel(); cv.at = -1; }
    window.scrollTo({ top: 0 });
  }

  /* ── The index ────────────────────────────────────────────────────────
     The first view: the four parts, each a grid of thumbnails with a title
     and one line under it; a click opens the piece's own page. */
  // A looping video for an index tile; phones get the lighter copy.
  function tileVideo(m) {
    const full = src(m.src);
    const light = PHONE && /\.(mp4|m4v|mov)$/i.test(m.src) && !/^https?:/.test(m.src) ? full.replace(/\.(mp4|m4v|mov)$/i, '-phone.mp4') : full;
    return `<video data-src="${esc(light)}" ${m.poster ? `poster="${esc(src(m.poster))}"` : ''} muted loop playsinline autoplay preload="none" disablepictureinpicture aria-hidden="true"
      ${light !== full ? `onerror="if(this.getAttribute('src')&&!this.dataset.full){this.dataset.full=1;this.src='${esc(full)}'}"` : ''}></video>`;
  }

  // The picture that stands for a project: the one marked as cover, else the
  // first one in the feed.
  const coverOf = (p) => (p.media || []).find((x) => x.cover) || (p.type === 'project' || p.type === 'tool' ? feedMedia(p) : p.media || [])[0];

  function thumbHtml(p, i) {
    let face = '';
    let first = null;
    if (p.type === 'writing') {
      face = p.image ? `<img src="${esc(coverSrc(p.image))}" alt="" loading="lazy">` : `<span class="g-paper">${esc(p.title)}</span>`;
    } else {
      const m = coverOf(p);
      first = m || null;
      if (m && m.type === 'video') {
        face = tileVideo(m);
      } else if (m && m.type === 'image') {
        face = `<img src="${esc(src(m.src))}" alt="" ${i < 6 ? '' : 'loading="lazy"'} decoding="async">`;
      } else if (m && m.poster) {
        face = `<img src="${esc(src(m.poster))}" alt="" loading="lazy">`;
      } else {
        face = `<span class="g-paper">${esc(p.title)}</span>`;
      }
    }
    const line = p.type === 'writing'
      ? [p.fromSubstack ? 'Substack' : 'Writing', p.date ? fmtDate(p.date) : ''].filter(Boolean).join(' · ')
      : [(p.tags || []).slice(0, 2).join(', '), p.year].filter(Boolean).join(' · ');
    // The idea, right under the picture: the one-line summary, or else the
    // first sentence of the case study's Idea.
    const firstSentence = (t) => (String(t || '').trim().split('\n')[0].match(/^.*?[.!?](?=\s|$)/) || [String(t || '').trim().split('\n')[0]])[0];
    const idea = p.type === 'writing' ? '' : String(p.summary || '').trim() || firstSentence(p.idea);
    // Every tile takes the shape of what was uploaded, so nothing is cropped.
    const r = first && first.w && first.h ? first.w / first.h : 1;
    const big = p.indexLarge && first && first.w && first.h;
    return `<a class="g-item${big ? ' is-large' : ''}" ${linkFor(p)} style="--r:${r.toFixed(4)}">
      <span class="g-thumb">${face}</span>
      <span class="g-title">${esc(p.title)}${badge(p)}</span>
      ${idea ? `<span class="g-idea"><mark>${esc(idea)}</mark></span>` : ''}
      ${line ? `<span class="g-line">${esc(line)}</span>` : ''}
    </a>`;
  }

  // A single image or video from a project, given its own tile on the index.
  function artHtml(p, m) {
    const face = m.type === 'video'
      ? tileVideo(m)
      : `<img src="${esc(src(m.src))}" alt="" loading="lazy" decoding="async">`;
    const r = m.w && m.h ? m.w / m.h : 1;
    return `<a class="g-item g-art" ${linkFor(p)} style="--r:${r.toFixed(4)}">
      <span class="g-thumb">${face}</span>
      <span class="g-title">${esc(m.alt || p.title)}</span>
      ${m.alt ? `<span class="g-line">${esc(p.title)}</span>` : ''}
    </a>`;
  }

  function renderIndex() {
    const sectionOf = (p) => p.section || (p.type === 'project' ? 'selected' : 'lab');
    let n = 0;
    slot('gview').innerHTML = SECTIONS.map(([key, label]) => {
      const list = key === 'writing' ? writingIndex : posts.filter((p) => p.type !== 'writing' && sectionOf(p) === key);
      if (!list.length) return '';
      return `<section class="gsec" aria-labelledby="g-${key}">
        <h2 class="fsec-h" id="g-${key}">${esc(label)}</h2>
        <div class="g-grid">${list.map((p) => thumbHtml(p, n++)
          + (p.media || []).filter((m) => m.index && m !== coverOf(p) && (m.type === 'image' || m.type === 'video')).map((m) => artHtml(p, m)).join('')).join('')}</div>
      </section>`;
    }).join('');
    watchVideos(slot('gview'));
    slot('gview').querySelectorAll('.g-grid').forEach((g) => gridFit.observe(g));
  }

  /* The mosaic. Every size is worked out from the shapes around it:
     - ordinary tiles go in rows of 2–4 that share one picture height, and the
       height is chosen so the pictures fill the width exactly;
     - a large project becomes a block: the large picture on one side, the
       next 1–3 tiles stacked beside it, the column width solved so the stack
       ends exactly level with the large piece, captions included. Large
       pieces take turns on the left and the right.
     Captions are measured at the width they will have, so the levels hold. */
  function packGrid(g) {
    const W = g.clientWidth;
    if (!W) return;
    const items = [...g.querySelectorAll(':scope > .g-item')];
    const narrow = W < 700;
    const gx = narrow ? 10 : 20;                        // between pictures
    const gy = narrow ? 28 : 44;                        // between rows
    const target = narrow ? 210 : Math.min(380, Math.max(280, W / 3.2));   // a row's picture height
    const tall = innerHeight * 0.86;                     // no picture taller than the screen
    const ratio = (it) => parseFloat(it.style.getPropertyValue('--r')) || 1;
    const large = (it) => it.classList.contains('is-large');
    // The caption's height at a given width (the text wraps, so it depends on it).
    const cap = (it, w) => { it.style.width = `${w}px`; return it.offsetHeight - w / ratio(it); };
    const put = (it, x, y, w) => { it.style.width = `${w}px`; it.style.transform = `translate(${x}px, ${y}px)`; };

    let y = 0, i = 0, side = 0;
    while (i < items.length) {
      const hero = items[i];
      // A block: the large piece and a stack beside it.
      if (!narrow && large(hero) && i + 1 < items.length) {
        const R = ratio(hero);
        let best = null;
        for (let k = 1; k <= 3 && i + k < items.length; k += 1) {
          const stack = items.slice(i + 1, i + 1 + k);
          if (stack.some(large)) break;
          const S = stack.reduce((a, it) => a + 1 / ratio(it), 0);
          // Solve twice: captions depend on the widths they get.
          let w = W * 0.35, ch = 0, cs = 0;
          for (let pass = 0; pass < 3; pass += 1) {
            ch = cap(hero, W - w - gx);
            cs = stack.reduce((a, it) => a + cap(it, w), 0);
            w = ((W - gx) / R + ch - cs - (k - 1) * gy) / (S + 1 / R);
          }
          const hw = W - w - gx, hh = hw / R;
          if (w < W * 0.2 || w > W * 0.5) continue;
          const score = Math.abs(w / W - 0.36) + (hh > tall ? (hh - tall) / tall : 0) + (k === 1 ? 0.05 : 0);
          if (!best || score < best.score) best = { k, w, hw, stack, score };
        }
        if (best) {
          const left = side % 2 === 0;
          put(hero, left ? 0 : best.w + gx, y, best.hw);
          let sy = y;
          best.stack.forEach((it) => { put(it, left ? best.hw + gx : 0, sy, best.w); sy += it.offsetHeight + gy; });
          y = Math.max(y + hero.offsetHeight + gy, sy);
          i += 1 + best.k;
          side += 1;
          continue;
        }
      }
      // A row: as many tiles as make a picture height closest to the target.
      let bestRow = null;
      for (let m = 1; m <= (narrow ? 2 : 4) && i + m <= items.length; m += 1) {
        const row = items.slice(i, i + m);
        if (m > 1 && !narrow && row.slice(1).some(large)) break;   // a large one starts its own block
        const sum = row.reduce((a, it) => a + ratio(it), 0);
        const h = (W - (m - 1) * gx) / sum;
        // Look ahead: never leave one tile stranded at the end.
        const strands = !narrow && items.length - (i + m) === 1 && !large(items[items.length - 1]);
        const score = Math.abs(Math.log(h / target)) + (h > tall ? 1 : 0) + (strands ? 0.8 : 0);
        if (!bestRow || score < bestRow.score) bestRow = { row, h, score };
      }
      let { row, h } = bestRow;
      // A last tile on its own doesn't stretch to fill a whole row.
      const lastRow = i + row.length >= items.length;
      if (lastRow && row.length === 1 && h > target * 1.15) h = target * 1.15;
      if (h > tall) h = tall;
      let x = 0, rowH = 0;
      row.forEach((it) => {
        const w = h * ratio(it);
        put(it, x, y, w);
        x += w + gx;
        rowH = Math.max(rowH, it.offsetHeight);
      });
      y += rowH + gy;
      i += row.length;
    }
    g.style.height = `${Math.max(0, y - gy)}px`;
  }
  const packed = new WeakMap();
  const gridFit = new ResizeObserver((entries) => entries.forEach(({ target: g, contentRect }) => {
    if (packed.get(g) === contentRect.width) return;   // only when the width changes
    packed.set(g, contentRect.width);
    packGrid(g);
  }));
  if (document.fonts) document.fonts.ready.then(() => document.querySelectorAll('.g-grid').forEach(packGrid));

  function render() {
    renderPanel();
    renderFeed();
    renderIndex();
    if (CAROUSEL) renderCarousel();
  }

  /* ── Loading ──────────────────────────────────────────────────────── */

  const load = (name) => fetch(`/content/${name}.json`, { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => ({}));

  let carouselReady = false;
  function start(data) {
    resolve(data);
    render();
    if (!carouselReady) { carouselReady = true; if (CAROUSEL) initCarouselView(); else document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view))); }
    setView(view);
    route();
  }

  if (PREVIEW) {
    // The studio sends its unsaved copy in. Nothing is fetched until it
    // does, so a stale published version never flashes up first.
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

  /* ── The newsletter popup, as on the coming-soon page ─────────────── */

  (function () {
    const KEY = 'ecem.world:newsletter-dismissed';
    const dialog = $('#newsletter');
    const link = $('#newsletter-link');
    if (!dialog || typeof dialog.showModal !== 'function') return;

    // Once per visit: closing it keeps it closed until the next visit.
    const dismissed = () => { try { return sessionStorage.getItem(KEY) === '1'; } catch (err) { return false; } };
    const remember = () => { try { sessionStorage.setItem(KEY, '1'); } catch (err) { /* nothing to do */ } };
    const open = () => { if (!dialog.open && !sheet.open) dialog.showModal(); };

    dialog.addEventListener('close', remember);
    $('[data-close]', dialog).addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', (event) => {
      const box = $('.panel-pop', dialog).getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right ||
          event.clientY < box.top || event.clientY > box.bottom) dialog.close();
    });
    if (link) link.addEventListener('click', (event) => { event.preventDefault(); open(); });
    // It no longer opens on its own: the work comes first (a recruiter's
    // first screen); "newsletter" in the menu opens it.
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
