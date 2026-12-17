#!/usr/bin/env python3
"""
Build a PDF portfolio from the site's own content.

    content/site.json + content/posts.json  ──►  a landscape PDF (16:9 pages)

Usage:  python3 tools/build-portfolio.py [output.pdf]
        (default: assets/ecem-ozturk-portfolio.pdf)

Every word comes from the content files: nothing is written here. Projects are
the published ones in Selected Work, in the site's order. For each:
  - an opening page: the cover picture, the title, the idea, role / client / brief;
  - a text page, when the project has a description or case study;
  - picture pages: the rest of its images (videos as a still from the middle),
    packed into rows that fill the page, each at its own shape.

Needs: Pillow, ffmpeg, and Playwright with Chromium (CHROME=... to override).
"""
import html, json, os, re, shutil, subprocess, sys, tempfile
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(ROOT, 'assets', 'ecem-ozturk-portfolio.pdf')
PLAYWRIGHT = os.environ.get('PLAYWRIGHT', '/opt/node-tools/node_modules/playwright')
CHROME = os.environ.get('CHROME', '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome')

PW, PH = 1600, 900          # page, in CSS px (16:9)
PAD = 56                    # page margin
GAP = 14                    # between pictures

site = json.load(open(os.path.join(ROOT, 'content', 'site.json')))
data = json.load(open(os.path.join(ROOT, 'content', 'posts.json')))
posts = data if isinstance(data, list) else data['posts']
LINKEDIN = (re.search(r'https://www\.linkedin\.com/in/[^"]+', open(os.path.join(ROOT, 'index.html')).read()) or [None])[0]

esc = lambda t: html.escape(str(t or ''))
work = tempfile.mkdtemp()


# ── Pictures ──────────────────────────────────────────────────────────────
MAXPX = int(os.environ.get("MAXPX", 800))
QUALITY = int(os.environ.get("QUALITY", 50))

def still(m, n=[0]):
    """A JPEG of an image, or of a video's middle frame; returns (file, ratio)."""
    n[0] += 1
    path = os.path.join(ROOT, m['src'])
    out = os.path.join(work, f'p{n[0]}.jpg')
    if m['type'] == 'video':
        try:
            dur = float(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path]).strip())
        except Exception:
            dur = 2
        frame = os.path.join(work, f'f{n[0]}.png')
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-ss', str(dur * 0.4), '-i', path, '-frames:v', '1', frame], check=True)
        path = frame
    im = Image.open(path).convert('RGB')
    im.thumbnail((MAXPX, MAXPX))
    im.save(out, "JPEG", quality=QUALITY, optimize=True, progressive=True)
    return out, im.width / im.height


def media_of(p):
    return [m for m in p.get('media', []) if m['type'] in ('image', 'video') and os.path.exists(os.path.join(ROOT, m['src']))]


def cover_of(p):
    ms = media_of(p)
    c = next((m for m in ms if m.get('cover')), None)
    if c: return c
    feed = [m for m in ms if m.get('feed')]
    return (feed or ms or [None])[0]


def rows_for(ratios, width, height, max_h):
    """Justified rows: pictures in a row share one height and fill the width.
    Tries row heights from tall to short until everything fits the height."""
    for target in range(int(max_h), 120, -10):
        rows, row = [], []
        for i, r in enumerate(ratios):
            row.append(i)
            if sum(ratios[j] for j in row) * target + GAP * (len(row) - 1) >= width:
                rows.append(row); row = []
        if row: rows.append(row)
        out, total = [], 0
        for k, row in enumerate(rows):
            s = sum(ratios[j] for j in row)
            h = (width - GAP * (len(row) - 1)) / s
            if k == len(rows) - 1 and h > target * 1.2: h = target * 1.2   # a short last row doesn't stretch
            h = min(h, max_h)
            out.append((row, h)); total += h
        total += GAP * (len(rows) - 1)
        if total <= height:
            return out, total
    return None, 0


def picture_pages(pics):
    """Split pictures over pages so none gets smaller than ~260px tall."""
    pages, i = [], 0
    W, H = PW - 2 * PAD, PH - 2 * PAD - 40
    while i < len(pics):
        best = 1
        for n in range(1, min(8, len(pics) - i) + 1):
            rows, _ = rows_for([r for _, r in pics[i:i + n]], W, H, H)
            if rows and min(h for _, h in rows) >= 260: best = n
        pages.append(pics[i:i + best]); i += best
    return pages


