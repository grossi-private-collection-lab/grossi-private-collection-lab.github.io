/* Grossi Lab: photograph archive, format version 1. Build, self-check, verify a saved copy, restore, and compare.
   Layout: README.txt, index.json, index.csv, ledger.json, photos/…, pre-edit/…, unmatched/…, archived/…, removed/…, END.json (always last). */
(function () {
  'use strict';
  const LAB = window.LAB, U = LAB.util, D = LAB.db, Z = LAB.zip;
  const A = (LAB.archive = { FORMAT: 'grossi-photo-archive', VERSION: 1, prepared: null });
  const FOLDER = { attached: 'photos', withheld: 'photos', history: 'photos', unmatched: 'unmatched', archived: 'archived', removed: 'removed' };
  const idOf = (key) => { const id = key.split(':')[1]; return /^\d+$/.test(id) ? id.padStart(4, '0') : id; };
  const pathOf = (r) => (FOLDER[r.state] || 'photos') + '/' + r.collection + '/' + idOf(r.productKey) + '/' + idOf(r.productKey) + '-' + String(r.order).padStart(2, '0') + '-' + r.photoId.slice(0, 8) + '.jpg';
  const live = (recs) => recs.filter((r) => !r.deleted);

  /** How many identical pictures are attached to more than one product (each association must survive backup and restore). */
  A.sharedImages = async () => { const m = new Map(); for (const r of live(await D.all('photos'))) (m.get(r.contentHash) || m.set(r.contentHash, new Set()).get(r.contentHash)).add(r.productKey); return [...m.values()].filter((s) => s.size > 1).length; };

  A.bumpLedger = async () => D.kv.set('ledgerRev', ((await D.kv.get('ledgerRev')) || 0) + 1);

  /** A short code that changes if any photograph, its product, order, primary flag, state, revision or editing changes. */
  A.fingerprint = async () => {
    const recs = (await D.all('photos')).sort((a, b) => (a.photoId < b.photoId ? -1 : 1)); let bytes = 0;
    const lines = recs.map((r) => { if (r.deleted) return r.photoId + '|deleted|' + r.rev; bytes += r.bytes + (r.original ? r.original.bytes : 0);
      return [r.photoId, r.productKey, r.order, r.primary ? 1 : 0, r.state, r.rev, r.contentHash, r.original ? r.original.contentHash : '', JSON.stringify(r.edit || null), JSON.stringify(r.identityAtCapture || null)].join('|'); });
    const h = await U.sha256(U.enc(lines.join('\n')).buffer);
    return { code: (h.slice(0, 4) + '-' + h.slice(4, 8) + '-' + h.slice(8, 12)).toUpperCase(), photos: live(recs).length, tombstones: recs.length - live(recs).length, bytes };
  };
  A.status = async () => {
    const recs = await D.all('photos'), l = live(recs), by = (s) => l.filter((r) => r.state === s).length;
    const ledgerRev = (await D.kv.get('ledgerRev')) || 0, ledgerProt = (await D.kv.get('ledgerProtectedRev')) || 0;
    return { photographs: l.length, productsPhotographed: new Set(l.filter((r) => r.state === 'attached').map((r) => r.productKey)).size, bytes: l.reduce((n, r) => n + r.bytes + (r.original ? r.original.bytes : 0), 0),
      awaitingBackup: recs.filter((r) => !(r.protectedRev >= r.rev)).length, ledgerAwaitingBackup: ledgerRev > ledgerProt, withheld: by('withheld'), unmatched: by('unmatched'), archived: by('archived'), removed: by('removed'), tombstones: recs.length - l.length,
      lastExport: (await D.kv.get('lastExport')) || null, lastVerified: (await D.kv.get('lastVerified')) || null };
  };
  /** Confirm every record has its files. deep = also recompute every checksum. */
  A.integrity = async (deep) => {
    const recs = live(await D.all('photos')), problems = []; let checked = 0;
    for (const r of recs) {
      const d = await D.get('photoData', r.photoId);
      if (!d || !d.image) { problems.push(r.photoId + ': image file missing'); continue; }
      const img = U.asBlob(d.image); if (img.size !== r.bytes) problems.push(r.photoId + ': image size differs');
      else if (deep && (await U.sha256(img)) !== r.contentHash) problems.push(r.photoId + ': image checksum differs');
      if (r.original) { if (!d.original) problems.push(r.photoId + ': original missing'); else if (deep && (await U.sha256(U.asBlob(d.original))) !== r.original.contentHash) problems.push(r.photoId + ': original checksum differs'); }
      checked++;
    }
    const dataCount = await D.count('photoData'); if (dataCount > recs.length) problems.push((dataCount - recs.length) + ' stored file set(s) without a record');
    return { ok: problems.length === 0, checked, deep: !!deep, problems: problems.slice(0, 20), problemCount: problems.length };
  };

  const README = (ix) => ['GROSSI LAB — TEST PHOTOGRAPH ARCHIVE', '', 'This archive was made by the Grossi Lab test tool. It contains invented test images only.', '',
    'Format: ' + A.FORMAT + ', version ' + ix.formatVersion, 'Archive: ' + ix.archiveId, 'Created: ' + ix.createdAt, 'Volume ' + ix.volume.number + ' of ' + ix.volume.of, '',
    'USING THIS ARCHIVE WITHOUT THE APP', '- The photographs are ordinary JPEG files in the folders photos, unmatched, archived and removed.', '- Where a photograph was edited, the picture as it was before editing is in the folder pre-edit. It is a reduced working copy with camera data removed, not the camera file.', '- Each is filed under its collection and product ID, for example photos/wine/W012/.',
    '- index.csv lists every photograph with its product, order, primary flag and checksum. It opens in Excel or Numbers.', '- index.json is the same information for software. ledger.json holds the product identity records.',
    '- END.json is written last. If it is missing, the archive is incomplete.', ix.volume.of > 1 ? '- This is one of ' + ix.volume.of + ' volumes. All are needed for a complete restore: ' + ix.volume.files.join(', ') : '- This archive is complete in one file.', ''].join('\r\n');
  const csvCell = (v) => { const s = v == null ? '' : String(v); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const CSV = (ix) => [['collection', 'product_id', 'product_key', 'photo_order', 'primary', 'state', 'file', 'volume', 'bytes', 'sha256', 'photo_id', 'revision', 'product_description'].join(',')]
    .concat(ix.photos.map((p) => [p.collection, p.productKey.split(':')[1], p.productKey, p.order, p.primary ? 'yes' : '', p.state, p.file, p.volume, p.bytes, p.contentHash, p.photoId, p.rev, Object.values(p.identityAtCapture || {}).join(' · ')].map(csvCell).join(','))).join('\r\n') + '\r\n';

  /** A stored file that is only fetched from the database at the moment it is written, so a large library is never all in memory. */
  const lazy = (photoId, which, size) => ({ lazy: true, size, get: async () => { const d = await D.get('photoData', photoId); if (!d || !d[which]) throw new Error('A photograph file is missing on this device: ' + photoId); const b = U.asBlob(d[which], 'image/jpeg'); if (b.size !== size) throw new Error('A stored photograph has changed size: ' + photoId); return b; } });
  const piece = async (p) => (p && p.lazy ? p.get() : p);

  /** Plan a full backup as one archive or several volumes. Returns [{name, plan, volume, of}] plus the index summary. */
  A.plan = async (opt) => {
    opt = opt || {}; const recs = await D.all('photos'), idents = await D.all('identities'), archiveId = U.uuid(), createdAt = U.now(), stamp = U.stamp();
    const photos = live(recs).map((r) => ({ photoId: r.photoId, productKey: r.productKey, collection: r.collection, order: r.order, primary: !!r.primary, state: r.state, rev: r.rev, addedAt: r.addedAt, modifiedAt: r.modifiedAt, removedAt: r.removedAt || null, source: r.source,
      contentHash: r.contentHash, crc32: r.crc32, bytes: r.bytes, width: r.width, height: r.height, edit: r.edit || null, identityAtCapture: r.identityAtCapture || null, note: r.note || null, file: pathOf(r),
      preEdit: r.original ? { file: 'pre-edit/' + r.collection + '/' + idOf(r.productKey) + '/' + idOf(r.productKey) + '-' + String(r.order).padStart(2, '0') + '-' + r.photoId.slice(0, 8) + '-pre-edit.jpg', contentHash: r.original.contentHash, bytes: r.original.bytes, crc32: r.original.crc32 } : null, volume: 1 }))
      .sort((a, b) => (a.file < b.file ? -1 : 1));
    const limit = opt.volumeBytes || 0, overhead = 4096 + photos.length * 1500; let vol = 1, used = overhead;
    if (limit) for (const p of photos) { const sz = p.bytes + (p.preEdit ? p.preEdit.bytes : 0) + 200; if (used + sz > limit && used > overhead) { vol++; used = overhead; } p.volume = vol; used += sz; }
    const of = vol, base = (LAB.archive.NAME || 'Grossi Lab Photo Backup') + ' ' + stamp + ' full', names = []; for (let v = 1; v <= of; v++) names.push(of === 1 ? base + '.zip' : base + ' vol ' + v + ' of ' + of + '.zip');
    const fp = await A.fingerprint(), ledgerRev = (await D.kv.get('ledgerRev')) || 0, out = [];
    for (let v = 1; v <= of; v++) {
      const ix = { format: A.FORMAT, formatVersion: A.VERSION, minimumReaderVersion: 1, archiveId, createdAt, kind: 'full', app: { name: 'Grossi Lab', build: LAB.BUILD }, volume: { number: v, of, files: names },
        counts: { photographs: photos.length, tombstones: recs.length - live(recs).length, products: new Set(photos.map((p) => p.productKey)).size }, libraryFingerprint: fp.code, photos,
        tombstones: recs.filter((r) => r.deleted).map((r) => ({ photoId: r.photoId, deletedAt: r.deletedAt, rev: r.rev })), ledger: { rev: ledgerRev }, sections: ['photographs', 'ledger'] };
      const ixBytes = U.enc(JSON.stringify(ix)), plan = new Z.Plan(), add = (n, b) => plan.add(n, b, U.crc32(b)); let files = 0, bytes = 0;
      add('README.txt', U.enc(README(ix))); add('index.json', ixBytes); add('index.csv', U.enc(CSV(ix))); add('ledger.json', U.enc(JSON.stringify({ rev: ledgerRev, identities: idents })));
      for (const p of photos) if (p.volume === v) {
        plan.add(p.file, lazy(p.photoId, 'image', p.bytes), p.crc32); files++; bytes += p.bytes;
        if (p.preEdit) { plan.add(p.preEdit.file, lazy(p.photoId, 'original', p.preEdit.bytes), p.preEdit.crc32); files++; bytes += p.preEdit.bytes; }
      }
      add('END.json', U.enc(JSON.stringify({ format: A.FORMAT, formatVersion: A.VERSION, archiveId, volume: { number: v, of }, indexSha256: await U.sha256(ixBytes.buffer), files, bytes })));
      plan.finish(A.FORMAT + ';v=' + A.VERSION + ';archive=' + archiveId + ';volume=' + v + '/' + of);
      out.push({ name: names[v - 1], plan, volume: v, of });
    }
    return { archiveId, createdAt, volumes: out, photographs: photos.length, fingerprint: fp.code, bytes: out.reduce((n, o) => n + o.plan.size, 0) };
  };

  /** Turn a plan into a real file using the chosen method. */
  A.materialize = async (item, strategy, progress) => {
    const parts = item.plan.parts, type = 'application/zip', total = item.plan.size;
    if (strategy === 'blob') { const all = []; for (const p of parts) all.push(await piece(p)); return new File(all, item.name, { type }); }
    if (strategy === 'memory') {
      const out = new Uint8Array(total); let at = 0;
      for (const p0 of parts) { const p = await piece(p0), b = p instanceof Blob ? new Uint8Array(await p.arrayBuffer()) : p; out.set(b, at); at += b.length; }
      return new File([out], item.name, { type });
    }
    if (!navigator.storage || !navigator.storage.getDirectory) throw new Error('Private file storage is not available in this browser');
    const tmp = 'lab-archive-' + item.volume + '.zip';
    if (strategy === 'opfs-stream') {
      const root = await navigator.storage.getDirectory(), fh = await root.getFileHandle(tmp, { create: true });
      if (!fh.createWritable) throw new Error('Streaming to private file storage from the page is not available in this browser');
      const w = await fh.createWritable(); let at = 0, i = 0;
      try { for (const p0 of parts) { const p = await piece(p0); await w.write(p); at += p.size !== undefined ? p.size : p.byteLength; if (progress && ++i % 50 === 0) progress(at / total); } await w.close(); }
      catch (e) { try { await w.abort(); } catch (x) {} throw e; }
      const f = await fh.getFile(); return new File([f], item.name, { type });
    }
    if (strategy === 'opfs-worker') {
      const w = new Worker('js/worker.js'), ask = (msg) => new Promise((res, rej) => { w.onerror = (e) => rej(new Error(e.message || 'The background writer failed')); w.onmessage = (e) => (e.data.error ? rej(new Error(e.data.error)) : res(e.data)); w.postMessage(msg); });
      try { await ask({ open: tmp }); let batch = [], size = 0, at = 0;
        for (const p0 of parts) { const p = await piece(p0); batch.push(p); size += p.size !== undefined ? p.size : p.byteLength;
          if (batch.length >= 40 || size > 8 * 1048576) { at = (await ask({ write: batch })).at; batch = []; size = 0; if (progress) progress(at / total); } }
        if (batch.length) await ask({ write: batch }); await ask({ close: true }); }
      finally { w.terminate(); }
      const root = await navigator.storage.getDirectory(), f = await (await root.getFileHandle(tmp)).getFile(); return new File([f], item.name, { type });
    }
    throw new Error('Unknown method: ' + strategy);
  };
  A.clearTemp = async () => { try { const root = await navigator.storage.getDirectory(); for await (const [name] of root.entries()) if (name.startsWith('lab-archive-')) await root.removeEntry(name); } catch (e) {} };

  /** Build a full backup, read it back to check it, and keep it ready to save. It is not a backup until saved and verified. */
  A.prepare = async (opt) => {
    opt = opt || {}; const t0 = performance.now(), plan = await A.plan(opt), files = [];
    for (const item of plan.volumes) files.push(await A.materialize(item, opt.strategy || 'blob', opt.progress));
    const built = performance.now() - t0, t1 = performance.now(), check = await A.verify(files, { selfCheck: true });
    A.prepared = { archiveId: plan.archiveId, createdAt: plan.createdAt, files, strategy: opt.strategy || 'blob', photographs: plan.photographs, bytes: plan.bytes, fingerprint: plan.fingerprint, selfCheck: check.ok };
    await D.put('backups', { archiveId: plan.archiveId, createdAt: plan.createdAt, kind: 'full', volumes: files.length, photographs: plan.photographs, bytes: plan.bytes, state: check.ok ? 'generated' : 'failed-self-check', strategy: A.prepared.strategy });
    return Object.assign({}, A.prepared, { files: files.map((f) => ({ name: f.name, size: f.size })), buildMs: built, selfCheckMs: performance.now() - t1, selfCheckFailures: check.failures });
  };
  /** Hand files to the system. The page learns only "finished" or "cancelled", never where the file went. */
  A.save = async (files, how) => {
    if (how === 'share') {
      if (!navigator.share || !navigator.canShare || !navigator.canShare({ files })) throw new Error('This browser cannot hand files to the share sheet');
      await navigator.share({ files });
      await D.kv.set('lastExport', { at: U.now(), files: files.map((f) => f.name), how });
      const b = A.prepared && (await D.get('backups', A.prepared.archiveId)); if (b && b.state === 'generated') { b.state = 'handed-off'; b.handedOffAt = U.now(); await D.put('backups', b); }
      return 'handed to the share sheet';
    }
    for (const f of files) { const a = document.createElement('a'), url = URL.createObjectURL(f); a.href = url; a.download = f.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); await U.sleep(400); }
    await D.kv.set('lastExport', { at: U.now(), files: files.map((f) => f.name), how: 'download' });
    return 'download started';
  };

  /** Read one volume fully: structure, end marker, index checksum, every file's checksum. */
  const readVolume = async (file, failures, progress) => {
    let zip; try { zip = await Z.open(file); } catch (e) { failures.push({ file: file.name, problem: e.message }); return null; }
    let end, ixBytes, ix;
    try { end = JSON.parse(U.dec(await Z.read(zip, 'END.json'))); } catch (e) { failures.push({ file: file.name, problem: 'Incomplete archive: the end marker is missing or damaged' }); return null; }
    try { ixBytes = await Z.read(zip, 'index.json'); } catch (e) { failures.push({ file: file.name, problem: 'The index is missing or damaged' }); return null; }
    if ((await U.sha256(ixBytes.buffer.slice(ixBytes.byteOffset, ixBytes.byteOffset + ixBytes.byteLength))) !== end.indexSha256) { failures.push({ file: file.name, problem: 'The index has been altered: it does not match the end marker' }); return null; }
    try { ix = JSON.parse(U.dec(ixBytes)); } catch (e) { failures.push({ file: file.name, problem: 'The index cannot be read' }); return null; }
    if (ix.format !== A.FORMAT) { failures.push({ file: file.name, problem: 'This is not a Grossi photograph archive' }); return null; }
    if ((ix.minimumReaderVersion || 1) > A.VERSION) { failures.push({ file: file.name, problem: 'This archive needs a newer version of the app (format ' + ix.formatVersion + ')' }); return null; }
    if (end.archiveId !== ix.archiveId || end.volume.number !== ix.volume.number) { failures.push({ file: file.name, problem: 'The end marker belongs to a different archive' }); return null; }
    let checked = 0; const mine = ix.photos.filter((p) => p.volume === ix.volume.number), bad = new Set();
    for (const p of mine) {
      for (const [name, hash, bytes] of [[p.file, p.contentHash, p.bytes]].concat(p.preEdit ? [[p.preEdit.file, p.preEdit.contentHash, p.preEdit.bytes]] : [])) {
        try { const b = await Z.read(zip, name); if (b.length !== bytes || (await U.sha256(b.buffer)) !== hash) throw new Error('Damaged (does not match the index): ' + name); }
        catch (e) { failures.push({ file: file.name, problem: e.message, photoId: p.photoId }); bad.add(p.photoId); }
      }
      if (progress && ++checked % 25 === 0) { progress(checked / mine.length); await U.sleep(0); }
    }
    return { zip, ix, file, bad, checked: mine.length };
  };

  /** Verify archive file(s). mark = record the result as a verified backup (only for files the person picked from where they saved them). */
  A.verify = async (files, opt) => {
    opt = opt || {}; const t0 = performance.now(), failures = [], vols = [];
    for (const f of files) { const v = await readVolume(f, failures, opt.progress); if (v) vols.push(v); }
    const res = { ok: false, selfCheck: !!opt.selfCheck, files: files.map((f) => ({ name: f.name, size: f.size })), failures, archiveId: null, volumes: null, checked: 0, compare: null, ms: 0 };
    if (!vols.length) { res.ms = performance.now() - t0; return res; }
    const ix = vols[0].ix; res.archiveId = ix.archiveId; res.createdAt = ix.createdAt; res.formatVersion = ix.formatVersion; res.fingerprintInArchive = ix.libraryFingerprint;
    for (const v of vols) if (v.ix.archiveId !== ix.archiveId) failures.push({ file: v.file.name, problem: 'This volume belongs to a different backup and was ignored' });
    const same = vols.filter((v) => v.ix.archiveId === ix.archiveId), present = [...new Set(same.map((v) => v.ix.volume.number))].sort((a, b) => a - b), missing = [];
    for (let n = 1; n <= ix.volume.of; n++) if (!present.includes(n)) missing.push(n);
    res.volumes = { of: ix.volume.of, present, missing, names: ix.volume.files }; res.incomplete = missing.length > 0; res.checked = same.reduce((n, v) => n + v.checked, 0); res.photographs = ix.photos.length;
    if (res.incomplete) failures.push({ file: '(set)', problem: 'Incomplete set: missing volume ' + missing.join(', ') + ' of ' + ix.volume.of + ' (' + missing.map((n) => ix.volume.files[n - 1]).join('; ') + ')' });
    res._vols = same; res._ix = ix;
    if (!opt.noCompare) {
      const dev = new Map((await D.all('photos')).map((r) => [r.photoId, r])), bad = new Set(); same.forEach((v) => v.bad.forEach((id) => bad.add(id)));
      const c = { covered: 0, newerOnDevice: 0, newerInArchive: 0, notOnDevice: 0, deletedOnDevice: 0, conflict: 0, notInArchive: 0, unreadable: bad.size }, covered = [], inArchive = new Set();
      for (const p of ix.photos) { inArchive.add(p.photoId); const d = dev.get(p.photoId);
        if (!d) c.notOnDevice++; else if (d.deleted) c.deletedOnDevice++; else if (d.rev === p.rev && d.contentHash === p.contentHash) { if (!bad.has(p.photoId) && present.includes(p.volume)) { c.covered++; covered.push(p.photoId); } }
        else if (d.rev > p.rev) c.newerOnDevice++; else if (d.rev < p.rev) c.newerInArchive++; else c.conflict++; }
      for (const t of ix.tombstones || []) { inArchive.add(t.photoId); const d = dev.get(t.photoId); if (d && d.deleted && d.rev === t.rev) covered.push(t.photoId); }
      for (const [id] of dev) if (!inArchive.has(id)) c.notInArchive++;
      res.compare = c; res.ok = failures.length === 0;
      if (res.ok && opt.mark) {
        await D.tx(['photos'], 'readwrite', (tx) => { const st = tx.objectStore('photos'); for (const id of covered) { const g = st.get(id); g.onsuccess = () => { const r = g.result; if (r) { r.protectedRev = r.rev; st.put(r); } }; } });
        const ledgerRev = (await D.kv.get('ledgerRev')) || 0; if (ix.ledger && ix.ledger.rev === ledgerRev) await D.kv.set('ledgerProtectedRev', ledgerRev);
        const b = (await D.get('backups', ix.archiveId)) || { archiveId: ix.archiveId, createdAt: ix.createdAt, kind: ix.kind, photographs: ix.photos.length };
        Object.assign(b, { state: 'verified', verifiedAt: U.now(), verifiedFiles: res.files, coveredNow: covered.length }); await D.put('backups', b);
        await D.kv.set('lastVerified', { at: U.now(), archiveId: ix.archiveId, files: res.files, photographs: ix.photos.length, coveredNow: covered.length });
      }
    } else res.ok = failures.length === 0;
    res.ms = performance.now() - t0; return res;
  };

  const thumbOf = async (blob) => { try { const bmp = await createImageBitmap(blob), c = document.createElement('canvas'), s = Math.min(1, 320 / Math.max(bmp.width, bmp.height)); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s); c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); if (bmp.close) bmp.close(); return await U.toBlob(c, 'image/jpeg', 0.7); } catch (e) { return null; } };

  /** Restore by merging. Only ever adds: nothing on the device is overwritten, reactivated or deleted. dryRun = report only. */
  A.restore = async (files, opt) => {
    opt = opt || {}; const t0 = performance.now(), v = await A.verify(files, { noCompare: true, progress: opt.verifyProgress });
    const rep = { dryRun: !!opt.dryRun, archiveId: v.archiveId, structureOk: v.ok, incomplete: !!v.incomplete, failures: v.failures.slice(), toAdd: 0, added: 0, alreadyHere: 0, keptNewerOnDevice: 0, newerInArchiveNotApplied: 0, differsSameRevision: 0,
      permanentlyDeletedOnDeviceSkipped: 0, unavailableMissingVolume: 0, damagedSkipped: 0, identicalImageOnAnotherRecord: 0, tombstonesAdded: 0, identitiesAdded: 0, ms: 0 };
    if (!v._ix) { rep.ms = performance.now() - t0; return rep; }
    const ix = v._ix, vols = new Map(v._vols.map((x) => [x.ix.volume.number, x])), bad = new Set(); rep.fingerprintInArchive = ix.libraryFingerprint; v._vols.forEach((x) => x.bad.forEach((id) => bad.add(id)));
    const devRecs = await D.all('photos'), dev = new Map(devRecs.map((r) => [r.photoId, r])), hashes = new Map(); for (const r of devRecs) if (!r.deleted) hashes.set(r.contentHash, r.photoId);
    const clean = v.ok, todo = [];
    for (const p of ix.photos) { const d = dev.get(p.photoId);
      if (d) { if (d.deleted) rep.permanentlyDeletedOnDeviceSkipped++; else if (d.rev === p.rev && d.contentHash === p.contentHash) rep.alreadyHere++; else if (d.rev > p.rev) rep.keptNewerOnDevice++; else if (d.rev < p.rev) rep.newerInArchiveNotApplied++; else rep.differsSameRevision++; continue; }
      if (bad.has(p.photoId)) { rep.damagedSkipped++; continue; } if (!vols.has(p.volume)) { rep.unavailableMissingVolume++; continue; }
      if (hashes.has(p.contentHash)) rep.identicalImageOnAnotherRecord++; else hashes.set(p.contentHash, p.photoId);
      todo.push(p); }
    rep.toAdd = todo.length; if (opt.dryRun) { rep.ms = performance.now() - t0; return rep; }
    await D.kv.set('restoreProgress', { archiveId: ix.archiveId, startedAt: U.now(), added: 0, of: todo.length });
    for (const p of todo) {
      if (opt.interruptAfter != null && rep.added >= opt.interruptAfter) { const e = new Error('Simulated: the restore was interrupted'); e.simulated = true; e.report = rep; throw e; }
      const zip = vols.get(p.volume).zip, img = new Blob([await Z.read(zip, p.file)], { type: 'image/jpeg' }), store = { image: img, thumb: await thumbOf(img) };
      if (p.preEdit) store.original = new Blob([await Z.read(zip, p.preEdit.file)], { type: 'image/jpeg' });
      const rec = { photoId: p.photoId, productKey: p.productKey, collection: p.collection, order: p.order, primary: p.primary, state: p.state, rev: p.rev, addedAt: p.addedAt, modifiedAt: p.modifiedAt, removedAt: p.removedAt || undefined, source: p.source,
        contentHash: p.contentHash, crc32: p.crc32, bytes: p.bytes, width: p.width, height: p.height, edit: p.edit, identityAtCapture: p.identityAtCapture, original: p.preEdit ? { contentHash: p.preEdit.contentHash, bytes: p.preEdit.bytes, crc32: p.preEdit.crc32 } : null, restoredFrom: ix.archiveId };
      if (p.note) rec.note = p.note; if (!rec.removedAt) delete rec.removedAt; if (clean) rec.protectedRev = p.rev;
      await D.savePhoto(rec, store); rep.added++;
      if (rep.added % 10 === 0) { await D.kv.set('restoreProgress', { archiveId: ix.archiveId, startedAt: U.now(), added: rep.added, of: todo.length }); if (opt.progress) opt.progress(rep.added / todo.length); await U.sleep(0); }
    }
    for (const t of ix.tombstones || []) if (!dev.has(t.photoId)) { await D.put('photos', { photoId: t.photoId, deleted: true, deletedAt: t.deletedAt, rev: t.rev, protectedRev: clean ? t.rev : undefined }); rep.tombstonesAdded++; }
    try { const led = JSON.parse(U.dec(await Z.read(v._vols[0].zip, 'ledger.json'))), have = new Set((await D.all('identities')).map((i) => i.key)), add = led.identities.filter((i) => !have.has(i.key));
      if (add.length) await D.tx(['identities'], 'readwrite', (tx) => { for (const i of add) tx.objectStore('identities').put(i); }); rep.identitiesAdded = add.length;
      const cur = (await D.kv.get('ledgerRev')) || 0; if (led.rev > cur) { await D.kv.set('ledgerRev', led.rev); if (clean && !devRecs.length) await D.kv.set('ledgerProtectedRev', led.rev); } } catch (e) { rep.failures.push({ file: 'ledger.json', problem: e.message }); }
    await D.del('kv', 'restoreProgress'); await D.log({ op: 'restore', archiveId: ix.archiveId, added: rep.added });
    rep.ms = performance.now() - t0; return rep;
  };

  /** Deliberately defective copies of an archive, to confirm each defect is detected. */
  A.damaged = async (file) => {
    const zip = await Z.open(file), names = [...zip.entries.keys()], photo = names.find((n) => /^(photos|unmatched|archived|removed)\//.test(n)), e = zip.entries.get(photo);
    const h = new DataView(await file.slice(e.offset, e.offset + 30).arrayBuffer()), at = e.offset + 30 + h.getUint16(26, true) + h.getUint16(28, true) + Math.floor(e.csize / 2);
    const byte = new Uint8Array(await file.slice(at, at + 1).arrayBuffer()); byte[0] ^= 0xff;
    const rebuild = async (mutate) => { const plan = new Z.Plan();
      for (const n of names) { const en = zip.entries.get(n), hh = new DataView(await file.slice(en.offset, en.offset + 30).arrayBuffer()), s = en.offset + 30 + hh.getUint16(26, true) + hh.getUint16(28, true);
        let src = file.slice(s, s + en.csize), crc = en.crc; const m = mutate(n, src); if (m === null) continue; if (m) { src = m; crc = U.crc32(m); } plan.add(n, src, crc); }
      plan.finish(zip.comment); return plan.parts; };
    const ixBytes = await Z.read(zip, 'index.json'), ix = JSON.parse(U.dec(ixBytes)); ix.photos[0].productKey = 'wine:W999'; const alteredIx = U.enc(JSON.stringify(ix));
    return [
      { defect: 'cut short (the end of the file is missing)', expect: /end of the archive is missing|incomplete|points past/i, file: new File([file.slice(0, Math.max(100, file.size - 4096))], 'DAMAGED cut short.zip', { type: 'application/zip' }) },
      { defect: 'one byte changed inside a photograph', expect: /checksum does not match|does not match the index|Damaged/i, file: new File([file.slice(0, at), byte, file.slice(at + 1)], 'DAMAGED one byte.zip', { type: 'application/zip' }) },
      { defect: 'index altered (a photograph pointed at a different product)', expect: /index has been altered/i, file: new File(await rebuild((n) => (n === 'index.json' ? alteredIx : undefined)), 'DAMAGED index altered.zip', { type: 'application/zip' }) },
      { defect: 'one photograph file missing', expect: /Missing from the archive/i, file: new File(await rebuild((n) => (n === photo ? null : undefined)), 'DAMAGED file missing.zip', { type: 'application/zip' }) },
      { defect: 'end marker missing (export interrupted before finishing)', expect: /end marker is missing/i, file: new File(await rebuild((n) => (n === 'END.json' ? null : undefined)), 'DAMAGED no end marker.zip', { type: 'application/zip' }) },
    ];
  };
})();
(function () {
  'use strict';
  const LAB = window.LAB, U = LAB.util, D = LAB.db, A = LAB.archive;
  /** "Empty Recently removed": the image files go, and a small marker stays so an older backup cannot bring them back unnoticed. */
  A.emptyRemoved = async () => {
    const gone = (await D.all('photos')).filter((r) => !r.deleted && r.state === 'removed');
    if (gone.length) await D.tx(['photos', 'photoData'], 'readwrite', (tx) => { for (const r of gone) { tx.objectStore('photos').put({ photoId: r.photoId, deleted: true, deletedAt: U.now(), rev: r.rev + 1 }); tx.objectStore('photoData').delete(r.photoId); } });
    return gone.length;
  };
})();
