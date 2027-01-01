/* Grossi Lab: photograph archive, format version 1. Build, self-check, verify a saved copy, restore, and compare.
   Layout: README.txt, index.json, index.csv, ledger.json, photos/…, pre-edit/…, unmatched/…, archived/…, removed/…, conflicts/…, END.json (always last). */
(function () {
  'use strict';
  const LAB = window.LAB, U = LAB.util, D = LAB.db, Z = LAB.zip, V = LAB.versions;
  const A = (LAB.archive = { FORMAT: 'grossi-photo-archive', VERSION: 1, prepared: null });
  const FOLDER = { attached: 'photos', withheld: 'photos', history: 'photos', unmatched: 'unmatched', archived: 'archived', removed: 'removed' };
  const idOf = (key) => { const id = (key || 'x:none').split(':')[1]; return /^\d+$/.test(id) ? id.padStart(4, '0') : id; };
  const pathOf = (r) => (FOLDER[r.state] || 'photos') + '/' + (r.collection || 'unknown') + '/' + idOf(r.productKey) + '/' + idOf(r.productKey) + '-' + String(r.order || 0).padStart(2, '0') + '-' + r.photoId.slice(0, 8) + '.jpg';
  const live = (recs) => recs.filter((r) => !r.deleted);

  /** How many identical pictures are attached to more than one product (each association must survive backup and restore). */
  A.sharedImages = async () => { const m = new Map(); for (const r of live(await D.all('photos'))) (m.get(r.contentHash) || m.set(r.contentHash, new Set()).get(r.contentHash)).add(r.productKey); return [...m.values()].filter((s) => s.size > 1).length; };

  /** One code for all identity records: it changes when any product's identity or decision changes. */
  A.ledgerCode = async () => { const l = (await D.all('identities')).sort((a, b) => (a.key < b.key ? -1 : 1)); return l.length ? U.sha256text(l.map((i) => i.key + '|' + i.versionId).join('\n')).slice(0, 24) : ''; };
  const codeOf = (lines) => { const h = U.sha256text(lines.join('\n')); return (h.slice(0, 4) + '-' + h.slice(4, 8) + '-' + h.slice(8, 12)).toUpperCase(); };
  /** A short code that changes if any photograph's image, product, order, primary flag, status, editing, Fit or Fill, position or identity changes.
      Two devices holding the same facts show the same code, whatever route each took to them. */
  A.fingerprint = async () => {
    const recs = (await D.all('photos')).sort((a, b) => (a.photoId < b.photoId ? -1 : 1)), open = (await D.all('conflicts')).filter((c) => c.status === 'open').map((c) => c.conflictId).sort(), l = live(recs);
    return { code: codeOf(recs.map((r) => r.photoId + '|' + r.stateHash).concat(open.map((c) => 'conflict|' + c))), photos: l.length, tombstones: recs.length - l.length, conflicts: open.length, bytes: l.reduce((n, r) => n + r.bytes + (r.original ? r.original.bytes : 0), 0) };
  };
  /** Backed up = a verified archive holds this exact version. A matching revision number or image is not enough. */
  A.covered = (r) => !!r.versionId && r.protectedVersion === r.versionId;
  A.status = async () => {
    const recs = await D.all('photos'), l = live(recs), by = (s) => l.filter((r) => r.state === s).length, cf = (await D.all('conflicts')).filter((c) => c.status === 'open');
    return { photographs: l.length, productsPhotographed: new Set(l.filter((r) => r.state === 'attached').map((r) => r.productKey)).size, bytes: l.reduce((n, r) => n + r.bytes + (r.original ? r.original.bytes : 0), 0),
      awaitingBackup: recs.filter((r) => !A.covered(r)).length + cf.filter((c) => !c.protected).length, ledgerAwaitingBackup: (await A.ledgerCode()) !== ((await D.kv.get('ledgerProtected')) || ''), withheld: by('withheld'), unmatched: by('unmatched'), archived: by('archived'), removed: by('removed'), history: by('history'), tombstones: recs.length - l.length, conflicts: cf.length,
      productsToReview: (await A.productCheck()).length, lastExport: (await D.kv.get('lastExport')) || null, lastVerified: (await D.kv.get('lastVerified')) || null };
  };
  /** Products whose photographs disagree with each other: two primaries, or two photographs claiming the same place. Nothing is changed. */
  A.productCheck = async () => {
    const by = new Map(), out = []; for (const r of live(await D.all('photos'))) if (r.state === 'attached') (by.get(r.productKey) || by.set(r.productKey, []).get(r.productKey)).push(r);
    for (const [key, rs] of by) { const p = rs.filter((r) => r.primary).length, o = new Set(rs.map((r) => r.order)).size; if (p > 1 || o < rs.length) out.push({ productKey: key, primaries: p, sharedPlaces: rs.length - o }); } return out;
  };
  /** The photograph shown first. While two claim to be primary, the one this device already had keeps its place until the person decides. */
  A.primaryOf = (rs) => { const a = rs.filter((r) => r.state === 'attached' && !r.deleted), rank = (r) => (r.primary ? (r.arrived ? 1 : 0) : 2); return a.sort((x, y) => rank(x) - rank(y) || (x.order || 0) - (y.order || 0) || (x.photoId < y.photoId ? -1 : 1))[0] || null; };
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
    '- If the folder conflicts is present, it holds the second version of photographs that were changed differently on two devices and not yet decided.', '- END.json is written last. If it is missing, the archive is incomplete.', ix.volume.of > 1 ? '- This is one of ' + ix.volume.of + ' volumes. All are needed for a complete restore: ' + ix.volume.files.join(', ') : '- This archive is complete in one file.', ''].join('\r\n');
  const csvCell = (v) => { const s = v == null ? '' : String(v); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const CSV = (ix) => [['collection', 'product_id', 'product_key', 'photo_order', 'primary', 'state', 'display', 'file', 'volume', 'bytes', 'sha256', 'photo_id', 'version', 'revision', 'product_description'].join(',')]
    .concat(ix.photos.map((p) => [p.collection, (p.productKey || ':').split(':')[1], p.productKey, p.order, p.primary ? 'yes' : '', p.state, (p.display || V.DISPLAY()).mode, p.file, p.volume, p.bytes, p.contentHash, p.photoId, p.versionId, p.rev, Object.values(p.identityAtCapture || {}).filter((x) => x != null && x !== '').join(' · ')].map(csvCell).join(','))).join('\r\n') + '\r\n';

  /** A stored file that is only fetched from the database at the moment it is written, so a large library is never all in memory. */
  const lazy = (photoId, which, size) => ({ lazy: true, size, get: async () => { const d = await D.get('photoData', photoId); if (!d || !d[which]) throw new Error('A photograph file is missing on this device: ' + photoId); const b = U.asBlob(d[which], 'image/jpeg'); if (b.size !== size) throw new Error('A stored photograph has changed size: ' + photoId); return b; } });
  const piece = async (p) => (p && p.lazy ? p.get() : p);

  /** Plan a full backup as one archive or several volumes. Returns [{name, plan, volume, of}] plus the index summary. */
  A.plan = async (opt) => {
    opt = opt || {}; const recs = await D.all('photos'), idents = await D.all('identities'), archiveId = U.uuid(), createdAt = U.now(), stamp = U.stamp();
    const describe = (r) => ({ photoId: r.photoId, productKey: r.productKey, collection: r.collection, order: r.order, primary: !!r.primary, state: r.state, display: r.display || V.DISPLAY(), shows: r.shows || null, versionId: r.versionId, stateHash: r.stateHash, ancestors: r.ancestors || [], rev: r.rev, hold: r.hold || null, proposed: r.proposed || null, identityDecision: r.identityDecision || null, sourceSha256: r.sourceSha256 || null, addedAt: r.addedAt, modifiedAt: r.modifiedAt, removedAt: r.removedAt || null, source: r.source,
      contentHash: r.contentHash, crc32: r.crc32, bytes: r.bytes, width: r.width, height: r.height, edit: r.edit || null, identityAtCapture: r.identityAtCapture || null, note: r.note || null, file: pathOf(r),
      preEdit: r.original ? { file: 'pre-edit/' + (r.collection || 'unknown') + '/' + idOf(r.productKey) + '/' + idOf(r.productKey) + '-' + String(r.order || 0).padStart(2, '0') + '-' + r.photoId.slice(0, 8) + '-pre-edit.jpg', contentHash: r.original.contentHash, bytes: r.original.bytes, crc32: r.original.crc32 } : null, volume: 1 });
    const photos = live(recs).map(describe).sort((a, b) => (a.file < b.file ? -1 : 1));
    /* undecided conflicts travel with the backup: the other device's version, and its image when that differs. They go in the first volume. */
    const cf = (await D.all('conflicts')).filter((c) => c.status === 'open'), conflicts = cf.map((c) => ({ conflictId: c.conflictId, kind: c.kind, photoId: c.photoId, key: c.key, differences: c.differences, foundAt: c.foundAt, fromArchive: c.fromArchive, other: c.other, file: c.image ? 'conflicts/' + c.conflictId + '.jpg' : null, preEditFile: c.original ? 'conflicts/' + c.conflictId + '-pre-edit.jpg' : null })), cfFiles = [];
    for (const c of cf) for (const [k, sfx] of [['image', ''], ['original', '-pre-edit']]) if (c[k]) { const b = new Uint8Array(await U.asBlob(c[k]).arrayBuffer()); cfFiles.push(['conflicts/' + c.conflictId + sfx + '.jpg', b, await U.sha256(b.buffer)]); }
    const limit = opt.volumeBytes || 0, overhead = 16384 + JSON.stringify(photos).length + photos.length * 520 + JSON.stringify(idents).length + (limit ? cfFiles.reduce((n, f) => n + f[1].length, 0) : 0); let vol = 1, used = overhead;
    if (limit) for (const p of photos) { const sz = p.bytes + (p.preEdit ? p.preEdit.bytes : 0) + 200; if (used + sz > limit && used > overhead) { vol++; used = overhead; } p.volume = vol; used += sz; }
    const of = vol, base = (LAB.archive.NAME || 'Grossi Lab Photo Backup') + ' ' + stamp + ' full', names = []; for (let v = 1; v <= of; v++) names.push(of === 1 ? base + '.zip' : base + ' vol ' + v + ' of ' + of + '.zip');
    const fp = await A.fingerprint(), ledgerCode = await A.ledgerCode(), out = [];
    for (let v = 1; v <= of; v++) {
      const ix = { format: A.FORMAT, formatVersion: A.VERSION, minimumReaderVersion: 1, archiveId, createdAt, kind: 'full', app: { name: 'Grossi Lab', build: LAB.BUILD }, volume: { number: v, of, files: names },
        counts: { photographs: photos.length, conflicts: conflicts.length, tombstones: recs.length - live(recs).length, products: new Set(photos.map((p) => p.productKey)).size }, libraryFingerprint: fp.code, photos,
        tombstones: recs.filter((r) => r.deleted).map((r) => ({ photoId: r.photoId, deleted: true, deletedAt: r.deletedAt, rev: r.rev, versionId: r.versionId, stateHash: r.stateHash, ancestors: r.ancestors || [], productKey: r.productKey, sourceSha256: r.sourceSha256 || null })),
        conflicts, conflictFiles: cfFiles.map((f) => ({ file: f[0], bytes: f[1].length, contentHash: f[2] })), ledger: { code: ledgerCode }, sections: ['photographs', 'ledger', 'conflicts'] };
      const ixBytes = U.enc(JSON.stringify(ix)), plan = new Z.Plan(), add = (n, b) => plan.add(n, b, U.crc32(b)); let files = 0, bytes = 0;
      add('README.txt', U.enc(README(ix))); add('index.json', ixBytes); add('index.csv', U.enc(CSV(ix))); add('ledger.json', U.enc(JSON.stringify({ code: ledgerCode, identities: idents })));
      for (const p of photos) if (p.volume === v) {
        plan.add(p.file, lazy(p.photoId, 'image', p.bytes), p.crc32); files++; bytes += p.bytes;
        if (p.preEdit) { plan.add(p.preEdit.file, lazy(p.photoId, 'original', p.preEdit.bytes), p.preEdit.crc32); files++; bytes += p.preEdit.bytes; }
      }
      if (v === 1) for (const f of cfFiles) { add(f[0], f[1]); files++; bytes += f[1].length; }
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
  A.clearTemp = async () => { try { const root = await navigator.storage.getDirectory(); const names = []; for await (const [name] of root.entries()) if (name.startsWith('lab-archive-')) names.push(name); /* list first: removing while listing can skip some */ for (const n of names) { try { await root.removeEntry(n); } catch (e) {} } } catch (e) {} };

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
    for (const p of ix.photos.concat(ix.tombstones || [])) if (V.hash(p) !== p.stateHash) { failures.push({ file: file.name, problem: 'A record does not agree with its own fingerprint: ' + p.photoId.slice(0, 8), photoId: p.photoId }); bad.add(p.photoId); }
    if (ix.volume.number === 1) for (const f of ix.conflictFiles || []) try { const b = await Z.read(zip, f.file); if ((await U.sha256(b.buffer)) !== f.contentHash) throw new Error('Damaged (does not match the index): ' + f.file); } catch (e) { failures.push({ file: file.name, problem: e.message }); }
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
      const c = { covered: 0, sameFactsOtherHistory: 0, newerOnDevice: 0, newerInArchive: 0, changedOnBoth: 0, notOnDevice: 0, deletedOnDevice: 0, deletedInArchive: 0, notInArchive: 0, unreadable: bad.size }, covered = [], inArchive = new Set(), differing = [];
      for (const p of ix.photos.concat(ix.tombstones || [])) { inArchive.add(p.photoId); const d = dev.get(p.photoId), usable = !bad.has(p.photoId) && (p.deleted || present.includes(p.volume));
        if (!d) { if (!p.deleted) c.notOnDevice++; continue; }
        const rel = V.relate(d, p);
        if (rel === 'same') { if (d.versionId !== p.versionId) c.sameFactsOtherHistory++; else if (usable) { covered.push([p.photoId, p.versionId]); if (!p.deleted) c.covered++; } }
        else if (rel === 'diverged') { c.changedOnBoth++; differing.push({ photoId: p.photoId.slice(0, 8), sameRevisionNumber: d.rev === p.rev, sameImage: d.contentHash === p.contentHash, differs: V.differences(d, p) }); }
        else if (d.deleted) c.deletedOnDevice++; else if (p.deleted) c.deletedInArchive++; else if (rel === 'a-newer') c.newerOnDevice++; else c.newerInArchive++; }
      for (const [id] of dev) if (!inArchive.has(id)) c.notInArchive++;
      res.compare = c; res.differing = differing; res.ok = failures.length === 0;
      if (res.ok && opt.mark) {
        /* marked only if the record is still the version the archive holds */
        await D.tx(['photos', 'conflicts'], 'readwrite', (tx) => { const st = tx.objectStore('photos'), cs = tx.objectStore('conflicts'); for (const [id, ver] of covered) { const g = st.get(id); g.onsuccess = () => { const r = g.result; if (r && r.versionId === ver) { r.protectedVersion = ver; st.put(r); } }; }
          for (const x of ix.conflicts || []) { const g = cs.get(x.conflictId); g.onsuccess = () => { if (g.result) { g.result.protected = true; cs.put(g.result); } }; } });
        const lc = await A.ledgerCode(); if (ix.ledger && ix.ledger.code === lc) await D.kv.set('ledgerProtected', lc);
        const b = (await D.get('backups', ix.archiveId)) || { archiveId: ix.archiveId, createdAt: ix.createdAt, kind: ix.kind, photographs: ix.photos.length };
        Object.assign(b, { state: 'verified', verifiedAt: U.now(), verifiedFiles: res.files, coveredNow: covered.length }); await D.put('backups', b);
        await D.kv.set('lastVerified', { at: U.now(), archiveId: ix.archiveId, files: res.files, photographs: ix.photos.length, coveredNow: covered.length });
      }
    } else res.ok = failures.length === 0;
    res.ms = performance.now() - t0; return res;
  };

  const thumbOf = U.thumb;

  /** A record as an archive describes it, ready to be stored here. */
  const recordFrom = (p, archiveId) => {
    const rec = { photoId: p.photoId, productKey: p.productKey, collection: p.collection, order: p.order, primary: p.primary, state: p.state, display: p.display, rev: p.rev, versionId: p.versionId, stateHash: p.stateHash, ancestors: p.ancestors || [], addedAt: p.addedAt, modifiedAt: p.modifiedAt, source: p.source,
      contentHash: p.contentHash, crc32: p.crc32, bytes: p.bytes, width: p.width, height: p.height, edit: p.edit, identityAtCapture: p.identityAtCapture, original: p.preEdit ? { contentHash: p.preEdit.contentHash, bytes: p.preEdit.bytes, crc32: p.preEdit.crc32 } : null, restoredFrom: archiveId };
    for (const k of ['removedAt', 'note', 'shows', 'hold', 'proposed', 'identityDecision', 'sourceSha256']) if (p[k]) rec[k] = p[k];
    return rec;
  };
  A.conflictId = (photoId, versionId) => U.sha256text(photoId + '|' + versionId).slice(0, 24);
  const jpeg = (b) => new Blob([b], { type: 'image/jpeg' });
  const keepFile = (b) => D.whole(b);
  /** Restore by merging. Adds what is missing. Never overwrites, reactivates or deletes anything here.
      A photograph changed on both sides is kept in both versions and listed for the person to decide.
      dryRun = report only. applyNewer = also bring over photographs that are only newer in the archive (the person asked for it). */
  A.restore = async (files, opt) => {
    opt = opt || {}; const t0 = performance.now(), v = await A.verify(files, { noCompare: true, progress: opt.verifyProgress });
    const rep = { dryRun: !!opt.dryRun, archiveId: v.archiveId, structureOk: v.ok, incomplete: !!v.incomplete, failures: v.failures.slice(), toAdd: 0, added: 0, alreadyHere: 0, keptNewerOnDevice: 0, newerInArchive: 0, newerInArchiveApplied: 0, changedOnBothKeptForReview: 0, conflictsAlreadyListed: 0,
      permanentlyDeletedOnDeviceSkipped: 0, deletedInArchiveNotApplied: 0, unavailableMissingVolume: 0, damagedSkipped: 0, identicalImageOnAnotherRecord: 0, tombstonesAdded: 0, identitiesAdded: 0, identityConflicts: 0, productsToReview: 0, ms: 0 };
    if (!v._ix) { rep.ms = performance.now() - t0; return rep; }
    const ix = v._ix, vols = new Map(v._vols.map((x) => [x.ix.volume.number, x])), bad = new Set(); rep.fingerprintInArchive = ix.libraryFingerprint; v._vols.forEach((x) => x.bad.forEach((id) => bad.add(id)));
    const devRecs = await D.all('photos'), dev = new Map(devRecs.map((r) => [r.photoId, r])), hashes = new Map(), listed = new Map((await D.all('conflicts')).map((c) => [c.conflictId, c])); for (const r of devRecs) if (!r.deleted) hashes.set(r.contentHash, r.photoId);
    const clean = v.ok, todo = [], newer = [], clash = [];
    for (const p of ix.photos) { const d = dev.get(p.photoId), readable = !bad.has(p.photoId) && vols.has(p.volume);
      if (d) { const rel = V.relate(d, p);
        if (rel === 'same') rep.alreadyHere++; else if (rel === 'a-newer') { if (d.deleted) rep.permanentlyDeletedOnDeviceSkipped++; else rep.keptNewerOnDevice++; }
        else if (rel === 'b-newer') { rep.newerInArchive++; if (readable) newer.push([d, p]); }
        else if (listed.has(A.conflictId(p.photoId, p.versionId))) rep.conflictsAlreadyListed++; else if (readable) { rep.changedOnBothKeptForReview++; clash.push([d, p]); }
        if (readable || rel === 'same' || rel === 'a-newer') continue; }
      if (bad.has(p.photoId)) { rep.damagedSkipped++; continue; } if (!vols.has(p.volume)) { rep.unavailableMissingVolume++; continue; }
      if (hashes.has(p.contentHash)) rep.identicalImageOnAnotherRecord++; else hashes.set(p.contentHash, p.photoId);
      todo.push(p); }
    const stones = []; for (const t of ix.tombstones || []) { const d = dev.get(t.photoId); if (!d) { stones.push(t); continue; } const rel = V.relate(d, t); if (rel === 'b-newer') rep.deletedInArchiveNotApplied++; else if (rel === 'diverged') { if (listed.has(A.conflictId(t.photoId, t.versionId))) rep.conflictsAlreadyListed++; else { rep.changedOnBothKeptForReview++; clash.push([d, t]); } } }
    rep.toAdd = todo.length; if (opt.dryRun) { rep.differing = clash.slice(0, 12).map(([d, p]) => ({ photoId: p.photoId.slice(0, 8), sameRevisionNumber: d.rev === p.rev, differs: V.differences(d, p) })); rep.ms = performance.now() - t0; return rep; }
    await D.kv.set('restoreProgress', { archiveId: ix.archiveId, startedAt: U.now(), added: 0, of: todo.length });
    const read = async (p) => { const zip = vols.get(p.volume).zip, image = jpeg(await Z.read(zip, p.file)); return { image, original: p.preEdit ? jpeg(await Z.read(zip, p.preEdit.file)) : null }; };
    const hadPrimary = new Set(devRecs.filter((r) => !r.deleted && r.state === 'attached' && r.primary).map((r) => r.productKey));
    for (const p of todo) {
      if (opt.interruptAfter != null && rep.added >= opt.interruptAfter) { const e = new Error('Simulated: the restore was interrupted'); e.simulated = true; e.report = rep; throw e; }
      const f = await read(p), store = { image: f.image, thumb: await thumbOf(f.image) }; if (f.original) store.original = f.original;
      const rec = recordFrom(p, ix.archiveId); if (clean) rec.protectedVersion = p.versionId; if (rec.primary && hadPrimary.has(rec.productKey)) rec.arrived = true;      /* "arrived" is this device's own note: it never travels */
      await D.savePhoto(rec, store); rep.added++;
      if (rep.added % 10 === 0) { await D.kv.set('restoreProgress', { archiveId: ix.archiveId, startedAt: U.now(), added: rep.added, of: todo.length }); if (opt.progress) opt.progress(rep.added / todo.length); await U.sleep(0); }
    }
    /* changed on both sides: this device's version stays exactly as it is; the archive's version is kept whole beside it */
    for (const [d, p] of clash) {
      const c = { conflictId: A.conflictId(p.photoId, p.versionId), kind: d.deleted ? 'deleted-here' : p.deleted ? 'deleted-there' : 'photograph', photoId: p.photoId, differences: V.differences(d, p), sameRevisionNumber: d.rev === p.rev, sameImage: d.contentHash === p.contentHash, foundAt: U.now(), fromArchive: ix.archiveId, status: 'open', other: p.deleted ? p : Object.assign(recordFrom(p, ix.archiveId)) };
      if (!p.deleted && (d.deleted || d.contentHash !== p.contentHash || ((d.original || {}).contentHash || null) !== ((p.preEdit || {}).contentHash || null))) { const f = await read(p); c.image = await keepFile(f.image); if (f.original) c.original = await keepFile(f.original); }
      await D.put('conflicts', c);
    }
    if (opt.applyNewer) for (const [d, p] of newer) {
      const f = await read(p), rec = recordFrom(p, ix.archiveId); if (clean) rec.protectedVersion = p.versionId; const data = { image: f.image, thumb: await thumbOf(f.image) }; if (f.original) data.original = f.original;
      const now = await D.get('photos', p.photoId); if (!now || V.relate(now, p) !== 'b-newer') continue; await D.savePhoto(rec, data); rep.newerInArchiveApplied++; }
    for (const t of stones) { await D.put('photos', Object.assign({}, t, { deleted: true, protectedVersion: clean ? t.versionId : undefined })); rep.tombstonesAdded++; }
    for (const x of ix.conflicts || []) { if (listed.has(x.conflictId)) continue; const zip = vols.get(1) && vols.get(1).zip, here = x.photoId ? await D.get('photos', x.photoId) : null; if (here && ['same', 'a-newer'].includes(V.relate(here, x.other))) continue; if (!zip && x.file) continue;
      const c = Object.assign({}, x, { status: 'open', protected: clean }); delete c.file; delete c.preEditFile; try { if (x.file) c.image = await keepFile(jpeg(await Z.read(zip, x.file))); if (x.preEditFile) c.original = await keepFile(jpeg(await Z.read(zip, x.preEditFile))); await D.put('conflicts', c); } catch (e) { rep.failures.push({ file: x.file, problem: e.message }); } }
    try { const led = JSON.parse(U.dec(await Z.read(v._vols[0].zip, 'ledger.json'))), have = new Map((await D.all('identities')).map((i) => [i.key, i])), add = [];
      for (const i of led.identities) { const h = have.get(i.key); if (!h) add.push(i); else if (V.relate(h, i) === 'diverged') { const cid = A.conflictId(i.key, i.versionId); if (!(await D.get('conflicts', cid))) { await D.put('conflicts', { conflictId: cid, kind: 'identity', key: i.key, differences: V.differences(h, i), sameRevisionNumber: h.rev === i.rev, foundAt: U.now(), fromArchive: ix.archiveId, status: 'open', other: i }); rep.identityConflicts++; } } else if (opt.applyNewer && V.relate(h, i) === 'b-newer') add.push(i); }
      if (add.length) await D.tx(['identities'], 'readwrite', (tx) => { for (const i of add) tx.objectStore('identities').put(i); }); rep.identitiesAdded = add.length;
      if (clean && led.code === (await A.ledgerCode())) await D.kv.set('ledgerProtected', led.code); } catch (e) { rep.failures.push({ file: 'ledger.json', problem: e.message }); }
    rep.productsToReview = (await A.productCheck()).length;
    await D.del('kv', 'restoreProgress'); await D.log({ op: 'restore', archiveId: ix.archiveId, added: rep.added, conflicts: clash.length });
    rep.ms = performance.now() - t0; return rep;
  };

  /** Decide a conflict. choice: 'here' keeps this device's version, 'other' takes the archive's, 'both' keeps this one and adds the other as a separate photograph.
      Whatever is chosen descends from both versions, so the same conflict is not raised again on either device. */
  A.resolve = async (conflictId, choice) => {
    const c = await D.get('conflicts', conflictId); if (!c || c.status !== 'open') return null; const decided = Object.assign({}, c, { status: 'decided', choice, decidedAt: U.now() }); delete decided.image; delete decided.original;
    if (c.kind === 'identity') { const h = await D.get('identities', c.key), r = Object.assign({}, choice === 'other' ? c.other : h); V.merge(r, h, c.other); await D.tx(['identities', 'conflicts'], 'readwrite', (tx) => { tx.objectStore('identities').put(r); tx.objectStore('conflicts').put(decided); }); return r; }
    const d = await D.get('photos', c.photoId), data = await D.get('photoData', c.photoId), o = c.other; let rec, files = data, extra = null;
    if (choice === 'other' && c.kind === 'deleted-there') { rec = Object.assign({}, d, { state: 'removed', removedAt: U.now(), primary: false }); files = null; }                   /* a deletion elsewhere goes to Recently Removed here, never straight to nothing */
    else if (choice === 'other') { rec = Object.assign({}, o); files = { photoId: c.photoId, image: await keepFile(c.image || data.image) }; if (o.original) files.original = await keepFile(c.original || data.original); const th = await thumbOf(U.asBlob(files.image)); if (th) files.thumb = await keepFile(th); }
    else { rec = Object.assign({}, d); files = null; }                                                    /* the stored files are already right: leave them alone */
    V.merge(rec, d, o); rec.modifiedAt = U.now(); delete rec.protectedVersion; delete rec.arrived;
    if (choice === 'both' && !o.deleted && !d.deleted) {
      const order = 1 + Math.max(0, ...live(await D.all('photos')).filter((r) => r.productKey === o.productKey).map((r) => r.order || 0)), img = c.image || data.image;
      const n = Object.assign({}, o, { photoId: U.uuid(), order, primary: false, note: o.note || 'Kept from two versions', addedAt: U.now(), modifiedAt: U.now(), rev: 1 }); delete n.restoredFrom; V.first(n); extra = [n, { photoId: n.photoId, image: await keepFile(img), original: o.original ? await keepFile(c.original || data.original) : undefined, thumb: await keepFile(await thumbOf(U.asBlob(img))) }];
      if (!extra[1].original) delete extra[1].original; if (!extra[1].thumb) delete extra[1].thumb; }
    await D.tx(['photos', 'photoData', 'conflicts'], 'readwrite', (tx) => { tx.objectStore('photos').put(rec); if (files && !rec.deleted) tx.objectStore('photoData').put(files); if (extra) { tx.objectStore('photos').put(extra[0]); tx.objectStore('photoData').put(extra[1]); } tx.objectStore('conflicts').put(decided); });
    return rec;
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
    if (gone.length) await D.tx(['photos', 'photoData'], 'readwrite', (tx) => { for (const r of gone) { const t = { photoId: r.photoId, deleted: true, deletedAt: U.now(), rev: r.rev, stateHash: r.stateHash, versionId: r.versionId, ancestors: r.ancestors, productKey: r.productKey, sourceSha256: r.sourceSha256 || null }; LAB.versions.next(t); tx.objectStore('photos').put(t); tx.objectStore('photoData').delete(r.photoId); } });
    return gone.length;
  };
})();