def picture_page_html(pics, title, folio):
    W, H = PW - 2 * PAD, PH - 2 * PAD - 40
    rows, total = rows_for([r for _, r in pics], W, H, H)
    out = []
    for row, h in rows:
        w = sum(pics[j][1] * h for j in row) + GAP * (len(row) - 1)
        out.append(f'<div class="prow" style="width:{w:.1f}px">' + ''.join(
            f'<img src="file://{pics[j][0]}" style="width:{pics[j][1] * h:.1f}px;height:{h:.1f}px">' for j in row) + '</div>')
    return f'''<section class="page pics"><div class="pwrap" style="height:{H}px">{''.join(out)}</div>
      <footer><span>{esc(title)}</span><span>{folio}</span></footer></section>'''


# ── Text ──────────────────────────────────────────────────────────────────
def prose(t):
    out = []
    for para in re.split(r'\n\s*\n', str(t or '').strip()):
        para = para.strip()
        if not para: continue
        if para.startswith('# '): out.append(f'<h3 class="q">{esc(para[2:])}</h3>')
        elif para.startswith('## '): out.append(f'<h4>{esc(para[3:])}</h4>')
        else: out.append('<p>' + esc(para).replace('\n', '<br>') + '</p>')
    return ''.join(out)


def lines(t):
    return ''.join(f'<p>{esc(l.strip())}</p>' for l in str(t or '').split('\n') if l.strip())


# ── Pages ─────────────────────────────────────────────────────────────────
pages = []
logo = os.path.join(ROOT, 'assets', 'logo-still.webp')
logo_jpg = None
if os.path.exists(logo):
    im = Image.open(logo).convert('RGBA'); bg = Image.new('RGBA', im.size, (0, 0, 0, 255)); bg.alpha_composite(im)
    bg.thumbnail((240, 240)); logo_jpg = os.path.join(work, 'logo.png'); bg.convert('L').save(logo_jpg, optimize=True)

selected = [p for p in posts if p['type'] != 'writing' and p.get('status') == 'published'
            and (p.get('section') or ('selected' if p['type'] == 'project' else 'lab')) == 'selected']

contact = [site.get('email', ''), 'ecem.world']
if site.get('instagram'): contact.append('instagram @' + site['instagram'].lstrip('@'))
if LINKEDIN: contact.append('linkedin.com/in/ecem-öztürk')

# Cover
pages.append(f'''<section class="page cover">
  {f'<img class="logo" src="file://{logo_jpg}">' if logo_jpg else ''}
  <div class="cover-text">
    <h1>{esc(site.get('name', 'Ecem Ozturk'))}</h1>
    <p class="role">Portfolio · Selected work</p>
    <div class="bio">{lines(site.get('bio'))}</div>
  </div>
  <p class="contact">{' &nbsp;·&nbsp; '.join(esc(c) for c in contact)}</p>
</section>''')

# About
portrait = site.get('portrait') or {}
pp = os.path.join(ROOT, portrait.get('bw', ''))
about_pic = still({'type': 'image', 'src': portrait['bw']})[0] if portrait.get('bw') and os.path.exists(pp) else None
tools = [t for t in str(site.get('aboutTools', '')).split('\n') if t.strip()]
caps = [t for t in str(site.get('aboutCapabilities', '')).split('\n') if t.strip()]
pages.append(f'''<section class="page about">
  {f'<img class="portrait" src="file://{about_pic}">' if about_pic else ''}
  <div class="about-text">
    <h2>{esc(site.get('aboutHero', 'About'))}</h2>
    <div class="about-body">{lines(site.get('about'))}</div>
    <div class="lists">
      {f'<div><span class="k">Capabilities</span>{"".join(f"<p>{esc(c)}</p>" for c in caps)}</div>' if caps else ''}
      {f'<div><span class="k">Tools</span>{"".join(f"<p>{esc(t)}</p>" for t in tools)}</div>' if tools else ''}
    </div>
  </div>
</section>''')

# Contents
pages.append('<section class="page contents"><span class="k">Selected work</span><ol>' + ''.join(
    f'<li><span class="n">{i + 1:02d}</span><span class="t">{esc(p["title"])}</span><span class="y">{esc(p.get("year", ""))}</span></li>'
    for i, p in enumerate(selected)) + '</ol></section>')

