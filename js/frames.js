/* Grossi Lab: how a photograph sits in the inventory list, on the detail screen and full screen.
   One preference per photograph: Fit (the whole photograph) or Fill (covers the frame), a position, and, if the owner adjusted it, a zoom and quarter turns.
   Zoom is one running number: 0 is Fit, 1 is Fill, above 1 is closer than Fill. Position is two numbers from 0 to 1: which part shows when the photograph
   is larger than the frame, or where it rests when it is smaller. Nothing here can leave the photograph outside its frame.
   The stored photograph is never changed by any of this, and full screen always shows it whole, as it was taken. Frame sizes are those of the real app, version 2.0.1. */
(function () {
  'use strict';
  const LAB = window.LAB, F = (LAB.frames = {});
  F.SIZES = { list: { wine: [74, 116], liquor: [74, 116], cigars: [56, 116] }, listSmall: { wine: [62, 116], liquor: [62, 116], cigars: [56, 116] }, detail: [110, 176], detailSmall: [90, 176] };   /* the picture area, inside the 1-pixel border */
  F.size = (where, collection) => { const s = F.SIZES[where]; return Array.isArray(s) ? s : s[collection] || s.wine; };
  F.zoomOf = (d) => (d.zoom == null ? (d.mode === 'fill' ? 1 : 0) : d.zoom);
  /** The scales at which a photograph just fits and just fills, the one a zoom stands for, and the zoom a scale stands for. */
  F.limits = (w, h, frameW, frameH) => ({ fit: Math.min(frameW / w, frameH / h), fill: Math.max(frameW / w, frameH / h) });
  F.scaleOf = (l, zoom) => (zoom <= 1 ? l.fit * Math.pow(l.fill / l.fit, zoom) : l.fill * zoom);
  F.zoomAt = (l, scale) => (scale >= l.fill * 0.99999 ? scale / l.fill : Math.max(0, Math.log(scale / l.fit) / Math.log(l.fill / l.fit)));
  /** Exactly where the photograph lands in a frame, after turning, and how much of it is hidden. The screen is drawn from this. */
  F.place = (imageW, imageH, frameW, frameH, display) => {
    const turn = display.turn || 0, iw = turn % 2 ? imageH : imageW, ih = turn % 2 ? imageW : imageH, s = F.scaleOf(F.limits(iw, ih, frameW, frameH), F.zoomOf(display)), w = iw * s, h = ih * s, x = (frameW - w) * display.position[0], y = (frameH - h) * display.position[1];
    const seenW = Math.min(w, frameW) / w, seenH = Math.min(h, frameH) / h; return { x, y, width: w, height: h, turn, hidden: Math.max(0, 1 - seenW * seenH), whole: seenW * seenH > 0.9999 };
  };
  /** Draw an <img> in a frame. Set through the style object because the security policy forbids inline style text. */
  F.apply = (img, display, frameW, frameH) => {
    const box = img.parentNode, fw = frameW || box.clientWidth, fh = frameH || box.clientHeight; if (!img.naturalWidth || !fw) return null;
    const p = F.place(img.naturalWidth, img.naturalHeight, fw, fh, display), odd = p.turn % 2, w = odd ? p.height : p.width, h = odd ? p.width : p.height, s = img.style;
    s.inset = 'auto'; s.maxWidth = 'none'; s.objectFit = 'fill'; s.width = w + 'px'; s.height = h + 'px'; s.left = p.x + (p.width - w) / 2 + 'px'; s.top = p.y + (p.height - h) / 2 + 'px'; s.transform = p.turn ? 'rotate(' + p.turn * 90 + 'deg)' : ''; return p;
  };
  /** Draw the three places a photograph appears. */
  F.render = (host, url, collection, display, text) => {
    host.innerHTML = '<div class="app-frame"><div class="pv"><div class="pv-card"><button type="button" class="art art-' + collection + ' in-list" data-act="viewer"><img alt="As shown in the inventory list. Tap to see the whole photograph"></button><div class="pv-text"><i></i><b></b><span>Inventory list</span></div></div><small data-n="list"></small></div>' +
      '<div class="pv"><div class="pv-hero"><button type="button" class="art art-' + collection + ' in-detail" data-act="viewer"><img alt="As shown on the detail screen. Tap to see the whole photograph"></button><div class="pv-text"><i></i><b class="big"></b><span>Detail screen</span></div></div><small data-n="detail"></small></div>' +
      '<div class="pv"><button type="button" class="pv-viewer" data-act="viewer"><img alt="As shown full screen"></button><small>Full screen: always the whole photograph, as it was taken. Tap any of the three pictures to open it.</small></div></div>';
    const imgs = host.querySelectorAll('img');
    host.querySelectorAll('.pv-text i').forEach((e) => { e.textContent = (text && text[0]) || 'Invented maker'; }); host.querySelectorAll('.pv-text b').forEach((e) => { e.textContent = (text && text[1]) || 'Invented product'; });
    const draw = () => { ['list', 'detail'].forEach((w, i) => { const p = F.apply(imgs[i], display), e = host.querySelector('[data-n="' + w + '"]'); if (p) e.textContent = p.whole ? 'Nothing is cut off.' : Math.round(p.hidden * 100) + '% of the photograph is outside this frame. Tap the picture to see all of it.'; }); };
    return Promise.all([...imgs].map((im) => new Promise((res) => { im.onload = im.onerror = res; im.src = url; if (im.complete && im.naturalWidth) res(); }))).then(draw);
  };
})();
