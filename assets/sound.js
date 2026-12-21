/* Sound.

   A light tick when the pointer passes over something that can be
   pressed (only with a mouse or trackpad), and the same tick, a little
   fuller, when it is pressed. The sounds are made in the browser, so there are no files to
   load. "sound on / off" at the foot of the panel turns them off and the
   choice is remembered. Browsers only allow sound after a first click or
   key press, so the page is silent until then. */
(function () {
  'use strict';
  const KEY = 'ecem.world:sound';
  const PRESSABLE = 'a[href], button:not(:disabled), summary, label, select, [role="button"]';
  let on = true;
  try { on = localStorage.getItem(KEY) !== 'off'; } catch (e) { /* storage blocked */ }
  let ctx = null;
  const last = { click: 0, tick: 0 };

  function wake() {
    if (!on) return;
    try {
      if (!ctx || ctx.state === 'closed') ctx = new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state !== 'running') ctx.resume().catch(() => {});
    } catch (e) { ctx = null; }
  }

  // One sound, the light tick, in two strengths: passing over something
  // that can be pressed, and pressing it (a touch lower and fuller, so a
  // tap on a phone, where there is no hovering, still answers). Each one
  // is pitched a little differently so repeats do not sound mechanical.
  function play(kind) {
    if (!on || !ctx || ctx.state !== 'running') return;
    const now = performance.now();
    if (now - last[kind] < 60) return;
    last[kind] = now;
    try { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; } catch (e) { /* not supported */ }
    const press = kind === 'click';
    const len = press ? 0.03 : 0.025;
    const t = ctx.currentTime;
    const buf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * len), ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 9);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = 0.94 + Math.random() * 0.12;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = press ? 4300 : 5200;
    band.Q.value = 2.2;
    const body = ctx.createOscillator();
    body.type = 'sine';
    body.frequency.setValueAtTime(press ? 760 : 900, t);
    body.frequency.exponentialRampToValueAtTime(press ? 420 : 500, t + len);
    const bodyGain = ctx.createGain();
    bodyGain.gain.setValueAtTime(press ? 0.1 : 0.08, t);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, t + len);
    const out = ctx.createGain();
    out.gain.value = press ? 0.2 : 0.12;
    src.connect(band).connect(out);
    body.connect(bodyGain).connect(out);
    out.connect(ctx.destination);
    src.start(t);
    body.start(t);
    body.stop(t + len + 0.01);
  }

  const pressable = (el) => (el instanceof Element ? el.closest(PRESSABLE) : null);
  let pointer = '';

  document.addEventListener('pointerdown', (e) => {
    pointer = e.pointerType;
    wake();
    if (e.pointerType !== 'touch' && e.button === 0 && pressable(e.target)) play('click');
  }, { capture: true, passive: true });
  document.addEventListener('keydown', wake, { capture: true, passive: true });
  // Taps and the keyboard click on release, as a phone does.
  document.addEventListener('click', (e) => {
    const el = pressable(e.target);
    if (!el || el.matches('[data-sound]')) return;
    if (e.detail === 0 || pointer === 'touch') play('click');
  }, { capture: true });

  const fine = matchMedia('(hover: hover) and (pointer: fine)');
  document.addEventListener('pointerover', (e) => {
    if (!fine.matches || e.pointerType === 'touch' || e.buttons) return;
    const el = pressable(e.target);
    if (!el || (e.relatedTarget instanceof Node && el.contains(e.relatedTarget))) return;
    play('tick');
  }, { capture: true, passive: true });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && ctx && ctx.state !== 'running') ctx.resume().catch(() => {});
  });

  // The switch.
  const toggles = document.querySelectorAll('[data-sound]');
  function show() {
    toggles.forEach((b) => {
      b.setAttribute('aria-pressed', String(on));
      const s = b.querySelector('b');
      if (s) s.textContent = on ? 'on' : 'off';
    });
  }
  toggles.forEach((b) => b.addEventListener('click', () => {
    on = !on;
    try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch (e) { /* storage blocked */ }
    show();
    if (on) { wake(); setTimeout(() => play('click'), 30); }
  }));
  show();
})();