for n, p in enumerate(selected, 1):
    ms = media_of(p)
    c = cover_of(p)
    folio = f'{n:02d}'
    meta = ', '.join(p.get('tags') or [])
    meta = ' · '.join(x for x in [meta, p.get('year', '')] if x)
    idea_line = (p.get('summary') or '').strip()
    facts = [('Role', p.get('role')), ('Client', p.get('client') if p.get('showClient') else ''), ('Brief', p.get('problem'))]
    facts = [(k, v) for k, v in facts if str(v or '').strip()]
    cover_img = still(c) if c else None
    pages.append(f'''<section class="page opener">
  <div class="op-text">
    <span class="num">{folio}</span>
    <h2>{esc(p['title'])}</h2>
    {f'<p class="meta">{esc(meta)}</p>' if meta else ''}
    {f'<p class="idea"><mark>{esc(idea_line)}</mark></p>' if idea_line else ''}
    {''.join(f'<div class="fact"><span class="k">{k}</span><div>{lines(v)}</div></div>' for k, v in facts)}
  </div>
  {f'<div class="op-pic"><img src="file://{cover_img[0]}"></div>' if cover_img else ''}
</section>''')

    # The case study, when there is one.
    body = str(p.get('body') or '').strip()
    if idea_line and body.startswith('# ' + idea_line): body = body[len('# ' + idea_line):].strip()
    case = [(k, p.get(f)) for k, f in [('Idea', 'idea'), ('Execution', 'execution'), ('Result', 'result')] if str(p.get(f) or '').strip()]
    copy = [l.strip() for l in str(p.get('copy') or '').split('\n') if l.strip()]
    if body or case or copy:
        n = len(body) + sum(len(str(v)) for _, v in case) + sum(len(l) for l in copy)
        ncol = 1 if n < 700 else 2 if n < 1600 else 3
        pages.append(f'''<section class="page text">
  <header><span class="num">{folio}</span><span>{esc(p['title'])}</span></header>
  <div class="cols c{ncol}">
    {prose(body)}
    {''.join(f'<h4>{k}</h4>{lines(v)}' for k, v in case)}
    {('<div class="copyblk"><h4>Headlines &amp; taglines</h4>' + ''.join(f'<p class="copy">{esc(l)}</p>' for l in copy) + '</div>') if copy else ''}
    {f'<p class="credits">{esc(p.get("credits"))}</p>' if str(p.get('credits') or '').strip() else ''}
  </div>
</section>''')

    rest = [still(m) for m in ms if m is not c]
    for chunk in picture_pages(rest):
        pages.append(picture_page_html(chunk, p['title'], folio))

# Back cover
pages.append(f'''<section class="page back">
  <p class="thanks">Thank you.</p>
  <p class="contact">{'<br>'.join(esc(c) for c in contact)}</p>
</section>''')

