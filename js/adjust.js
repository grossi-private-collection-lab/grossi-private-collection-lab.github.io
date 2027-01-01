/* Grossi Lab: pictures you can move with your fingers.
   "Adjust photo" chooses what the small picture shows. One finger moves, two fingers zoom, a double tap shows the whole photograph, buttons turn it.
   On a Mac: drag with the mouse, pinch on the trackpad, or the zoom slider. Every action also has a button, and the arrow, + and - keys work.
   It only produces the display preference (Fit or Fill, zoom, turn, position). The photograph itself is never touched.
   The full-screen viewer always opens the whole photograph as it was taken. Zooming or turning there is temporary and nothing is saved. */
(function () {
  'use strict';
  const LAB = window.LAB, F = LAB.frames, V = LAB.versions, A = (LAB.adjust = {}), clamp = (v, a, b) => Math.min(b, Math.max(a, v)), WHOLE = () => ({ zoom: 0, turn: 0, position: [0.5, 0.5] });

  /** A picture inside a frame that follows the fingers. `closest` is the largest zoom (1 is the size that fills the frame). */
  const surface = (stage, img, closest, drawn, twice) => {
    const T = { now: WHOLE() }, fingers = new Map(); let pinch = null, tap = null, moved = 0;
    const box = () => { const odd = T.now.turn % 2; return { fw: stage.clientWidth, fh: stage.clientHeight, iw: odd ? img.naturalHeight : img.naturalWidth, ih: odd ? img.naturalWidth : img.naturalHeight }; }, limits = () => { const b = box(); return F.limits(b.iw, b.ih, b.fw, b.fh); };
    T.draw = () => { const p = F.apply(img, T.now); if (p) drawn(p, T.now); }; T.limits = limits;
    /** Zoom about a point of the frame and slide by (dx, dy), keeping the photograph inside the frame. */
    T.change = (factor, x, y, dx, dy) => {
      const b = box(), l = limits(), s0 = F.scaleOf(l, T.now.zoom), s = clamp(s0 * factor, l.fit, l.fill * closest), place = (size, frame, pos, at, d) => { const before = (frame - size * s0) * pos, after = at - (at - before) * (s / s0) + d, room = frame - size * s; return Math.abs(room) < 0.5 ? pos : clamp(after / room, 0, 1); };
      T.now.position = [place(b.iw, b.fw, T.now.position[0], x, dx || 0), place(b.ih, b.fh, T.now.position[1], y, dy || 0)]; if (factor !== 1) T.now.zoom = clamp(F.zoomAt(l, s), 0, closest); T.draw();
    };
    T.step = (k) => T.change(k, stage.clientWidth / 2, stage.clientHeight / 2); T.slide = (dx, dy) => T.change(1, 0, 0, dx * stage.clientWidth * 0.12, dy * stage.clientHeight * 0.12);
    T.zoomTo = (z) => { const l = limits(); T.step(F.scaleOf(l, z) / F.scaleOf(l, T.now.zoom)); T.now.zoom = z; T.draw(); };
    T.turn = (q) => { const [x, y] = T.now.position; T.now.turn = (T.now.turn + q + 4) % 4; T.now.position = q > 0 ? [1 - y, x] : [y, 1 - x]; T.draw(); };
    T.start = (d) => { T.now = d; fingers.clear(); pinch = tap = null; T.draw(); };
    const local = (e) => { const r = stage.getBoundingClientRect(); return [e.clientX - r.left - stage.clientLeft, e.clientY - r.top - stage.clientTop]; };
    stage.addEventListener('pointerdown', (e) => { if (e.button || (e.target.closest('button') && e.target.closest('button') !== stage)) return; e.preventDefault(); stage.focus({ preventScroll: true }); try { stage.setPointerCapture(e.pointerId); } catch (x) { /* the finger has already gone */ } if (fingers.size < 2) fingers.set(e.pointerId, local(e)); moved = fingers.size > 1 ? 99 : 0; });
    stage.addEventListener('pointermove', (e) => {
      if (!fingers.has(e.pointerId)) return; const was = [...fingers.values()], mid = (p) => [(p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2], gap = (p) => Math.max(12, Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1])); fingers.set(e.pointerId, local(e)); const is = [...fingers.values()];
      if (is.length === 1) { const dx = is[0][0] - was[0][0], dy = is[0][1] - was[0][1]; moved += Math.hypot(dx, dy); return T.change(1, 0, 0, dx, dy); } const a = mid(was), b = mid(is); T.change(gap(is) / gap(was), a[0], a[1], b[0] - a[0], b[1] - a[1]);
    });
    stage.addEventListener('pointerup', (e) => { if (!fingers.delete(e.pointerId) || fingers.size || moved > 8) { if (moved > 8) tap = null; return; } const at = local(e), t = e.timeStamp; if (tap && t - tap.t < 350 && Math.hypot(at[0] - tap.at[0], at[1] - tap.at[1]) < 30) { tap = null; twice(T, at); } else tap = { t, at }; });
    for (const n of ['pointercancel', 'lostpointercapture']) stage.addEventListener(n, (e) => fingers.delete(e.pointerId));
    stage.addEventListener('wheel', (e) => { e.preventDefault(); if (e.ctrlKey) T.change(Math.exp(-e.deltaY * 0.01), ...local(e)); else T.change(1, 0, 0, -e.deltaX, -e.deltaY); }, { passive: false });      /* trackpad: pinch zooms, two fingers slide */
    stage.addEventListener('gesturestart', (e) => { e.preventDefault(); pinch = e.scale; }); stage.addEventListener('gesturechange', (e) => { e.preventDefault(); if (!fingers.size && pinch) { T.change(e.scale / pinch, ...local(e)); pinch = e.scale; } }); stage.addEventListener('gestureend', (e) => { e.preventDefault(); pinch = null; });      /* Safari on a Mac */
    stage.addEventListener('keydown', (e) => { if (e.target !== stage) return; const k = { ArrowLeft: () => T.slide(-1, 0), ArrowRight: () => T.slide(1, 0), ArrowUp: () => T.slide(0, -1), ArrowDown: () => T.slide(0, 1), '+': () => T.step(1.25), '=': () => T.step(1.25), '-': () => T.step(0.8), r: () => T.turn(1) }[e.key]; if (k) { e.preventDefault(); k(); } });
    window.addEventListener('resize', () => { if (stage.clientWidth && img.naturalWidth) T.draw(); }); return T;
  };
  const loaded = (imgs, url) => Promise.all([...imgs].map((im) => new Promise((res) => { im.onload = im.onerror = res; im.src = url; if (im.complete && im.naturalWidth) res(); })));
  const still = (on) => document.body.classList.toggle('still', on);

  /* ---------- Adjust photo ---------- */
  let E = null, finish = null; const $ = (s) => document.querySelector('#adjust ' + s);
  const close = (v) => { const d = document.getElementById('adjust'), f = finish; finish = null; if (d.open) d.close(); still(false); if (f) f(v); };
  const ACTS = { fit: () => { E.now.zoom = 0; E.now.position = [0.5, 0.5]; E.draw(); }, fill: () => { E.zoomTo(1); }, left90: () => E.turn(-1), right90: () => E.turn(1), in: () => E.step(1.25), out: () => E.step(0.8), left: () => E.slide(-1, 0), right: () => E.slide(1, 0), up: () => E.slide(0, -1), down: () => E.slide(0, 1), reset: () => E.start(WHOLE()), cancel: () => close(null), save: () => close(V.display(E.now)) };
  const wire = () => {
    const d = document.getElementById('adjust');
    E = surface($('.adj-stage'), $('.adj-stage img'), V.MAX_ZOOM, (p, now) => {
      F.apply($('.adj-side .in-list img'), now); F.apply($('.adj-side .in-detail img'), now); $('#adj-zoom').value = Math.round(now.zoom * 100); $('#adj-zoom').setAttribute('aria-valuetext', now.zoom === 0 ? 'whole photo' : now.zoom === 1 ? 'fills the frame' : Math.round(now.zoom * 100) + ' percent');
      $('#adj-note').textContent = p.whole ? 'The whole photo is in the frame.' : 'The small picture shows ' + Math.max(1, Math.round((1 - p.hidden) * 100)) + '% of the photo. Opening it always shows all of it.';
    }, (T) => { if (T.now.zoom < 0.01) T.zoomTo(1); else ACTS.fit(); });
    d.addEventListener('cancel', (e) => { e.preventDefault(); close(null); }); d.addEventListener('click', (e) => { const b = e.target.closest('[data-adj]'); if (b) ACTS[b.dataset.adj](); }); $('#adj-zoom').addEventListener('input', (e) => E.zoomTo(Number(e.target.value) / 100));
  };
  /** Open the screen. Resolves with the new preference, or null if it was cancelled. */
  A.open = async (url, collection, display) => {
    if (finish) return null; if (!E) wire(); const d = document.getElementById('adjust'), size = F.size('list', collection), s = $('.adj-stage');
    d.querySelectorAll('.art').forEach((e) => { e.className = e.className.replace(/ ?art-\w+/, '') + ' art-' + collection; }); await loaded(d.querySelectorAll('img'), url);
    still(true); d.showModal(); s.style.aspectRatio = size[0] + ' / ' + size[1]; $('#adj-zoom').max = V.MAX_ZOOM * 100; const result = new Promise((res) => { finish = res; }); E.start({ zoom: F.zoomOf(display), turn: display.turn || 0, position: display.position.slice() }); requestAnimationFrame(E.draw); s.focus({ preventScroll: true }); return result;
  };
  A.state = () => E && JSON.parse(JSON.stringify(E.now));

  /* ---------- full screen ---------- */
  let W = null; const viewer = () => document.getElementById('viewer');
  const hide = () => { viewer().close(); still(false); };
  A.view = async (url) => {
    const v = viewer(), s = v.querySelector('.view-stage'), im = s.querySelector('img');
    if (!W) { W = surface(s, im, 8, (p) => { v.dataset.whole = p.whole ? 'yes' : 'no'; }, (T, at) => { if (T.now.zoom > 0.01) T.start({ zoom: 0, turn: T.now.turn, position: [0.5, 0.5] }); else T.change(2.5, ...at); }); v.addEventListener('close', () => still(false)); v.querySelector('[data-view="close"]').addEventListener('click', hide); v.querySelector('[data-view="turn"]').addEventListener('click', () => W.turn(1)); }
    await loaded([im], url); still(true); v.showModal(); W.start(WHOLE()); requestAnimationFrame(W.draw);
  };
  A.viewState = () => W && JSON.parse(JSON.stringify(W.now));
})();
