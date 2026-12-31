/* Grossi Lab: how a photograph sits in the inventory list, on the detail screen and full screen.
   One preference per photograph: Fit (the whole photograph, nothing cut off) or Fill (covers the frame, edges cut off), and a position.
   Position is two numbers from 0 to 1. In Fill it chooses which part stays visible; in Fit, where the photograph rests in the spare space.
   The stored photograph is never changed by any of this. The frame sizes are those of the real app, version 2.0.1. */
(function () {
  'use strict';
  const LAB = window.LAB, F = (LAB.frames = {});
  F.SIZES = { list: { wine: [74, 116], liquor: [74, 116], cigars: [56, 116] }, listSmall: { wine: [62, 116], liquor: [62, 116], cigars: [56, 116] }, detail: [110, 176], detailSmall: [90, 176] };   /* the picture area, inside the 1-pixel border */
  F.size = (where, collection) => { const s = F.SIZES[where]; return Array.isArray(s) ? s : s[collection] || s.wine; };
  /** Exactly where the photograph lands in a frame, and how much of it is hidden. The screen uses the browser's object-fit, which follows the same arithmetic. */
  F.place = (imageW, imageH, frameW, frameH, display) => {
    const fill = display.mode === 'fill', s = (fill ? Math.max : Math.min)(frameW / imageW, frameH / imageH), w = imageW * s, h = imageH * s, x = (frameW - w) * display.position[0], y = (frameH - h) * display.position[1];
    const seenW = Math.min(w, frameW) / w, seenH = Math.min(h, frameH) / h; return { x, y, width: w, height: h, hidden: Math.max(0, 1 - seenW * seenH), whole: seenW * seenH > 0.9999 };
  };
  /** Style an <img> for a frame. Set through the style object because the security policy forbids inline style text. */
  F.apply = (img, display) => { img.style.objectFit = display.mode === 'fill' ? 'cover' : 'contain'; img.style.objectPosition = display.position[0] * 100 + '% ' + display.position[1] * 100 + '%'; };
  /** Draw the three places a photograph appears. */
  F.render = (host, url, collection, display, text) => {
    host.innerHTML = '<div class="app-frame"><div class="pv"><div class="pv-card"><div class="art art-' + collection + ' in-list"><img alt="As shown in the inventory list"></div><div class="pv-text"><i></i><b></b><span>Inventory list</span></div></div><small data-n="list"></small></div>' +
      '<div class="pv"><div class="pv-hero"><div class="art art-' + collection + ' in-detail"><img alt="As shown on the detail screen"></div><div class="pv-text"><i></i><b class="big"></b><span>Detail screen</span></div></div><small data-n="detail"></small></div>' +
      '<div class="pv"><button type="button" class="pv-viewer" data-act="viewer"><img alt="As shown full screen"></button><small>Full-screen viewer: always the whole photograph. Tap to open it full screen.</small></div></div>';
    const imgs = host.querySelectorAll('img'); imgs.forEach((im) => { im.src = url; }); F.apply(imgs[0], display); F.apply(imgs[1], display);
    host.querySelectorAll('.pv-text i').forEach((e) => { e.textContent = (text && text[0]) || 'Invented maker'; }); host.querySelectorAll('.pv-text b').forEach((e) => { e.textContent = (text && text[1]) || 'Invented product'; });
    const note = () => { for (const w of ['list', 'detail']) { const p = F.place(imgs[0].naturalWidth, imgs[0].naturalHeight, ...F.size(w, collection), display), e = host.querySelector('[data-n="' + w + '"]'); if (e) e.textContent = p.whole ? 'Nothing is cut off.' : Math.round(p.hidden * 100) + '% of the photograph is outside this frame.'; } };
    if (imgs[0].complete && imgs[0].naturalWidth) note(); else imgs[0].addEventListener('load', note);
  };
})();
