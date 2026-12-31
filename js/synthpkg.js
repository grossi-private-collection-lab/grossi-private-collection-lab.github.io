/* Grossi Lab: makes invented photograph packages in the external import format, so the import can be tested on a phone with no real pictures. */
(function () {
  'use strict';
  const LAB = window.LAB, U = LAB.util, S = LAB.synth, Z = LAB.zip, K = (LAB.synthpkg = {});
  const entry = async (blob, w, h, e) => { const b = new Uint8Array(await blob.arrayBuffer()); return { data: blob, crc: U.crc32(b), m: Object.assign({ sha256: await U.sha256(b.buffer), bytes: b.length, width: w, height: h }, e) }; };
  const wrap = (list, packageId, notes, name) => { const plan = new Z.Plan(), add = (n, t) => { const b = U.enc(t); plan.add(n, b, U.crc32(b)); };
    add('manifest.json', JSON.stringify({ format: 'grossi-photo-import', version: 1, packageId, created: U.now(), preparedBy: 'Grossi Lab (synthetic)', workbook: { name: 'Synthetic workbook A' }, notes, photos: list.map((x) => x.m) }, null, 1));
    for (const x of list) if (!x.missing) plan.add(x.m.file, x.data, x.crc); plan.finish(); return new File(plan.parts, name, { type: 'application/zip' }); };
  /** What the trial package must produce in an empty lab holding synthetic workbook A. */
  K.EXPECT = { attach: 14, withheld: 3, unmatched: 2, notImported: 2, primaryToSet: 9, samePicture: 1 };
  /** Twenty-one entries covering the cases to be tested. change(list) can alter it for a particular test. */
  K.trial = async (change, packageId) => {
    const rows = LAB.workbook.edition('A').rows, list = []; let seed = 3;
    const pic = async (scene, text) => { const c = S.scene(scene, text, seed++), [w, h, shows] = S.SCENES[scene]; return { blob: await U.toBlob(c, 'image/jpeg', 0.86), w, h, shows }; };
    const put = async (p, key, order, primary, more) => { const [c, id] = key.split(':'); list.push(await entry(p.blob, p.w, p.h, Object.assign({ file: 'photos/' + c + '/' + id + '/' + id + '-' + String(order).padStart(2, '0') + '.jpg', collection: c, id, match: 'confirmed', identity: rows[key], order, primary, shows: p.shows }, more))); };
    await put(await pic('bottle', 'W001'), 'wine:W001', 1, true); await put(await pic('label', 'W001'), 'wine:W001', 2, false, { note: 'Back label' });
    await put(await pic('bottle', 'W003'), 'wine:W003', 1, true, { display: { mode: 'fill', position: [0.5, 0.6] } });
    await put(await pic('bottle', 'L001'), 'liquor:L001', 1, true);
    await put(await pic('box', 'L004 set'), 'liquor:L004', 1, true); await put(await pic('bottle', 'L004 1 of 3'), 'liquor:L004', 2, false);
    await put(await pic('cigars', 'cigar 1, six together'), 'cigars:1', 1, true, { note: 'Group of identical cigars as the primary photograph' }); await put(await pic('band', 'cigar 1'), 'cigars:1', 2, false); await put(await pic('cigar', 'cigar 1'), 'cigars:1', 3, false);
    await put(await pic('cigar', 'cigar 2'), 'cigars:2', 1, true); await put(await pic('cigars', 'cigar 4'), 'cigars:4', 1, true, { display: { mode: 'fill', position: [0.35, 0.5] } });
    const same = await pic('cigars', 'cigars 5 and 6'); await put(same, 'cigars:5', 1, true); await put(same, 'cigars:6', 1, true);
    await put(await pic('cigar', 'cigar 5'), 'cigars:5', 2, false);
    await put(await pic('cigar', 'cigar 7?'), 'cigars:7', 1, false, { file: 'review/cigars/unsure.jpg', match: 'uncertain', note: 'Band partly hidden' });
    const u = await pic('bottle', 'not readable'); list.push(await entry(u.blob, u.w, u.h, { file: 'review/unknown/unidentified.jpg', collection: null, id: null, match: 'none', shows: 'single', note: 'No product could be identified' }));
    await put(await pic('bottle', 'W005'), 'wine:W005', 1, true, { identity: Object.assign({}, rows['wine:W005'], { Vintage: 2013 }) });          /* right ID, wrong vintage */
    await put(await pic('bottle', 'W006'), 'wine:W006', 1, true, { identity: rows['wine:W002'] });                                                  /* the identity of another product */
    await put(await pic('bottle', 'W099'), 'wine:W001', 1, true, { file: 'photos/wine/W099/W099-01.jpg', id: 'W099' });                             /* an ID the workbook does not have */
    await put(await pic('bottle', 'bad ID'), 'wine:W004', 1, true, { file: 'photos/wine/W4/W4-01.jpg', id: 'W4' });                                 /* not an ID at all */
    await put(await pic('bottle', 'altered'), 'liquor:L002', 1, true, { sha256: '0'.repeat(64) });                                                  /* does not match its checksum */
    if (change) await change(list, { pic, put, rows, entry });
    return wrap(list, packageId || 'lab-trial-' + Date.now(), 'Synthetic trial package', 'grossi-photo-import-lab-trial.zip');
  };
  /** A large package, to find how big a file the installed app can read from Files. */
  K.sized = async (megabytes, progress, cancelled) => {
    const w = LAB.workbook.edition('A').rows, keys = Object.keys(w), list = [], target = megabytes * 1048576 * 0.985, orders = {}, scenes = ['bottle', 'cigars', 'cigar', 'box']; let total = 0, i = 0; const cache = {};
    for (const s of scenes) cache[s] = await U.toBlob(S.scene(s, 'size test', 7), 'image/jpeg', 0.86);
    while (total < target && list.length < 1000 && !(cancelled && cancelled())) { const key = keys[i % keys.length], [c, id] = key.split(':'), s = c === 'cigars' ? scenes[1 + (i % 3)] : 'bottle', n = (orders[key] = (orders[key] || 0) + 1), b = await S.padJpeg(cache[s], Math.min(620 * 1024, Math.max(cache[s].size + 200, target - total)));
      list.push(await entry(b, S.SCENES[s][0], S.SCENES[s][1], { file: 'photos/' + c + '/' + id + '/' + id + '-' + String(n).padStart(2, '0') + '.jpg', collection: c, id, match: 'confirmed', identity: w[key], order: n, primary: n === 1, shows: S.SCENES[s][2] })); total += b.size; i++; if (progress && i % 5 === 0) { progress(total / target, i + ' pictures'); await U.sleep(0); } }
    return wrap(list, 'lab-size-' + megabytes + '-' + Date.now(), 'Synthetic size test', 'grossi-photo-import-lab-' + megabytes + 'MB.zip');
  };
})();
