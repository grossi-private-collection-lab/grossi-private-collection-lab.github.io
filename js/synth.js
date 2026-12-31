/* Grossi Lab: an invented collection and invented photographs. Nothing here comes from a real collection. */
(function () {
  'use strict';
  const LAB = window.LAB, U = LAB.util, D = LAB.db;
  const S = (LAB.synth = {});
  const pad = (n, w) => String(n).padStart(w, '0');

  /** The invented products of the public example workbook (synthetic-workbook.xlsx), so the example package can be tried here. */
  const EXAMPLE = {
    'wine:W001': ['Castello Finto', 'Riserva Uno', 2015, 750], 'wine:W002': ['Castello Finto', 'Rosso Due', 2019, 750], 'wine:W003': ['Domaine Imaginaire', 'Cuvée Trois', 2021, 750], 'wine:W004': ['Bodega Inventada', 'Tinto Cuatro', 2012, 750], 'wine:W005': ['Bodega Inventada', 'Gran Cinco', 2018, 750], 'wine:W006': ['Weingut Erfunden', 'Sechs <b>Bold</b> & "Quoted"', 2020, 750],
    'liquor:L001': ['Glen Fabricated', '12 Year Old', 750, '12 Year Old'], 'liquor:L002': ['Glen Fabricated', 'Cask Strength', 750], 'liquor:L003': ['Ron Ficticio', 'Añejo', 750], 'liquor:L004': ['Maison Inventée', 'Trio Coffret (3 × 200 mL)', 600, null, null, null, null, null, null, 'Yes', 3], 'liquor:L005': ['Destilería Ejemplo', 'Reposado', 750],
    'cigars:1': ['Flor de Prueba', 'Robusto', 'Robusto', '5 x 50', 5, 50, 'Test Leaf'], 'cigars:2': ['Flor de Prueba', 'Torpedo', 'Torpedo', '5 x 50', 5, 50, 'Test Leaf'], 'cigars:3': ['Casa Ejemplo', 'Corona', 'Robusto', '5 x 50', 5.5, 42, 'Test Leaf'], 'cigars:4': ['Casa Ejemplo', 'Selección del Fundador Edición Limitada No. 4', 'Robusto', '5 x 50', 7, 48, 'Test Leaf'],
    'cigars:5': ['Tabacos Inventados', 'Toro', 'Robusto', '5 x 50', 5, 50, 'Test Leaf'], 'cigars:6': ['Tabacos Inventados', 'Petit', 'Robusto', '5 x 50', 3.5, 20, 'Test Leaf'], 'cigars:7': ['Vega Simulada', 'Gordo', 'Robusto', '5 x 50', 6, 60, 'Test Leaf'], 'cigars:8': ['Vega Simulada', 'Lancero', 'Robusto', '5 x 50', 7.5, 38, 'Test Leaf'],
  };
  /** 216 invented products shaped like the real workbook: 33 wines, 40 spirits (two numbers inactive), 143 cigars. Identity fields carry the workbook's own column names. */
  S.products = () => {
    const out = [], add = (collection, id, values) => { const key = collection + ':' + id, v = EXAMPLE[key] || values, identity = {}; LAB.identity.FIELDS[collection].forEach((f, n) => { identity[f] = v[n] === undefined ? null : v[n]; }); out.push({ key, collection, id: String(id), identity }); };
    for (let i = 1; i <= 33; i++) add('wine', 'W' + pad(i, 3), ['Test Winery ' + pad((i % 11) + 1, 2), 'Sample Red ' + String.fromCharCode(64 + ((i % 7) + 1)), 2010 + (i % 12), i % 9 === 0 ? 1500 : 750]);
    for (let i = 1; i <= 42; i++) { if (i === 19 || i === 34) continue; add('liquor', 'L' + pad(i, 3), ['Test Distillery ' + pad((i % 9) + 1, 2), 'Sample Malt ' + i, 750, (8 + (i % 6) * 2) + ' Year', null, null, null, i % 5 === 0 ? 'Batch 1-' + i : null, null, i === 35 || i === 42 ? 'Yes' : null, i === 35 || i === 42 ? 3 : null]); }
    const L = [[5, '5'], [6, '6'], [5.5, '5½'], [7, '7'], [6.125, '6⅛']];
    for (let i = 1; i <= 143; i++) add('cigars', i, ['Test Cigar Co. ' + pad((i % 13) + 1, 2), 'Sample Line ' + i, ['Robusto', 'Toro', 'Corona', 'Churchill'][i % 4], L[i % 5][1] + ' × ' + (48 + (i % 7)), L[i % 5][0], 48 + (i % 7), ['Natural', 'Maduro'][i % 2]]);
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
      contentHash: await U.sha256(buf.buffer), crc32: U.crc32(buf), bytes: buf.length, width: files.width, height: files.height, edit: null, display: LAB.versions.DISPLAY(), identityAtCapture: p.identity, original: null }, over || {});
  };

  /** Invented scenes for judging presentation: one bottle, one cigar with counter around it, several identical cigars, a box, a close-up. */
  S.SCENES = { bottle: [1280, 2048, 'single'], cigar: [1536, 2048, 'single'], cigars: [2048, 1536, 'group'], box: [2048, 1365, 'presentation'], band: [1600, 1600, 'closeup'], label: [1536, 2048, 'label'] };
  S.scene = (kind, text, seed) => {
    const [w, h] = S.SCENES[kind], c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'), rnd = U.rng(seed || 5), font = (n, b) => { g.font = (b ? 'bold ' : '') + n + 'px -apple-system, Helvetica, Arial, sans-serif'; };
    const bg = g.createLinearGradient(0, 0, w, h); bg.addColorStop(0, '#b9ada0'); bg.addColorStop(1, '#8e8175'); g.fillStyle = bg; g.fillRect(0, 0, w, h);          /* a stone counter */
    for (let i = 0; i < 260; i++) { g.fillStyle = 'rgba(' + (rnd() < 0.5 ? '60,48,40' : '240,232,222') + ',' + (0.04 + rnd() * 0.1).toFixed(3) + ')'; g.beginPath(); g.ellipse(rnd() * w, rnd() * h, 4 + rnd() * 46, 2 + rnd() * 14, rnd() * 3, 0, 7); g.fill(); }
    const rr = (x, y, ww, hh, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + ww, y, x + ww, y + hh, r); g.arcTo(x + ww, y + hh, x, y + hh, r); g.arcTo(x, y + hh, x, y, r); g.arcTo(x, y, x + ww, y, r); g.closePath(); };
    const stick = (cx, top, len, wide, tone) => { g.save(); g.shadowColor = 'rgba(0,0,0,.45)'; g.shadowBlur = 30; g.shadowOffsetX = 14; const lg = g.createLinearGradient(cx - wide / 2, 0, cx + wide / 2, 0); lg.addColorStop(0, tone[0]); lg.addColorStop(0.4, tone[1]); lg.addColorStop(1, tone[0]); g.fillStyle = lg; rr(cx - wide / 2, top, wide, len, wide / 2.2); g.fill(); g.restore(); g.fillStyle = '#8f1d1d'; g.fillRect(cx - wide / 2 - 2, top + len * 0.17, wide + 4, len * 0.1); g.fillStyle = '#e8c878'; g.fillRect(cx - wide / 2 - 2, top + len * 0.17, wide + 4, 8); g.fillRect(cx - wide / 2 - 2, top + len * 0.27 - 8, wide + 4, 8); };
    const T = [['#4a2c18', '#7d5231'], ['#33200f', '#5b3b22']][seed ? seed % 2 : 0]; g.textAlign = 'center'; g.textBaseline = 'middle';
    if (kind === 'cigar') stick(w / 2, h * 0.14, h * 0.7, w * 0.12, T);
    else if (kind === 'cigars') for (let i = 0; i < 6; i++) stick(w * (0.17 + i * 0.132), h * 0.13 + (i % 2) * 14, h * 0.72, w * 0.095, T);
    else if (kind === 'bottle') { g.fillStyle = '#1a1310'; rr(w * 0.31, h * 0.33, w * 0.38, h * 0.6, 60); g.fill(); g.fillRect(w * 0.44, h * 0.1, w * 0.12, h * 0.27); g.fillStyle = '#8a6a2a'; g.fillRect(w * 0.43, h * 0.06, w * 0.14, h * 0.09); g.fillStyle = '#efe7d6'; g.fillRect(w * 0.33, h * 0.5, w * 0.34, h * 0.27); g.fillStyle = '#2a2118'; font(52, true); g.fillText('SYNTHETIC', w / 2, h * 0.57); font(40); g.fillText(text || '', w / 2, h * 0.63, w * 0.32); }
    else if (kind === 'box') { g.save(); g.shadowColor = 'rgba(0,0,0,.5)'; g.shadowBlur = 50; g.fillStyle = '#5a3820'; rr(w * 0.1, h * 0.16, w * 0.8, h * 0.68, 20); g.fill(); g.restore(); for (let i = 0; i < 10; i++) stick(w * (0.16 + i * 0.0755), h * 0.24, h * 0.52, w * 0.062, T); }
    else { g.fillStyle = kind === 'band' ? '#8f1d1d' : '#efe7d6'; rr(w * 0.12, h * 0.2, w * 0.76, h * 0.55, 30); g.fill(); g.fillStyle = kind === 'band' ? '#f1dfae' : '#2a2118'; font(110, true); g.fillText('SYNTHETIC', w / 2, h * 0.4, w * 0.7); font(64); g.fillText(kind === 'band' ? 'band close-up' : 'back label · 0123456789', w / 2, h * 0.55, w * 0.7); }
    g.fillStyle = 'rgba(30,20,14,.85)'; font(Math.round(h * 0.022)); g.fillText('SYNTHETIC TEST IMAGE' + (text ? ' · ' + text : ''), w / 2, h * 0.975); return c;
  };

  /** Fill the device with invented photographs up to roughly targetBytes. Safe to stop at any point: each photograph is stored whole or not at all. */
  S.generate = async (targetBytes, opt) => {
    opt = opt || {}; const prods = S.products(), rnd = U.rng(opt.seed || 20270101), avg = opt.avgBytes || 600 * 1024, t0 = performance.now();
    const existing = await D.all('photos'), perProduct = new Map(); let total = 0;
    for (const r of existing) { if (r.deleted) continue; perProduct.set(r.productKey, Math.max(perProduct.get(r.productKey) || 0, r.order)); total += r.bytes + (r.original ? r.original.bytes : 0); }
    await LAB.library.ensureIdentities(prods);
    let made = 0, i = existing.length, prev = null; const start = total;
    while (total < targetBytes) {
      if (opt.cancel && opt.cancel()) break;
      const p = prods[i % prods.length], order = (perProduct.get(p.key) || 0) + 1, size = Math.round(avg * (0.6 + rnd() * 0.9)); let files, over = {};
      if (prev && i % 40 === 7) { files = prev.files; over.note = 'same image as another product'; }            /* identical picture, separate association */
      else files = await S.makeImage(p, order, size);
      if (i % 20 === 3) over.state = 'withheld'; else if (i % 20 === 9) over.state = 'unmatched'; else if (i % 20 === 13) over.state = 'archived'; else if (i % 20 === 17) { over.state = 'removed'; over.removedAt = U.now(); }
      if (i % 25 === 5) { over.edit = { crop: [0.1, 0.05, 0.8, 0.9], quarterTurns: 1, straightenDegrees: 1.5 }; over.display = { mode: 'fill', position: [0.5, 0.4] }; }
      const rec = await S.record(p, order, files, over), store = { image: files.image, thumb: files.thumb };
      if (i % 25 === 5) { const o = await S.makeImage(p, order, Math.round(size * 0.9)); store.original = o.image; const ob = new Uint8Array(await o.image.arrayBuffer()); rec.original = { contentHash: await U.sha256(ob.buffer), bytes: ob.length, crc32: U.crc32(ob) }; }
      await D.savePhoto(rec, store);
      perProduct.set(p.key, order); total += rec.bytes + (rec.original ? rec.original.bytes : 0); made++; i++; prev = { files };
      if (opt.progress && made % 5 === 0) { opt.progress({ made, bytes: total - start, target: targetBytes - start }); await U.sleep(0); }
    }
    return { made, bytes: total - start, totalBytes: total, ms: performance.now() - t0 };
  };

  /** Changes that leave every image file untouched but must still count as "needs backup". */
  S.metadataChanges = async () => {
    const recs = (await D.all('photos')).filter((r) => r.state === 'attached' && !r.deleted).sort((a, b) => (a.productKey + '|' + String(a.order).padStart(3, '0') < b.productKey + '|' + String(b.order).padStart(3, '0') ? -1 : 1));
    const done = [], ids = [], upd = (id, ch) => { ids.push(id); return D.updatePhoto(id, ch); };
    const first = new Map(); for (const r of recs) if (!first.has(r.productKey)) first.set(r.productKey, r); const o = [...first.values()];
    if (o.length >= 6) {
      await upd(o[0].photoId, { productKey: o[1].productKey, collection: o[1].collection, order: 900, primary: false }); done.push('one photograph reassigned from ' + o[0].productKey + ' to ' + o[1].productKey);
      await upd(o[0].photoId, { order: 1, primary: true }); await upd(o[1].photoId, { order: 900, primary: false }); done.push('primary photograph and order changed on ' + o[1].productKey);
      await upd(o[2].photoId, { state: 'removed', removedAt: U.now() }); done.push('one photograph removed (kept in Recently Removed)');
      await upd(o[3].photoId, { state: 'archived' }); done.push('one photograph archived');
      await upd(o[4].photoId, { edit: { crop: [0, 0, 1, 1], quarterTurns: 2, straightenDegrees: -0.8 } }); done.push('crop and straightening changed on one photograph');
      await upd(o[5].photoId, { identityDecision: { status: 'confirmed', by: 'owner' } }); done.push('identity confirmed on one photograph');
      if (o[6]) { await upd(o[6].photoId, (r) => { r.display = { mode: r.display && r.display.mode === 'fill' ? 'fit' : 'fill', position: [0.35, 0.6] }; }); done.push('Fit or Fill and position changed on one photograph'); }
      await D.updateIdentity(o[5].productKey, { decision: { status: 'confirmed', by: 'owner' } });
    }
    return { done, ids: [...new Set(ids)] };
  };
})();
