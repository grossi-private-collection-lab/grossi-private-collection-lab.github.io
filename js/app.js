/* Grossi Lab: the screen and the test steps. Every step writes a line to the results, which can be exported for review. */
(function () {
  'use strict';
  const LAB = window.LAB, U = LAB.util, D = LAB.db, A = LAB.archive, S = LAB.synth, I = LAB.imaging;
  const $ = (s) => document.querySelector(s), MB = 1048576;
  const state = { results: [], env: null, cancel: false, damaged: null, lastPicked: null };
  LAB.state = state;

  /* ---------- results ---------- */
  const R = (LAB.results = {});
  R.add = async (test, title, outcome, details, ms) => {
    const e = { test, title, outcome, at: U.now(), ms: ms == null ? null : Math.round(ms), details: details || {} };
    state.results.push(e); await D.kv.set('results', state.results); renderResults(); return e;
  };
  R.text = () => {
    const e = state.env || {}, lines = ['GROSSI LAB RESULTS', 'Exported: ' + U.now(), 'Build: ' + LAB.BUILD, 'Device: ' + (e.userAgent || ''), 'Installed to Home Screen or Dock: ' + (e.standalone ? 'yes' : 'no'),
      'Storage reported: ' + U.bytes(e.usage) + ' used of ' + U.bytes(e.quota) + '; persistent: ' + e.persisted, ''];
    for (const r of state.results) lines.push('[' + r.outcome.toUpperCase() + '] ' + r.test + ' ' + r.title + (r.ms != null ? ' (' + U.ms(r.ms) + ')' : '') + '\n    ' + r.at + '  ' + JSON.stringify(r.details));
    return lines.join('\n');
  };
  R.export = () => ({ tool: 'Grossi Lab', build: LAB.BUILD, exportedAt: U.now(), note: 'Timings and outcomes only. No images, no file names, no collection data.', environment: state.env, results: state.results });

  /* ---------- busy overlay and wrapped operations ---------- */
  const busy = (title, cancellable) => { state.cancel = false; $('#busy-title').textContent = title; $('#busy-note').textContent = ''; $('#busy-bar').style.width = '0%'; $('#busy-cancel').hidden = !cancellable; $('#busy').hidden = false; };
  const progress = (f, note) => { if (f != null) $('#busy-bar').style.width = Math.max(0, Math.min(100, f * 100)).toFixed(1) + '%'; if (note != null) $('#busy-note').textContent = note; };
  const idle = () => { $('#busy').hidden = true; };
  /** Run a long step. A marker is kept while it runs, so the next launch can tell if it was cut off. */
  const op = async (name, title, fn, cancellable) => {
    busy(title, cancellable); await D.kv.set('op', { name, startedAt: U.now() }); const t0 = performance.now();
    try { const out = await fn(); await D.del('kv', 'op'); return { ok: true, out, ms: performance.now() - t0 }; }
    catch (e) { await D.del('kv', 'op'); return { ok: false, error: e, ms: performance.now() - t0 }; }
    finally { idle(); await refresh(); }
  };
  LAB.op = op;

  /* ---------- environment ---------- */
  const probe = async () => {
    const est = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : {}, e = {
      userAgent: navigator.userAgent, standalone: !!(navigator.standalone || matchMedia('(display-mode: standalone)').matches), screen: screen.width + 'x' + screen.height + ' @' + devicePixelRatio,
      usage: est.usage, quota: est.quota, persisted: navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : 'unknown',
      indexedDB: !!window.indexedDB, privateFileStorage: !!(navigator.storage && navigator.storage.getDirectory), streamWriteFromPage: typeof FileSystemFileHandle !== 'undefined' && 'createWritable' in FileSystemFileHandle.prototype,
      shareSheet: !!navigator.share, shareFiles: false, decompression: typeof DecompressionStream !== 'undefined', createImageBitmap: !!window.createImageBitmap, serviceWorker: 'serviceWorker' in navigator, databaseVersion: await D.version(), imageFilesKeptAs: await D.checkMode(), imageFilesRefusedBecause: D.fellBack || undefined };
    try { e.shareFiles = !!(navigator.canShare && navigator.canShare({ files: [new File([new Uint8Array(4)], 'probe.zip', { type: 'application/zip' })] })); } catch (x) {}
    state.env = e; return e;
  };

  /* ---------- status line ---------- */
  const refresh = async () => {
    const s = await A.status(), fp = await A.fingerprint(), est = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : {};
    $('#status').innerHTML = '<b>' + s.photographs + '</b> test photographs on <b>' + s.productsPhotographed + '</b> products · <b>' + U.bytes(s.bytes) + '</b>' +
      ' · library code <span class="code" id="fp">' + fp.code + '</span><br>' +
      (s.awaitingBackup || s.ledgerAwaitingBackup ? '<span class="warn" id="awaiting">' + s.awaitingBackup + ' awaiting a verified backup' + (s.ledgerAwaitingBackup ? ' (plus identity records)' : '') + '</span>' : '<span id="awaiting">Everything is covered by a verified backup</span>') +
      ' · last verified: ' + (s.lastVerified ? s.lastVerified.at.slice(0, 16).replace('T', ' ') : 'never') + '<br>' +
      'Device storage: ' + U.bytes(est.usage) + ' used of ' + U.bytes(est.quota) + (D.simulatedLimit != null ? ' · <span class="warn">simulated limit active</span>' : '');
    return s;
  };

  /* ---------- screen ---------- */
  const card = (n, title, body) => '<section class="card" id="c' + n + '"><h2><span class="n">' + n + '</span>' + title + '</h2>' + body + '<div class="out" id="out' + n + '"></div></section>';
  const btn = (act, label, cls, extra) => '<button class="btn ' + (cls || '') + '" data-act="' + act + '"' + (extra || '') + '>' + label + '</button>';
  const pick = (id, label, attrs) => '<label class="pick"><input type="file" id="' + id + '" ' + attrs + '><span>' + label + '</span></label>';
  const render = () => {
    $('#app').innerHTML =
      card(1, 'This device', '<p>Reads what this browser supports and how much storage it reports.</p><div class="row">' + btn('probe', 'Check this device') + btn('persist', 'Ask to keep storage', 'ghost') + '</div>') +
      card(2, 'Quick automatic checks', '<p>Runs the whole cycle on a small invented library (about 20 MB): store, archive, self-check, detect damage, restore, and the simulated failure cases. Takes a minute or two. Start with an empty lab.</p><div class="row">' + btn('quick', 'Run the quick checks') + '</div>') +
      card(3, 'Test library', '<p>Fills this device with invented photographs. Each run adds until the library reaches the chosen size.</p><div class="row"><select id="size"><option value="100">100 MB</option><option value="250">250 MB</option><option value="500">500 MB</option><option value="1000">1 GB</option><option value="20">20 MB (small)</option></select>' + btn('generate', 'Fill to this size') + '</div><div class="row">' + btn('scan', 'Check stored files', 'ghost') + btn('deepscan', 'Check every checksum', 'ghost') + btn('meta', 'Make changes that do not alter any image', 'ghost') + '</div><div class="row">' + btn('erase', 'Erase all lab data', 'danger') + '</div>') +
      card(4, 'Prepare a backup', '<p>Builds a full archive and reads it back to check it. Preparing is not saving: the archive is only a backup after step 5 and step 6.</p><div class="row"><select id="strategy"><option value="blob">Method A: join stored files (default)</option><option value="opfs-worker">Method B: write to private storage in the background</option><option value="opfs-stream">Method C: stream to private storage</option><option value="memory">Method D: build in memory</option></select><select id="volume"><option value="0">One file</option><option value="52428800">Volumes of 50 MB</option><option value="104857600">Volumes of 100 MB</option><option value="209715200">Volumes of 200 MB</option><option value="524288000">Volumes of 500 MB</option></select></div><div class="row">' + btn('prepare', 'Prepare the archive') + '</div>') +
      card(5, 'Save it', '<p>Hands the prepared archive to the system. On iPhone choose <b>Save to Files</b>, then an iCloud Drive folder. The lab is told only that the sheet closed, never where the file went.</p><div class="row">' + btn('share', 'Save with the share sheet') + btn('download', 'Save as a download', 'ghost') + '</div><div id="volumes" class="row"></div>') +
      card(6, 'Verify a saved backup', '<p>Choose the file you saved (all volumes together if there are several). Every photograph in it is read and checked, and compared with this device.</p><div class="row">' + pick('verify-files', 'Choose the saved archive', 'accept=".zip,application/zip" multiple') + '</div>') +
      card(7, 'Restore', '<p>Adds what is missing from an archive. It never overwrites, reactivates or deletes anything already here. To test a clean recovery, erase the lab data first (step 3), then restore.</p><div class="row">' + pick('restore-files', 'Choose an archive to restore', 'accept=".zip,application/zip" multiple') + '</div><div class="row">' + btn('compare', 'Compare with the library code noted before erasing', 'ghost') + '</div>') +
      card(8, 'Damaged archives', '<p>Makes five deliberately defective copies of the prepared archive and confirms each defect is detected. One can be saved and re-opened to prove detection after a real round trip.</p><div class="row">' + btn('damaged', 'Check damaged copies on this device') + btn('damaged-save', 'Save the "cut short" copy', 'ghost') + '</div>') +
      card(9, 'Photographs from the camera, library and Files', '<p>Use non-sensitive sample pictures. Each is reduced to 2,048 pixels and re-saved without camera data or location. Only type, size and dimensions are recorded: no file names and no image content.</p><div class="row">' + pick('cam', 'Take a photograph', 'accept="image/*" capture="environment"') + pick('lib', 'Choose from the library', 'accept="image/*" multiple') + pick('files', 'Choose from Files', 'accept="image/*,.heic,.heif,.jpg,.jpeg,.png" multiple') + '</div><div id="preview-wrap"></div><div class="row" id="readable" hidden>' + btn('readable-yes', 'Labels are readable') + btn('readable-no', 'Labels are not readable', 'ghost') + btn('zoom', 'Actual size / fit', 'ghost') + '</div>') +
      card(10, 'Simulated failures', '<p>These are simulations run by the lab itself, and are reported as simulated.</p><div class="row">' + btn('sim-full', 'Storage runs out while saving') + btn('sim-interrupt', 'Restore interrupted, then resumed') + btn('sim-upgrade', 'Database upgraded by a later version') + '</div>') +
      card(11, 'Long-running checks', '<p>Storage persistence: set the marker, leave the lab closed for seven days, then open it. The result stays "pending" until then.</p><div class="row">' + btn('marker', 'Set the persistence marker') + btn('update', 'Check for a newer build', 'ghost') + '</div>') +
      card(12, 'Results', '<p>Timings and outcomes only. Export them for review.</p><div class="row">' + btn('export-share', 'Share results file') + btn('export-copy', 'Copy as text', 'ghost') + btn('export-download', 'Download', 'ghost') + btn('clear-results', 'Clear results', 'danger') + '</div>');
    renderResults();
  };
  const line = (r) => '<div class="r ' + r.outcome + '"><b class="t"><span class="tag ' + r.outcome + '">' + r.outcome.toUpperCase() + '</span>' + U.esc(r.test + ' · ' + r.title) + (r.ms != null ? ' · ' + U.ms(r.ms) : '') + '</b><small>' + U.esc(summarise(r.details)) + '</small></div>';
  const summarise = (d) => Object.entries(d).filter(([, v]) => v != null && v !== '').map(([k, v]) => k + ': ' + (typeof v === 'object' ? JSON.stringify(v) : v)).join(' · ').slice(0, 900);
  const renderResults = () => { const o = $('#out12'); if (o) o.innerHTML = state.results.slice().reverse().map(line).join('') || '<div class="r">No results yet.</div>'; };
  const show = (n, r) => { const o = $('#out' + n); if (o) o.innerHTML = line(r) + o.innerHTML; };
  const say = async (n, test, title, outcome, details, ms) => show(n, await R.add(test, title, outcome, details, ms));

  /* ---------- steps ---------- */
  const steps = {};
  steps.probe = async () => { const e = await probe(); await say(1, 'T01', 'Device check', 'info', e); };
  steps.persist = async () => { if (!navigator.storage || !navigator.storage.persisted) return say(1, 'T02', 'Ask the system to keep storage', 'info', { note: 'Not offered by this browser' }); const before = await navigator.storage.persisted(), granted = navigator.storage.persist ? await navigator.storage.persist() : false; await say(1, 'T02', 'Ask the system to keep storage', granted ? 'pass' : 'info', { before, granted, note: granted ? 'The system will not clear this storage by itself' : 'Not granted: the system may clear storage under pressure' }); await refresh(); };

  steps.generate = async (mb, quiet) => {
    const target = (typeof mb === 'number' ? mb : Number($('#size').value)) * MB, r = await op('generate', 'Creating invented photographs…', () => S.generate(target, { cancel: () => state.cancel, progress: (p) => progress(p.bytes / Math.max(1, p.target), p.made + ' photographs · ' + U.bytes(p.bytes)) }), true);
    const s = await A.status();
    if (r.ok) await say(3, 'T10', 'Fill library to ' + U.bytes(target), state.cancel ? 'info' : 'pass', { added: r.out.made, addedBytes: U.bytes(r.out.bytes), libraryBytes: U.bytes(s.bytes), photographs: s.photographs, stopped: state.cancel || undefined, perPhotograph: r.out.made ? U.ms(r.ms / r.out.made) : undefined, imageFilesKeptAs: D.storeAs === 'blob' ? 'files' : 'bytes (this browser would not keep files: ' + (D.fellBack || 'found on an earlier run') + ')' }, r.ms);
    else await say(3, 'T10', 'Fill library to ' + U.bytes(target), 'fail', { error: r.error.name + ': ' + r.error.message, libraryBytes: U.bytes(s.bytes), photographs: s.photographs }, r.ms);
    return r.ok;
  };
  steps.scan = async (deep) => { const r = await op('scan', deep === true ? 'Recomputing every checksum…' : 'Checking stored files…', () => A.integrity(deep === true)); await say(3, deep === true ? 'T12' : 'T11', deep === true ? 'Every stored checksum recomputed' : 'Stored files present and the right size', r.ok && r.out.ok ? 'pass' : 'fail', r.ok ? r.out : { error: r.error.message }, r.ms); return r.ok && r.out.ok; };
  steps.deepscan = () => steps.scan(true);
  steps.meta = async () => {
    const before = await A.status(), fp0 = (await A.fingerprint()).code, ch = await S.metadataChanges(), done = ch.done, after = await A.status(), fp1 = (await A.fingerprint()).code, integrity = await A.integrity(true);
    const recs = new Map((await D.all('photos')).map((r) => [r.photoId, r])), allAwaiting = ch.ids.length > 0 && ch.ids.every((id) => { const r = recs.get(id); return r && !(r.protectedRev >= r.rev); });
    const ok = allAwaiting && fp0 !== fp1 && integrity.ok;
    await say(3, 'T30', 'Changes that alter no image still need backup', ok ? 'pass' : 'fail', { changes: done, changedPhotographs: ch.ids.length, everyChangedPhotographNowAwaitsBackup: allAwaiting, awaitingBefore: before.awaitingBackup, awaitingAfter: after.awaitingBackup, libraryCodeChanged: fp0 !== fp1, imagesUnchanged: integrity.ok }); await refresh(); return ok;
  };
  steps.erase = async (silent) => {
    if (silent !== true && !confirm('Erase all lab test data on this device? The library code is noted first so a restore can be compared.')) return;
    const fp = await A.fingerprint(); localStorage.setItem('lab.expect', JSON.stringify({ code: fp.code, photographs: fp.photos, at: U.now() }));
    await D.eraseAll(); A.prepared = null; state.damaged = null; await A.clearTemp(); await say(3, 'T40a', 'Lab data erased (library code noted: ' + fp.code + ')', 'info', { photographsErased: fp.photos }); await refresh();
  };

  steps.prepare = async (strategy, volumeBytes) => {
    strategy = typeof strategy === 'string' ? strategy : $('#strategy').value; volumeBytes = typeof volumeBytes === 'number' ? volumeBytes : Number($('#volume').value); await A.clearTemp();
    const r = await op('prepare', 'Preparing the archive…', () => A.prepare({ strategy, volumeBytes, progress: (f) => progress(f, 'Writing…') }));
    if (r.ok) await say(4, 'T20', 'Prepare archive (' + strategy + (volumeBytes ? ', volumes of ' + U.bytes(volumeBytes) : ', one file') + ')', r.out.selfCheck ? 'pass' : 'fail', { files: r.out.files.map((f) => U.bytes(f.size)), volumes: r.out.files.length, photographs: r.out.photographs, totalBytes: U.bytes(r.out.bytes), buildTime: U.ms(r.out.buildMs), selfCheckTime: U.ms(r.out.selfCheckMs), selfCheck: r.out.selfCheck ? 'every checksum confirmed' : r.out.selfCheckFailures, state: 'PREPARED — not yet saved, not yet verified' }, r.ms);
    else { const unsupported = /not available|cannot write/i.test(r.error.message); await say(4, 'T20', 'Prepare archive (' + strategy + ')', unsupported ? 'info' : 'fail', { error: r.error.name + ': ' + r.error.message, note: unsupported ? 'This method is not offered by this browser' : undefined }, r.ms); renderVolumes(); return unsupported ? null : false; }
    renderVolumes(); return r.ok && r.out.selfCheck;
  };
  const renderVolumes = () => { const v = $('#volumes'); if (!v) return; v.innerHTML = A.prepared && A.prepared.files.length > 1 ? A.prepared.files.map((f, i) => btn('share-one', 'Volume ' + (i + 1) + ' (' + U.bytes(f.size) + ')', 'ghost', ' data-i="' + i + '"')).join('') : ''; };
  const save = async (how, files, label) => {
    if (!A.prepared) return say(5, 'T21', 'Save', 'info', { note: 'Prepare an archive first (step 4)' });
    files = files || A.prepared.files; const t0 = performance.now();
    try { const out = await A.save(files, how); await say(5, 'T21', 'Save ' + (label || (files.length > 1 ? files.length + ' volumes' : 'archive')) + ' (' + how + ')', 'info', { outcome: out, bytes: U.bytes(files.reduce((n, f) => n + f.size, 0)), state: 'HANDED TO THE SYSTEM — where it went, and whether it arrived, is not known to the lab. Verify it in step 6.' }, performance.now() - t0); }
    catch (e) { await say(5, 'T21', 'Save ' + (label || 'archive') + ' (' + how + ')', e.name === 'AbortError' ? 'info' : 'fail', { outcome: e.name === 'AbortError' ? 'cancelled in the share sheet' : e.name + ': ' + e.message }, performance.now() - t0); }
  };
  steps.share = () => save('share'); steps.download = () => save('download');
  steps['share-one'] = (el) => save('share', [A.prepared.files[Number(el.dataset.i)]], 'volume ' + (Number(el.dataset.i) + 1));

  const verdict = (v) => ({ archive: v.archiveId ? v.archiveId.slice(0, 8) : null, files: v.files.map((f) => U.bytes(f.size)), volumes: v.volumes ? v.volumes.present.length + ' of ' + v.volumes.of : null, missingVolumes: v.volumes && v.volumes.missing.length ? v.volumes.missing : undefined, photographsInArchive: v.photographs, filesChecked: v.checked, problems: v.failures.length ? v.failures.slice(0, 6).map((f) => f.problem) : 'none', problemCount: v.failures.length || undefined, comparedWithThisDevice: v.compare });
  steps.verify = async (files) => {
    const r = await op('verify', 'Reading the saved archive back…', () => A.verify(files, { mark: true, progress: (f) => progress(f, 'Checking every photograph…') }));
    if (!r.ok) { await say(6, 'T22', 'Verify saved archive', 'fail', { error: r.error.name + ': ' + r.error.message }, r.ms); return null; }
    const v = r.out; await say(6, 'T22', v.ok ? 'VERIFIED backup' : v.incomplete ? 'NOT verified: the set is incomplete' : 'NOT verified: problems found', v.ok ? 'pass' : 'fail', verdict(v), r.ms); return v;
  };
  steps.restore = async (files, o) => {
    o = o || {}; const empty = (await D.count('photos')) === 0;
    const dry = await op('restore-preview', 'Reading the archive…', () => A.restore(files, { dryRun: true }));
    if (!dry.ok) { await say(7, 'T41', 'Restore', 'fail', { error: dry.error.message }, dry.ms); return null; }
    const d = dry.out; await say(7, 'T41a', 'Restore preview (nothing changed yet)', d.failures.length ? 'info' : 'pass', strip(d), dry.ms);
    if (!d.archiveId) return null;
    if (o.auto !== true && !confirm('Restore ' + d.toAdd + ' photograph(s)? Nothing already on this device will be changed.' + (d.failures.length ? '\n\nProblems were found; affected items will be skipped.' : ''))) return null;
    const r = await op('restore', 'Restoring…', () => A.restore(files, { progress: (f) => progress(f, 'Adding photographs…'), interruptAfter: o.interruptAfter }));
    if (!r.ok) { await say(7, 'T41', r.error.simulated ? 'Restore interrupted (simulated)' : 'Restore', r.error.simulated ? 'info' : 'fail', { error: r.error.message, addedBeforeStopping: r.error.report ? r.error.report.added : undefined }, r.ms); return null; }
    const rep = r.out, fp = await A.fingerprint(), integ = await A.integrity(false), clean = rep.failures.length === 0 && integ.ok;
    await say(7, 'T41', 'Restore', clean ? 'pass' : 'fail', Object.assign(strip(rep), { storedFilesOk: integ.ok, libraryCodeNow: fp.code }), r.ms);
    if (empty && rep.failures.length === 0) { const src = rep.fingerprintInArchive; await say(7, 'T40', 'Restored library matches the source', src === fp.code ? 'pass' : 'fail', { codeRecordedInArchive: src, codeOfRestoredLibrary: fp.code, photographs: fp.photos, note: 'Product assignment, order, primary flags, states, revisions and editing are all part of this code' }); }
    return rep;
  };
  const strip = (rep) => { const o = Object.assign({}, rep); o.failures = rep.failures.length ? rep.failures.slice(0, 6).map((f) => f.problem) : 'none'; o.ms = undefined; for (const k of Object.keys(o)) if (o[k] === 0 || o[k] === false) delete o[k]; return o; };
  steps.compare = async () => { const exp = JSON.parse(localStorage.getItem('lab.expect') || 'null'), fp = await A.fingerprint(); if (!exp) return say(7, 'T40', 'Compare with noted library code', 'info', { note: 'No code has been noted on this device. On another device, compare the code shown at the top with the one from the source device.', codeHere: fp.code }); await say(7, 'T40b', 'Library code matches the one noted before erasing', exp.code === fp.code ? 'pass' : 'fail', { noted: exp.code, now: fp.code, notedPhotographs: exp.photographs, nowPhotographs: fp.photos }); };

  steps.damaged = async () => {
    if (!A.prepared) return say(8, 'T23', 'Damaged copies', 'info', { note: 'Prepare an archive first (step 4)' });
    const fp0 = (await A.fingerprint()).code, lv0 = JSON.stringify((await D.kv.get('lastVerified')) || null), r = await op('damaged', 'Making and checking damaged copies…', async () => { const list = await A.damaged(A.prepared.files[0]), out = []; state.damaged = list;
      for (const d of list) { const v = await A.verify([d.file], { mark: true }), msg = v.failures.map((f) => f.problem).join(' | '); out.push({ defect: d.defect, detected: !v.ok && d.expect.test(msg), reported: msg.slice(0, 160) }); }
      if (A.prepared.files.length > 1) { const v = await A.verify(A.prepared.files.slice(1), { mark: true }); out.push({ defect: 'a volume left out of the set', detected: !v.ok && !!v.incomplete, reported: v.failures.map((f) => f.problem).join(' | ').slice(0, 200) }); }
      return out; });
    if (!r.ok) return say(8, 'T23', 'Damaged copies', 'fail', { error: r.error.message }, r.ms);
    const all = r.out.every((x) => x.detected), same = (await A.fingerprint()).code === fp0, lv1 = JSON.stringify((await D.kv.get('lastVerified')) || null);
    await say(8, 'T23', 'Every damaged copy is detected and none is recorded as a backup', all && same && lv0 === lv1 ? 'pass' : 'fail', { cases: r.out, libraryUnchanged: same, noDamagedCopyRecordedAsVerified: lv0 === lv1 }, r.ms); return all && same && lv0 === lv1;
  };
  steps['damaged-save'] = async () => { if (!state.damaged) await steps.damaged(); if (!state.damaged) return; try { await A.save([state.damaged[0].file], navigator.share && state.env && state.env.shareFiles ? 'share' : 'download'); await say(8, 'T24', 'Damaged "cut short" copy handed to the system', 'info', { next: 'Save it, then choose it in step 6. It must be refused.' }); } catch (e) { await say(8, 'T24', 'Save damaged copy', 'info', { outcome: e.name }); } };

  steps.pictures = async (files, source) => {
    for (const f of files) {
      const r = await op('picture', 'Processing the picture…', () => I.process(f, source));
      if (!r.ok) { await say(9, 'T50', 'Picture from ' + source, 'fail', { error: r.error.message }, r.ms); continue; }
      const rep = r.out.report; await say(9, 'T50', 'Picture from ' + source + (rep.input.kind ? ' (' + rep.input.kind + ')' : ''), rep.error ? 'fail' : rep.locationRemoved ? 'pass' : 'fail', rep, rep.ms);
      if (r.out.image) { state.lastPicked = { source, rep }; const url = URL.createObjectURL(r.out.image); $('#preview-wrap').innerHTML = '<div class="preview fit" id="preview"><img alt="Processed test picture" src="' + url + '"></div>'; $('#readable').hidden = false; }
    }
  };
  const readable = async (yes) => { if (!state.lastPicked) return; await say(9, 'T51', 'Label readability at 2,048 pixels (your judgment)', yes ? 'pass' : 'fail', { source: state.lastPicked.source, output: state.lastPicked.rep.outputWidth + 'x' + state.lastPicked.rep.outputHeight + ', ' + U.bytes(state.lastPicked.rep.outputBytes), input: state.lastPicked.rep.inputWidth + 'x' + state.lastPicked.rep.inputHeight }); };
  steps['readable-yes'] = () => readable(true); steps['readable-no'] = () => readable(false);
  steps.zoom = () => { const p = $('#preview'); if (p) p.classList.toggle('fit'); };

  steps['sim-full'] = async () => {
    const fp0 = await A.fingerprint(); D.simulatedLimit = 3 * MB; D.written = 0; let err = null;
    const r = await op('sim-full', 'Simulating a full device…', () => S.generate(fp0.bytes + 20 * MB, { seed: 777 }));
    D.simulatedLimit = null; if (!r.ok) err = r.error;
    const fp1 = await A.fingerprint(), integ = await A.integrity(true), ok = !!err && err.name === 'QuotaExceededError' && integ.ok && fp1.photos >= fp0.photos;
    await say(10, 'T42', 'SIMULATED: storage runs out part-way through saving', ok ? 'pass' : 'fail', { simulated: true, stoppedWith: err ? err.name : 'no error (unexpected)', photographsBefore: fp0.photos, photographsAfter: fp1.photos, everyStoredPhotographStillIntact: integ.ok, nothingHalfWritten: integ.problemCount === 0 }, r.ms); await refresh(); return ok;
  };
  steps['sim-interrupt'] = async () => {
    if (!A.prepared) return say(10, 'T43', 'SIMULATED interrupted restore', 'info', { note: 'Prepare an archive first (step 4)' });
    if (A.prepared.bytes > 150 * MB) return say(10, 'T43', 'SIMULATED interrupted restore', 'info', { note: 'Run this with a library of 100 MB or less: the archive is held in memory for the test.' });
    const files = await copies(A.prepared.files), expect = A.prepared.fingerprint, count = A.prepared.photographs, keep = localStorage.getItem('lab.expect'); await D.eraseAll(); A.prepared = null;
    const first = await op('sim-interrupt', 'Restoring, then interrupting…', () => A.restore(files, { interruptAfter: 7 })), mid = await A.integrity(true), midCount = (await A.fingerprint()).photos, left = await D.kv.get('restoreProgress');
    const second = await op('sim-resume', 'Running the restore again…', () => A.restore(files, {})), fp = await A.fingerprint(), integ = await A.integrity(true);
    if (keep) localStorage.setItem('lab.expect', keep);
    const ok = !first.ok && first.error.simulated && mid.ok && second.ok && fp.code === expect && integ.ok;
    await say(10, 'T43', 'SIMULATED: restore interrupted, then run again', ok ? 'pass' : 'fail', { simulated: true, photographsAfterInterruption: midCount, storedFilesIntactAfterInterruption: mid.ok, unfinishedRestoreWasRecorded: !!left, secondRunAdded: second.ok ? second.out.added : second.error.message, secondRunSkippedAlreadyHere: second.ok ? second.out.alreadyHere : undefined, finalLibraryMatchesSource: fp.code === expect, noDuplicates: fp.photos === count }, first.ms + second.ms); await refresh(); return ok;
  };
  steps['sim-upgrade'] = async () => { const fp0 = (await A.fingerprint()).code, r = await op('sim-upgrade', 'Upgrading the database…', () => D.simulateUpgrade()), fp1 = (await A.fingerprint()).code, integ = await A.integrity(true), ok = r.ok && fp0 === fp1 && integ.ok; await say(10, 'T44', 'SIMULATED: database upgraded by a later app version', ok ? 'pass' : 'fail', { simulated: true, versions: r.ok ? r.out : r.error.message, libraryUnchanged: fp0 === fp1, storedFilesIntact: integ.ok }, r.ms); return ok; };

  steps.marker = async () => { const fp = await A.fingerprint(); await D.kv.set('persistMarker', { setAt: U.now(), code: fp.code, photographs: fp.photos, bytes: fp.bytes }); await say(11, 'T70', 'Storage persistence marker set', 'pending', { setAt: U.now(), libraryCode: fp.code, photographs: fp.photos, bytes: U.bytes(fp.bytes), next: 'Close the lab. Open it again after seven days without opening it in between.' }); };
  steps.update = async () => { if (!('serviceWorker' in navigator)) return; const reg = await navigator.serviceWorker.getRegistration(); if (!reg) return say(11, 'T80', 'Check for a newer build', 'info', { note: 'Offline support is not active in this browser' }); await reg.update(); const w = reg.installing; if (w) await Promise.race([new Promise((res) => w.addEventListener('statechange', () => { if (w.state === 'installed' || w.state === 'redundant') res(); })), U.sleep(30000)]); else await U.sleep(1500); if (reg.waiting) { const fp = await A.fingerprint(); localStorage.setItem('lab.beforeUpdate', JSON.stringify({ code: fp.code, build: LAB.BUILD, at: U.now() })); reg.waiting.postMessage({ type: 'SKIP_WAITING' }); await U.sleep(800); location.reload(); } else await say(11, 'T80', 'Check for a newer build', 'info', { build: LAB.BUILD, note: 'This is the newest build' }); };

  const exportFile = () => new File([JSON.stringify(R.export(), null, 1)], 'Grossi Lab results ' + U.stamp() + '.json', { type: 'application/json' });
  steps['export-share'] = async () => { await probe(); const f = exportFile(); try { if (navigator.canShare && navigator.canShare({ files: [f] })) await navigator.share({ files: [f] }); else await navigator.share({ title: 'Grossi Lab results', text: R.text() }); } catch (e) { if (e.name !== 'AbortError') steps['export-download'](); } };
  steps['export-copy'] = async () => { await probe(); try { await navigator.clipboard.writeText(R.text()); alert('Results copied. Paste them into the chat.'); } catch (e) { const w = $('#out12'); w.innerHTML = '<textarea rows="12" cols="40" readonly>' + U.esc(R.text()) + '</textarea>' + w.innerHTML; } };
  steps['export-download'] = async () => { await probe(); const f = exportFile(), a = document.createElement('a'), url = URL.createObjectURL(f); a.href = url; a.download = f.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000); };
  steps['clear-results'] = async () => { if (!confirm('Clear the results list?')) return; state.results = []; await D.kv.set('results', []); renderResults(); };

  /** Copies held in memory, so a check can erase the library and still read the archive (only for small test archives). */
  const copies = (files) => Promise.all(files.map(async (f) => new File([await f.arrayBuffer()], f.name, { type: f.type })));

  /** The whole cycle on a small library. Needs an empty lab so its numbers are meaningful. */
  steps.quick = async () => {
    if ((await D.count('photos')) > 0) return say(2, 'Q00', 'Quick checks need an empty lab', 'info', { note: 'Erase all lab data first (step 3).' });
    const t0 = performance.now(), pass = []; const mark = (k, v) => pass.push([k, !!v]);
    await steps.probe();
    const stored = await steps.generate(20, true); mark('library stored', stored);
    if (!stored) { await say(2, 'Q99', 'Quick automatic checks stopped: this browser could not store the test library', 'fail', { failed: ['library stored'] }, performance.now() - t0); return false; }
    mark('stored files intact', await steps.scan(true));
    mark('archive prepared and self-checked (method A)', await steps.prepare('blob', 0));
    const one = await copies(A.prepared.files), v1 = await A.verify(one, { mark: true }); mark('archive verifies and covers the library', v1.ok && (await A.status()).awaitingBackup === 0);
    mark('damaged copies detected', await steps.damaged());
    mark('changes that alter no image need backup again', await steps.meta());
    const before = await A.fingerprint(), old = await A.restore(one, {}), after = await A.fingerprint();
    mark('restoring the older archive changes nothing', old.added === 0 && before.code === after.code && old.keptNewerOnDevice > 0);
    await say(2, 'T31', 'Older archive cannot revert newer changes', old.added === 0 && before.code === after.code ? 'pass' : 'fail', { added: old.added, keptNewerOnDevice: old.keptNewerOnDevice, alreadyHere: old.alreadyHere, libraryUnchanged: before.code === after.code });
    const emptied = await A.emptyRemoved(), again = await A.restore(one, {}), fpE = await A.fingerprint();
    mark('permanently deleted photographs are not brought back', emptied > 0 && again.added === 0 && again.permanentlyDeletedOnDeviceSkipped >= emptied);
    await say(2, 'T32', 'Older archive cannot bring back permanently deleted photographs', again.added === 0 && again.permanentlyDeletedOnDeviceSkipped >= emptied ? 'pass' : 'fail', { permanentlyDeleted: emptied, skippedOnRestore: again.permanentlyDeletedOnDeviceSkipped, added: again.added, photographsNow: fpE.photos });
    for (const s of ['opfs-worker', 'opfs-stream', 'memory']) { let ok = false; try { ok = await steps.prepare(s, 0); } catch (e) {} if (ok !== null) mark('archive method ' + s, ok); }
    mark('volumes prepared and self-checked', await steps.prepare('blob', 6 * MB)); const vols = await copies(A.prepared.files);
    const part = await A.verify(vols.slice(0, -1), { mark: true }); mark('incomplete set of volumes is refused', !part.ok && part.incomplete);
    await say(2, 'T25', 'A set with a volume missing is not accepted as a backup', !part.ok && part.incomplete ? 'pass' : 'fail', { volumes: vols.length, provided: vols.length - 1, reported: part.failures.map((f) => f.problem).join(' | ').slice(0, 200) });
    const full = await A.verify(vols, { mark: true }); mark('complete set of volumes verifies', full.ok && (await A.status()).awaitingBackup === 0);
    const expect = (await A.fingerprint()).code, shared0 = await A.sharedImages(); await D.eraseAll(); const rep = await A.restore(vols, {}), fpR = await A.fingerprint(), integ = await A.integrity(true), shared1 = await A.sharedImages();
    mark('clean restore from volumes reproduces the library exactly', rep.failures.length === 0 && fpR.code === expect && integ.ok);
    mark('identical picture on two products keeps both associations', shared0 > 0 && shared1 === shared0);
    await say(2, 'T40', 'Erase, restore from volumes, compare', fpR.code === expect && integ.ok ? 'pass' : 'fail', { expected: expect, restored: fpR.code, photographs: fpR.photos, tombstones: fpR.tombstones, storedFilesIntact: integ.ok, identicalPicturesOnSeparateProductsBefore: shared0, after: shared1 });
    A.prepared = null; mark('archive re-prepared after restore', await steps.prepare('blob', 0));
    mark('simulated full storage leaves data intact', await steps['sim-full']());
    A.prepared = null; await steps.prepare('blob', 0); mark('simulated interrupted restore recovers', await steps['sim-interrupt']());
    mark('simulated database upgrade keeps data', await steps['sim-upgrade']());
    const failed = pass.filter((p) => !p[1]).map((p) => p[0]);
    await say(2, 'Q99', 'Quick automatic checks: ' + (pass.length - failed.length) + ' of ' + pass.length + ' passed', failed.length ? 'fail' : 'pass', { failed: failed.length ? failed : 'none', passed: pass.filter((p) => p[1]).map((p) => p[0]) }, performance.now() - t0);
    await refresh(); return failed.length === 0;
  };

  /* ---------- launch ---------- */
  const launch = async () => {
    $('#build').textContent = LAB.BUILD; render();
    state.results = (await D.kv.get('results')) || []; renderResults();
    const e = await probe(); $('#mode').textContent = e.standalone ? 'installed' : 'in a browser tab (install it for valid results)';
    const cut = await D.kv.get('op');
    if (cut) { await D.del('kv', 'op'); const integ = await A.integrity(false); await R.add('T60', 'A previous step did not finish: "' + cut.name + '"', integ.ok ? 'pass' : 'fail', { startedAt: cut.startedAt, detectedAt: U.now(), storedFilesIntact: integ.ok, problems: integ.problemCount || undefined, note: 'The lab was closed or suspended during this step. Stored photographs were checked afterwards.' }); }
    const m = await D.kv.get('persistMarker'), fp = await A.fingerprint(), launches = (await D.kv.get('launches')) || [], prev = launches[launches.length - 1];
    if (m && prev) { const gapDays = (Date.now() - Date.parse(prev.at)) / 86400000; if (gapDays >= 6.9 && !m.reported) { const ok = m.code === fp.code; await R.add('T70', 'Storage survived ' + gapDays.toFixed(1) + ' days unopened', ok ? 'pass' : 'fail', { markerSetAt: m.setAt, lastOpenedBefore: prev.at, libraryCodeThen: m.code, libraryCodeNow: fp.code, photographs: fp.photos }); m.reported = U.now(); await D.kv.set('persistMarker', m); } }
    launches.push({ at: U.now(), standalone: e.standalone, photographs: fp.photos, code: fp.code }); await D.kv.set('launches', launches.slice(-200));
    const bu = JSON.parse(localStorage.getItem('lab.beforeUpdate') || 'null');
    if (bu && bu.build !== LAB.BUILD) { localStorage.removeItem('lab.beforeUpdate'); await R.add('T80', 'Data survived an app update (' + bu.build + ' to ' + LAB.BUILD + ')', bu.code === fp.code ? 'pass' : 'fail', { before: bu.code, after: fp.code, photographs: fp.photos }); }
    await A.clearTemp(); await refresh();
    document.addEventListener('click', (ev) => { const b = ev.target.closest('[data-act]'); if (!b) return; const f = steps[b.dataset.act]; if (f) Promise.resolve(f(b)).catch((err) => R.add('ERR', 'Unexpected error in "' + b.dataset.act + '"', 'fail', { error: String((err && err.message) || err) })); });
    $('#busy-cancel').addEventListener('click', () => { state.cancel = true; $('#busy-note').textContent = 'Stopping after the current photograph…'; });
    const onPick = (id, fn) => document.addEventListener('change', (ev) => { if (ev.target.id !== id) return; const files = [...ev.target.files]; ev.target.value = ''; if (files.length) Promise.resolve(fn(files)).catch((err) => R.add('ERR', 'Unexpected error', 'fail', { error: String((err && err.message) || err) })); });
    onPick('verify-files', (f) => steps.verify(f)); onPick('restore-files', (f) => steps.restore(f));
    onPick('cam', (f) => steps.pictures(f, 'camera')); onPick('lib', (f) => steps.pictures(f, 'photo library')); onPick('files', (f) => steps.pictures(f, 'Files'));
    if ('serviceWorker' in navigator && window.top === window.self) navigator.serviceWorker.register('sw.js').catch(() => {});
    LAB.ready = true;
  };
  LAB.steps = steps; LAB.refresh = refresh;
  launch().catch((e) => { $('#status').textContent = 'The lab could not start: ' + ((e && e.message) || e); });
})();