CSS = f'''
@page {{ size: {PW}px {PH}px; margin: 0; }}
* {{ box-sizing: border-box; margin: 0; padding: 0; }}
html, body {{ background: #000; color: #fff; font-family: "Jost", Helvetica, Arial, sans-serif; font-weight: 400; -webkit-font-smoothing: antialiased; }}
.page {{ position: relative; width: {PW}px; height: {PH}px; padding: {PAD}px; overflow: hidden; page-break-after: always; break-after: page; }}
.k {{ display: block; color: #8a8a8a; font-size: 13px; letter-spacing: 0.22em; text-transform: uppercase; margin-bottom: 10px; }}
mark {{ background: #f2eee4; color: #111; padding: 2px 8px; -webkit-box-decoration-break: clone; box-decoration-break: clone; }}

.cover {{ display: flex; flex-direction: column; justify-content: space-between; }}
.cover .logo {{ width: 120px; }}
.cover h1 {{ font-weight: 400; font-size: 84px; letter-spacing: 0.14em; text-transform: uppercase; }}
.cover .role {{ color: #8a8a8a; font-size: 18px; letter-spacing: 0.22em; text-transform: uppercase; margin: 14px 0 34px; }}
.cover .bio p {{ font-size: 22px; line-height: 1.5; max-width: 900px; margin-bottom: 10px; }}
.cover .contact, .back .contact {{ color: #bdbdbd; font-size: 17px; letter-spacing: 0.04em; }}

.about {{ display: grid; grid-template-columns: auto 1fr; gap: 64px; align-items: start; }}
.about .portrait {{ height: {PH - 2 * PAD}px; width: auto; display: block; }}
.about h2 {{ font-weight: 400; font-size: 30px; line-height: 1.3; margin-bottom: 26px; }}
.about-body p {{ font-size: 17px; line-height: 1.6; margin-bottom: 10px; max-width: 760px; }}
.lists {{ display: flex; gap: 80px; margin-top: 34px; padding-top: 24px; border-top: 1px solid #333; }}
.lists p {{ font-size: 17px; line-height: 1.7; }}

.contents {{ display: flex; flex-direction: column; justify-content: center; }}
.contents ol {{ list-style: none; margin-top: 18px; }}
.contents li {{ display: grid; grid-template-columns: 80px 1fr auto; align-items: baseline; padding: 14px 0; border-bottom: 1px solid #262626; font-size: 30px; }}
.contents .n {{ color: #8a8a8a; font-size: 16px; letter-spacing: 0.1em; }}
.contents .y {{ color: #8a8a8a; font-size: 18px; }}

.opener {{ display: grid; grid-template-columns: 470px 1fr; gap: 56px; align-items: center; }}
.op-text .num {{ color: #8a8a8a; font-size: 16px; letter-spacing: 0.1em; }}
.op-text h2 {{ font-weight: 400; font-size: 44px; line-height: 1.15; margin: 10px 0 10px; }}
.op-text .meta {{ color: #8a8a8a; font-size: 16px; margin-bottom: 22px; }}
.op-text .idea {{ font-size: 22px; line-height: 1.6; margin-bottom: 26px; }}
.fact {{ display: grid; grid-template-columns: 96px 1fr; gap: 14px; padding: 12px 0; border-top: 1px solid #2a2a2a; }}
.fact .k {{ font-size: 12px; margin: 3px 0 0; }}
.fact p {{ font-size: 15px; line-height: 1.55; }}
.op-pic {{ height: {PH - 2 * PAD}px; display: flex; align-items: center; justify-content: center; }}
.op-pic img {{ max-width: 100%; max-height: 100%; display: block; }}

.text header {{ display: flex; gap: 18px; color: #8a8a8a; font-size: 16px; letter-spacing: 0.08em; margin-bottom: 28px; }}
.cols {{ column-count: 3; column-gap: 48px; column-fill: balance; height: {PH - 2 * PAD - 60}px; }}
.cols.c1 {{ column-count: 1; max-width: 760px; }}
.cols.c1 p {{ font-size: 20px; }}
.cols.c2 {{ column-count: 2; max-width: 1100px; }}
.cols.c2 p {{ font-size: 17px; }}
.cols p {{ font-size: 15.5px; line-height: 1.6; margin-bottom: 10px; }}
.cols h3.q {{ font-weight: 400; font-size: 28px; line-height: 1.25; margin-bottom: 18px; column-span: all; }}
.cols h4 {{ font-weight: 400; color: #8a8a8a; font-size: 12px; letter-spacing: 0.22em; text-transform: uppercase; margin: 18px 0 8px; break-after: avoid; }}
.cols h4:first-child {{ margin-top: 0; }}
.cols .copyblk {{ break-inside: avoid; }}
.cols .copyblk p.copy {{ font-size: 21px; line-height: 1.35; }}
.cols .credits {{ color: #8a8a8a; font-size: 13px; margin-top: 18px; }}

.pics .pwrap {{ display: flex; flex-direction: column; justify-content: center; align-items: center; gap: {GAP}px; }}
.prow {{ display: flex; gap: {GAP}px; }}
.prow img {{ display: block; object-fit: cover; }}
.pics footer, .text footer {{ position: absolute; left: {PAD}px; right: {PAD}px; bottom: {PAD - 20}px; display: flex; justify-content: space-between; color: #6f6f6f; font-size: 13px; letter-spacing: 0.08em; }}

.back {{ display: flex; flex-direction: column; justify-content: center; align-items: center; text-align: center; gap: 26px; }}
.back .thanks {{ font-size: 44px; }}
.back .contact {{ line-height: 1.9; }}
'''

doc = f'''<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Jost:wght@300..600&display=block">
<style>{CSS}</style></head><body>{''.join(pages)}</body></html>'''
src = os.path.join(work, 'portfolio.html')
open(src, 'w').write(doc)

js = os.path.join(work, 'print.js')
open(js, 'w').write(f'''
const {{ chromium }} = require({json.dumps(PLAYWRIGHT)});
(async () => {{
  const b = await chromium.launch({{ executablePath: {json.dumps(CHROME)} }});
  const p = await b.newPage();
  await p.goto('file://{src}', {{ waitUntil: 'networkidle' }});
  await p.evaluate(() => document.fonts.ready);
  // Report any text page whose columns overflow the page.
  const over = await p.evaluate(() => [...document.querySelectorAll('.cols')].filter(c => c.scrollWidth > c.clientWidth + 2).map(c => c.closest('.page').querySelector('header').textContent.trim()));
  if (over.length) console.log('OVERFLOW', JSON.stringify(over));
  await p.pdf({{ path: {json.dumps(OUT)}, width: '{PW}px', height: '{PH}px', printBackground: true }});
  await b.close();
}})();''')
subprocess.run(['node', js], check=True)
shutil.copy(src, os.path.join(os.path.dirname(OUT), '.portfolio-last.html')) if os.environ.get('KEEP_HTML') else None
print(f'→ {OUT}  ({len(pages)} pages, {os.path.getsize(OUT) / 1e6:.1f} MB)')
shutil.rmtree(work, ignore_errors=True)
