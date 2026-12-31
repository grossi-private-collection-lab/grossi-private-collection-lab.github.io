/* Grossi Lab: an invented collection and invented photographs. Nothing here comes from a real collection. */
(function () {
  'use strict';
  const LAB = window.LAB, U = LAB.util, D = LAB.db;
  const S = (LAB.synth = {});
  const pad = (n, w) => String(n).padStart(w, '0');

  /** 216 invented products shaped like the real workbook: 33 wines, 40 spirits (two numbers retired), 143 cigars. */
  S.products = () => {
    const out = [];
    for (let i = 1; i <= 33; i++) out.push({ key: 'wine:W' + pad(i, 3), collection: 'wine', id: 'W' + pad(i, 3), identity: { producer: 'Test Winery ' + pad((i % 11) + 1, 2), wine: 'Sample Red ' + String.fromCharCode(64 + ((i % 7) + 1)), vintage: String(2010 + (i % 12)), sizeMl: i % 9 === 0 ? 1500 : 750 } });
    for (let i = 1; i <= 42; i++) { if (i === 19 || i === 34) continue; out.push({ key: 'liquor:L' + pad(i, 3), collection: 'liquor', id: 'L' + pad(i, 3), identity: { brand: 'Test Distillery ' + pad((i % 9) + 1, 2), product: 'Sample Malt ' + (8 + (i % 6) * 2) + ' Year', sizeMl: 750, ageStatement: String(8 + (i % 6) * 2), release: i % 5 === 0 ? 'Batch ' + i : '', collectorSet: i === 35 || i === 42 } }); }
    for (let i = 1; i <= 143; i++) out.push({ key: 'cigars:' + i, collection: 'cigars', id: i, identity: { brand: 'Test Cigar Co. ' + pad((i % 13) + 1, 2), cigar: 'Sample Line ' + ((i % 8) + 1), vitola: ['Robusto', 'Toro', 'Corona', 'Churchill'][i % 4], wrapper: ['Natural', 'Maduro'][i % 2] } });
    return out;
  };
  const COLOR = { wine: ['#6d1f2c', '#c98b96'], liquor: ['#7a4a12', '#e3b574'], cigars: ['#3f4a1e', '#c0c98a'] };

  const draw = (w, h, p, n, extra) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, COLOR[p.collection][0]); gr.addColorStop(1, COLOR[p.collection][1]); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(255,255,255,.25)'; g.lineWidth = Math.max(1, w / 800); for (let x = 0; x < w; x += w / 16) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); } for (let y = 0; y < h; y += h / 12) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = 'bold ' + Math.round(h * 0.2) + 'px -apple-system, Helvetica, Arial, sans-serif'; g.fillText(String(p.id), w / 2, h * 0.4);
    g.font = Math.round(h * 0.07) + 'px -apple-system, Helvetica, Arial, sans-serif'; g.fillText('SYNTHETIC TEST IMAGE · ' + p.collection + ' · photo ' + n, w / 2, h * 0.62);
    g.font = Math.round(h * 0.035) + 'px -apple-system, Helvetica, Arial, sans-serif'; g.fillText(extra || 'small print for a readability check 0123456789', w / 2, h * 0.74);
    return c;
  };
  /** Make a JPEG larger without changing the picture, by adding comment blocks of random bytes (ignored by viewers). */
  S.padJpeg = async (blob, targetBytes) => {
    const need = targetBytes - blob.size; if (need < 64) return blob;
    const parts = [blob.slice(0, 2)]; let left = need;
    while (left > 8) { const n = Math.min(65000, left - 4); const seg = new Uint8Array(n + 4); seg[0] = 0xff; seg[1] = 0xfe; seg[2] = ((n + 2) >> 8) & 255; seg[3] = (n + 2) & 255; seg.set(U.randomBytes(n), 4); parts.push(seg); left -= n + 4; }
    parts.push(blob.slice(2)); return new Blob(parts, { type: 'image/jpeg' });
  };
  S.makeImage = async (p, n, targetBytes) => {
    const full = draw(1600, 1200, p, n), image = await S.padJpeg(await U.toBlob(full, 'image/jpeg', 0.85), targetBytes);
    const thumb = await U.toBlob(draw(320, 240, p, n), 'image/jpeg', 0.7);
    return { image, thumb, width: 1600, height: 1200 };
  };
  S.record = async (p, order, files, over) => {
    const buf = new Uint8Array(await files.image.arrayBuffer());
    return Object.assign({ photoId: U.uuid(), productKey: p.key, collection: p.collection, order, primary: order === 1, state: 'attached', rev: 1, addedAt: U.now(), modifiedAt: U.now(), source: 'synthetic',
      contentHash: await U.sha256(buf.buffer), crc32: U.crc32(buf), bytes: buf.length, width: files.width, height: files.height, edit: null, identityAtCapture: p.identity, original: null }, over || {});
  };

  /** Fill the device with invented photographs up to roughly targetBytes. Safe to stop at any point: each photograph is stored whole or not at all. */
  S.generate = async (targetBytes, opt) => {
    opt = opt || {}; const prods = S.products(), rnd = U.rng(opt.seed || 20270101), avg = opt.avgBytes || 600 * 1024, t0 = performance.now();
    const existing = await D.all('photos'), perProduct = new Map(); let total = 0;
    for (const r of existing) { if (r.deleted) continue; perProduct.set(r.productKey, Math.max(perProduct.get(r.productKey) || 0, r.order)); total += r.bytes + (r.original ? r.original.bytes : 0); }
    await D.tx(['identities'], 'readwrite', (tx) => { for (const p of prods) tx.objectStore('identities').put({ key: p.key, collection: p.collection, id: p.id, state: 'active', snapshot: p.identity, firstSeen: U.now() }); });
    let made = 0, i = existing.length, prev = null; const start = total;
    while (total < targetBytes) {
      if (opt.cancel && opt.cancel()) break;
      const p = prods[i % prods.length], order = (perProduct.get(p.key) || 0) + 1, size = Math.round(avg * (0.6 + rnd() * 0.9)); let files, over = {};
      if (prev && i % 40 === 7) { files = prev.files; over.note = 'same image as another product'; }            /* identical picture, separate association */
      else files = await S.makeImage(p, order, size);
      if (i % 20 === 3) over.state = 'withheld'; else if (i % 20 === 9) over.state = 'unmatched'; else if (i % 20 === 13) over.state = 'archived'; else if (i % 20 === 17) { over.state = 'removed'; over.removedAt = U.now(); }
      if (i % 25 === 5) over.edit = { crop: [0.1, 0.05, 0.8, 0.9], quarterTurns: 1, straightenDegrees: 1.5, reposition: [0.5, 0.4, 1.2] };
      const rec = await S.record(p, order, files, over), store = { image: files.image, thumb: files.thumb };
      if (i % 25 === 5) { const o = await S.makeImage(p, order, Math.round(size * 0.9)); store.original = o.image; const ob = new Uint8Array(await o.image.arrayBuffer()); rec.original = { contentHash: await U.sha256(ob.buffer), bytes: ob.length, crc32: U.crc32(ob) }; }
      await D.savePhoto(rec, store);
      perProduct.set(p.key, order); total += rec.bytes + (rec.original ? rec.original.bytes : 0); made++; i++; prev = { files };
      if (opt.progress && made % 5 === 0) { opt.progress({ made, bytes: total - start, target: targetBytes - start }); await U.sleep(0); }
    }
    await LAB.archive.bumpLedger();
    return { made, bytes: total - start, totalBytes: total, ms: performance.now() - t0 };
  };

  /** Changes that leave every image file untouched but must still count as "needs backup". */
  S.metadataChanges = async () => {
    const recs = (await D.all('photos')).filter((r) => r.state === 'attached' && !r.deleted).sort((a, b) => (a.productKey + '|' + String(a.order).padStart(3, '0') < b.productKey + '|' + String(b.order).padStart(3, '0') ? -1 : 1));
    const done = [], ids = [], upd = (id, ch) => { ids.push(id); return D.updatePhoto(id, ch); };
    const first = new Map(); for (const r of recs) if (!first.has(r.productKey)) first.set(r.productKey, r); const o = [...first.values()];
    if (o.length >= 6) {
      await upd(o[0].photoId, { productKey: o[1].productKey, collection: o[1].collection, order: 2, primary: false }); done.push('one photograph reassigned from ' + o[0].productKey + ' to ' + o[1].productKey);
      await upd(o[0].photoId, { order: 1, primary: true }); await upd(o[1].photoId, { order: 2, primary: false }); done.push('primary photograph and order changed on ' + o[1].productKey);
      await upd(o[2].photoId, { state: 'removed', removedAt: U.now() }); done.push('one photograph removed (kept in Recently Removed)');
      await upd(o[3].photoId, { state: 'archived' }); done.push('one photograph archived');
      await upd(o[4].photoId, { edit: { crop: [0, 0, 1, 1], quarterTurns: 2, straightenDegrees: -0.8, reposition: [0.5, 0.5, 1] } }); done.push('editing information changed on one photograph');
      await upd(o[5].photoId, { identityAtCapture: Object.assign({}, o[5].identityAtCapture, { corrected: 'spelling' }) }); done.push('identity correction recorded on one photograph');
    }
    await LAB.archive.bumpLedger();
    return { done, ids: [...new Set(ids)] };
  };
})();
