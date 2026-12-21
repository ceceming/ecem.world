/* Sound: a light tick when the mouse or trackpad passes over something
   that can be pressed. Nothing on phones and tablets (there is no hovering
   there) and nothing on pressing. The sound is made in the browser, so
   there is no file to load. Browsers only allow sound after a first click
   or key press, so the page is silent until then. */
(function () {
  'use strict';
  const fine = matchMedia('(hover: hover) and (pointer: fine)');
  const PRESSABLE = 'a[href], button:not(:disabled), summary, label, select, [role="button"]';
  let ctx = null;
  let last = 0;

  function wake() {
    if (!fine.matches) return;
    try {
      if (!ctx || ctx.state === 'closed') ctx = new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state !== 'running') ctx.resume().catch(() => {});
    } catch (e) { ctx = null; }
  }

  // A very short burst of high, filtered noise over a falling sine: a dry
  // tick, pitched a little differently each time so repeats stay natural.
  function tick() {
    if (!ctx || ctx.state !== 'running') return;
    const now = performance.now();
    if (now - last < 60) return;
    last = now;
    try { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; } catch (e) { /* not supported */ }
    const len = 0.025;
    const t = ctx.currentTime;
    const buf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * len), ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 9);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = 0.94 + Math.random() * 0.12;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 5200;
    band.Q.value = 2.2;
    const body = ctx.createOscillator();
    body.type = 'sine';
    body.frequency.setValueAtTime(900, t);
    body.frequency.exponentialRampToValueAtTime(500, t + len);
    const bodyGain = ctx.createGain();
    bodyGain.gain.setValueAtTime(0.08, t);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, t + len);
    const out = ctx.createGain();
    out.gain.value = 0.12;
    src.connect(band).connect(out);
    body.connect(bodyGain).connect(out);
    out.connect(ctx.destination);
    src.start(t);
    body.start(t);
    body.stop(t + len + 0.01);
  }

  document.addEventListener('pointerdown', wake, { capture: true, passive: true });
  document.addEventListener('keydown', wake, { capture: true, passive: true });
  document.addEventListener('pointerover', (e) => {
    if (!fine.matches || e.pointerType !== 'mouse' || e.buttons) return;
    const el = e.target instanceof Element ? e.target.closest(PRESSABLE) : null;
    if (!el || (e.relatedTarget instanceof Node && el.contains(e.relatedTarget))) return;
    tick();
  }, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && ctx && ctx.state !== 'running') ctx.resume().catch(() => {});
  });
})();
