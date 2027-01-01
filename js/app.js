/* Grossi Lab: the screen and the test steps. Every step writes a line to the results, which can be exported for review. */
(function () {
  'use strict';
  const LAB = window.LAB, U = LAB.util, D = LAB.db, A = LAB.archive, S = LAB.synth, I = LAB.imaging, P = LAB.importer, K = LAB.synthpkg, L = LAB.library, W = LAB.workbook, F = LAB.frames, V = LAB.versions;
  const $ = (s) => document.querySelector(s), MB = 1048576;
  const state = { results: [], env: null, cancel: false, damaged: null, lastPicked: null, pkg: null, pkgFile: null, show: { mode: 'fit', position: [0.5, 0.5], collection: 'cigars', url: null } };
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
    busy(title, cancellable); await D.kv.set('op', { name, startedAt: U.now() }); const t0 = performance.now(); D.retryLog = []; let finished = false;
    try { const out = await fn(); finished = true; await D.del('kv', 'op'); const nt = await D.kv.get('notice'); if (nt && nt.name === name) await D.del('kv', 'notice'); return { ok: true, out, ms: performance.now() - t0 }; }
    catch (e) { await D.del('kv', 'op'); return { ok: false, error: e, ms: performance.now() - t0 }; }
    finally { const log = D.retryLog; D.retryLog = []; if (log.length) await R.add('T62', 'Saves repeated after the system cancelled them: ' + log.length, finished ? 'pass' : 'fail', { step: name, stepFinished: finished, repeated: log.length, mostAttemptsForOneSave: Math.max(...log.map((x) => x.attempt)), first: log[0], last: log[log.length - 1] }); idle(); await refresh(); }
  };
  LAB.op = op;

  /* ---------- environment ---------- */
  const probe = async () => {
    const est = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : {}, e = {
      userAgent: navigator.userAgent, standalone: !!(navigator.standalone || matchMedia('(display-mode: standalone)').matches), screen: screen.width + 'x' + screen.height + ' @' + devicePixelRatio,
      usage: est.usage, quota: est.quota, persisted: navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : 'unknown',
      indexedDB: !!window.indexedDB, privateFileStorage: !!(navigator.storage && navigator.storage.getDirectory), streamWriteFromPage: typeof FileSystemFileHandle !== 'undefined' && 'createWritable' in FileSystemFileHandle.prototype,
      shareSheet: !!navigator.share, shareFiles: false, decompression: typeof DecompressionStream !== 'undefined', createImageBitmap: !!window.createImageBitmap, serviceWorker: 'serviceWorker' in navigator, databaseVersion: await D.version(), imageFilesKeptAs: await D.checkMode(), imageFilesRefusedBecause: D.fellBack || undefined, encoderDidNotAnswer: U.encodeFallbacks || undefined };
    try { e.shareFiles = !!(navigator.canShare && navigator.canShare({ files: [new File([new Uint8Array(4)], 'probe.zip', { type: 'application/zip' })] })); } catch (x) {}
    state.env = e; return e;
  };

  /* ---------- status line ---------- */
  const STEP_NAMES = { restore: 'restoring a backup', 'restore-preview': 'reading a backup', verify: 'checking a saved backup', generate: 'filling the test library', prepare: 'preparing a backup' };
  const notReady = (files) => { const n = files.filter((f) => f.size === 0).length; return n ? (files.length === 1 ? 'The file arrived' : n + ' of the ' + files.length + ' files arrived') + ' empty. It is probably still in iCloud. In the Files app, press and hold it and choose Download Now, wait for the cloud symbol to go, then choose it again. Nothing has been changed.' : null; };
  const TOO_BIG = 520 * 1048576, IPHONE = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const refresh = async () => {
    const s = await A.status(), fp = await A.fingerprint(), est = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : {};
    $('#status').innerHTML = '<b>' + s.photographs + '</b> test photographs on <b>' + s.productsPhotographed + '</b> products · <b>' + U.bytes(s.bytes) + '</b>' +
      (s.conflicts ? ' · <span class="warn">' + s.conflicts + ' changed on two devices, to decide</span>' : '') + ' · library code <span class="code" id="fp">' + fp.code + '</span><br>' +
      (s.awaitingBackup || s.ledgerAwaitingBackup ? '<span class="warn" id="awaiting">' + s.awaitingBackup + ' awaiting a verified backup' + (s.ledgerAwaitingBackup ? ' (plus identity records)' : '') + '</span>' : '<span id="awaiting">Everything is covered by a verified backup</span>') +
      ' · last verified: ' + (s.lastVerified ? s.lastVerified.at.slice(0, 16).replace('T', ' ') : 'never') + '<br>' +
      'Device storage: ' + U.bytes(est.usage) + ' used of ' + U.bytes(est.quota) + (D.simulatedLimit != null ? ' · <span class="warn">simulated limit active</span>' : '');
    const nt = await D.kv.get('notice'), box = $('#notice'); box.hidden = !nt;
    if (nt) box.textContent = 'The last step (' + (STEP_NAMES[nt.name] || nt.name) + ') did not finish, because the lab was closed. Nothing is damaged: the ' + s.photographs + ' photographs here are complete. ' + (/^restore/.test(nt.name) ? 'Restore the same backup again to add the rest.' : 'Run the same step again to finish it.');
    await renderConflicts(); return s;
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
      card(9, 'Photographs from the camera, library and Files', '<p>Use non-sensitive sample pictures. Each is reduced to 2,048 pixels and re-saved without camera data or location. Only type, size and dimensions are recorded: no file names and no image content.</p><div class="row">' + pick('cam', 'Take a photograph', 'accept="image/*" capture="environment"') + pick('lib', 'Choose from the library', 'accept="image/*" multiple') + pick('files', 'Choose from Files', 'accept="image/*,.heic,.heif,.jpg,.jpeg,.png" multiple') + '</div><div id="preview-wrap"></div><div class="row" id="readable" hidden>' + btn('readable-yes', 'Labels are readable') + btn('readable-no', 'Labels are not readable', 'ghost') + btn('zoom', 'Zoom in / whole picture', 'ghost') + '<span class="note" id="zoom-note"></span>' + '</div>') +
      card(10, 'Fit or Fill', '<p>How a photograph appears in the real app: inventory list, detail screen, full screen. <b>Fit</b> shows the whole photograph. <b>Fill</b> covers the frame and cuts off the edges. <b>Adjust photo</b> lets you pinch, drag and turn it, for example to fill the small picture with one label. The stored photograph is never changed, and opening it always shows all of it. To see one of your own sample pictures here, choose it in step 9 first.</p><div class="row"><select id="scene"><option value="cigars">Six identical cigars (group)</option><option value="cigar">One cigar on the counter</option><option value="box">A box</option><option value="bottle">A bottle</option><option value="band">Band close-up</option><option value="own">My last picture from step 9</option></select><select id="scene-c"><option value="cigars">in Cigars</option><option value="wine">in Wine</option><option value="liquor">in Liquor</option></select></div><div class="row">' + btn('fit', 'Fit') + btn('fill', 'Fill', 'ghost') + btn('adjust', 'Adjust photo', 'ghost') + '</div><div id="frames"></div><div class="row">' + btn('display-ok', 'I am happy with how this looks', 'ghost') + btn('display-no', 'Something is wrong', 'ghost') + btn('display-check', 'Check that the choice is kept') + '</div>') +
      card(11, 'Photograph packages', '<p>Importing a package prepared outside the app. This is not a restore, and an imported photograph still needs a backup. Uses an invented workbook and invented pictures.</p><div class="row">' + btn('import-checks', 'Run the import checks') + '</div><p>Then try the real route: make a package, save it to Files, and choose it again.</p><div class="row"><select id="pkg-size"><option value="trial">Trial package (21 entries)</option><option value="50">50 MB</option><option value="100">100 MB</option><option value="250">250 MB</option><option value="490">490 MB (near the limit)</option></select>' + btn('pkg-make', 'Make the package') + btn('pkg-share', 'Save with the share sheet', 'ghost') + btn('pkg-download', 'Save as a download', 'ghost') + '</div><div class="row">' + pick('pkg-file', 'Import Photograph Package', 'accept=".zip,application/zip"') + '</div><div id="pkg-preview"></div><div class="row">' + btn('pkg-import', 'Confirm the import', '', ' id="pkg-go" hidden') + '</div><div class="row">' + btn('wb-b', 'Replace the workbook with edition B', 'ghost') + btn('wb-a', 'Go back to edition A', 'ghost') + '</div>') +
      card(12, 'Changed on two devices', '<p>If the iPhone and the Mac each change the same photograph, both versions are kept and you decide. The automatic check plays both devices on this one, using invented pictures. It needs an empty lab.</p><div class="row">' + btn('conflict-checks', 'Run the two-device checks') + btn('conflict-demo', 'Make an example to decide', 'ghost') + '</div><p>With two real devices holding the same library: tap this once on each, then restore one device’s backup on the other.</p><div class="row">' + btn('change-one', 'Change one photograph on this device', 'ghost') + '</div><div id="conflicts"></div>') +
      card(13, 'Simulated failures', '<p>These are simulations run by the lab itself, and are reported as simulated.</p><div class="row">' + btn('sim-full', 'Storage runs out while saving') + btn('sim-interrupt', 'Restore interrupted, then resumed') + btn('sim-upgrade', 'Database upgraded by a later version') + '</div>') +
      card(14, 'Long-running checks', '<p>Storage persistence: set the marker, leave the lab closed for seven days, then open it. The result stays "pending" until then.</p><div class="row">' + btn('marker', 'Set the persistence marker') + btn('update', 'Check for a newer build', 'ghost') + '</div>') +
      card(15, 'Results', '<p>Timings and outcomes only. Export them for review.</p><div class="row">' + btn('export-share', 'Share results file') + btn('export-copy', 'Copy as text', 'ghost') + btn('export-download', 'Download', 'ghost') + btn('clear-results', 'Clear results', 'danger') + '</div>');
    renderResults();
  };
  const line = (r) => '<div class="r ' + r.outcome + '"><b class="t"><span class="tag ' + r.outcome + '">' + r.outcome.toUpperCase() + '</span>' + U.esc(r.test + ' · ' + r.title) + (r.ms != null ? ' · ' + U.ms(r.ms) : '') + '</b><small>' + U.esc(summarise(r.details)) + '</small></div>';
  const summarise = (d) => Object.entries(d).filter(([, v]) => v != null && v !== '').map(([k, v]) => k + ': ' + (typeof v === 'object' ? JSON.stringify(v) : v)).join(' · ').slice(0, 900);
  const renderResults = () => { const o = $('#out15'); if (o) o.innerHTML = state.results.slice().reverse().map(line).join('') || '<div class="r">No results yet.</div>'; };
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
    const recs = new Map((await D.all('photos')).map((r) => [r.photoId, r])), allAwaiting = ch.ids.length > 0 && ch.ids.every((id) => { const r = recs.get(id); return r && !A.covered(r); });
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
    files = files || A.prepared.files; const t0 = performance.now(), all = files.reduce((n, f) => n + f.size, 0);
    if (how === 'share' && all > TOO_BIG && (IPHONE || LAB.pretendPhone)) return say(5, 'T21', files.length > 1 ? 'Save the volumes one at a time' : 'Too large to save as one file on an iPhone', 'info', { bytes: U.bytes(all), note: files.length > 1 ? 'Use the separate Volume buttons below.' : 'In step 4 choose Volumes of 200 MB or 500 MB, prepare again, then save each volume with its own button.' });
    try { const out = await A.save(files, how); await say(5, 'T21', 'Save ' + (label || (files.length > 1 ? files.length + ' volumes' : 'archive')) + ' (' + how + ')', 'info', { outcome: out, bytes: U.bytes(files.reduce((n, f) => n + f.size, 0)), state: 'HANDED TO THE SYSTEM — where it went, and whether it arrived, is not known to the lab. Verify it in step 6.' }, performance.now() - t0); }
    catch (e) { await say(5, 'T21', 'Save ' + (label || 'archive') + ' (' + how + ')', e.name === 'AbortError' ? 'info' : 'fail', { outcome: e.name === 'AbortError' ? 'cancelled in the share sheet' : e.name + ': ' + e.message }, performance.now() - t0); }
  };
  steps.share = () => save('share'); steps.download = () => save('download');
  steps['share-one'] = (el) => save('share', [A.prepared.files[Number(el.dataset.i)]], 'volume ' + (Number(el.dataset.i) + 1));

  const verdict = (v) => ({ archive: v.archiveId ? v.archiveId.slice(0, 8) : null, files: v.files.map((f) => U.bytes(f.size)), volumes: v.volumes ? v.volumes.present.length + ' of ' + v.volumes.of : null, missingVolumes: v.volumes && v.volumes.missing.length ? v.volumes.missing : undefined, photographsInArchive: v.photographs, filesChecked: v.checked, problems: v.failures.length ? v.failures.slice(0, 6).map((f) => f.problem) : 'none', problemCount: v.failures.length || undefined, comparedWithThisDevice: v.compare });
  steps.verify = async (files) => {
    const wait = notReady(files); if (wait) { await say(6, 'T22', 'NOT verified: a file is not ready yet', 'info', { note: wait }); return null; }
    const r = await op('verify', 'Reading the saved archive back…', () => A.verify(files, { mark: true, progress: (f) => progress(f, 'Checking every photograph…') }));
    if (!r.ok) { await say(6, 'T22', 'Verify saved archive', 'fail', { error: r.error.name + ': ' + r.error.message }, r.ms); return null; }
    const v = r.out; await say(6, 'T22', v.ok ? 'VERIFIED backup' : v.incomplete ? 'NOT verified: the set is incomplete' : 'NOT verified: problems found', v.ok ? 'pass' : 'fail', verdict(v), r.ms); return v;
  };
  steps.restore = async (files, o) => {
    o = o || {}; const wait = notReady(files); if (wait) { await say(7, 'T41', 'Not restored: a file is not ready yet', 'info', { note: wait }); return null; }
    const empty = (await D.count('photos')) === 0;
    const dry = await op('restore-preview', 'Reading the archive…', () => A.restore(files, { dryRun: true }));
    if (!dry.ok) { await say(7, 'T41', 'Restore', 'fail', { error: dry.error.message }, dry.ms); return null; }
    const d = dry.out; await say(7, 'T41a', 'Restore preview (nothing changed yet)', d.failures.length ? 'info' : 'pass', strip(d), dry.ms);
    if (!d.archiveId) return null;
    if (o.auto !== true && !confirm('Restore ' + d.toAdd + ' photograph(s)? Nothing already on this device will be changed.' + (d.failures.length ? '\n\nProblems were found; affected items will be skipped.' : ''))) return null;
    const bring = o.auto === true ? !!o.applyNewer : d.newerInArchive > 0 && confirm(d.newerInArchive + ' photograph(s) were changed only on the other device since the two last matched. Bring those changes over too? Photographs changed on both are kept in both versions for you to decide.');
    const r = await op('restore', 'Restoring…', () => A.restore(files, { applyNewer: bring, progress: (f) => progress(f, 'Adding photographs…'), interruptAfter: o.interruptAfter }));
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
      if (r.out.image) { state.lastPicked = { source, rep }; const url = URL.createObjectURL(r.out.image); $('#preview-wrap').innerHTML = '<div class="preview fit" id="preview"><img alt="Processed test picture" src="' + url + '"></div>'; $('#readable').hidden = false; $('#zoom-note').textContent = 'The whole picture is shown.'; }
    }
  };
  const readable = async (yes) => { if (!state.lastPicked) return; await say(9, 'T51', 'Label readability at 2,048 pixels (your judgment)', yes ? 'pass' : 'fail', { source: state.lastPicked.source, output: state.lastPicked.rep.outputWidth + 'x' + state.lastPicked.rep.outputHeight + ', ' + U.bytes(state.lastPicked.rep.outputBytes), input: state.lastPicked.rep.inputWidth + 'x' + state.lastPicked.rep.inputHeight }); };
  steps['readable-yes'] = () => readable(true); steps['readable-no'] = () => readable(false);
  steps.zoom = () => { const p = $('#preview'), im = p && p.querySelector('img'); if (!im) return; const whole = !p.classList.toggle('fit'); im.style.width = whole ? Math.round(im.naturalWidth / (window.devicePixelRatio || 1)) + 'px' : ''; if (whole) { p.scrollLeft = (im.offsetWidth - p.clientWidth) / 2; p.scrollTop = (im.offsetHeight - p.clientHeight) / 2; } $('#zoom-note').textContent = whole ? 'Zoomed in to full detail: drag to move around.' : 'The whole picture is shown.'; };

  steps['sim-full'] = async () => {
    const fp0 = await A.fingerprint(); D.simulatedLimit = 3 * MB; D.written = 0; let err = null;
    const r = await op('sim-full', 'Simulating a full device…', () => S.generate(fp0.bytes + 20 * MB, { seed: 777 }));
    D.simulatedLimit = null; if (!r.ok) err = r.error;
    const fp1 = await A.fingerprint(), integ = await A.integrity(true), ok = !!err && err.name === 'QuotaExceededError' && integ.ok && fp1.photos >= fp0.photos;
    await say(13, 'T42', 'SIMULATED: storage runs out part-way through saving', ok ? 'pass' : 'fail', { simulated: true, stoppedWith: err ? err.name : 'no error (unexpected)', photographsBefore: fp0.photos, photographsAfter: fp1.photos, everyStoredPhotographStillIntact: integ.ok, nothingHalfWritten: integ.problemCount === 0 }, r.ms); await refresh(); return ok;
  };
  steps['sim-interrupt'] = async () => {
    if (!A.prepared) return say(13, 'T43', 'SIMULATED interrupted restore', 'info', { note: 'Prepare an archive first (step 4)' });
    if (A.prepared.bytes > 150 * MB) return say(13, 'T43', 'SIMULATED interrupted restore', 'info', { note: 'Run this with a library of 100 MB or less: the archive is held in memory for the test.' });
    const files = await copies(A.prepared.files), expect = A.prepared.fingerprint, count = A.prepared.photographs, keep = localStorage.getItem('lab.expect'); await D.eraseAll(); A.prepared = null;
    const first = await op('sim-interrupt', 'Restoring, then interrupting…', () => A.restore(files, { interruptAfter: 7 })), mid = await A.integrity(true), midCount = (await A.fingerprint()).photos, left = await D.kv.get('restoreProgress');
    const second = await op('sim-resume', 'Running the restore again…', () => A.restore(files, {})), fp = await A.fingerprint(), integ = await A.integrity(true);
    if (keep) localStorage.setItem('lab.expect', keep);
    const ok = !first.ok && first.error.simulated && mid.ok && second.ok && fp.code === expect && integ.ok;
    await say(13, 'T43', 'SIMULATED: restore interrupted, then run again', ok ? 'pass' : 'fail', { simulated: true, photographsAfterInterruption: midCount, storedFilesIntactAfterInterruption: mid.ok, unfinishedRestoreWasRecorded: !!left, secondRunAdded: second.ok ? second.out.added : second.error.message, secondRunSkippedAlreadyHere: second.ok ? second.out.alreadyHere : undefined, finalLibraryMatchesSource: fp.code === expect, noDuplicates: fp.photos === count }, first.ms + second.ms); await refresh(); return ok;
  };
  steps['sim-upgrade'] = async () => { const fp0 = (await A.fingerprint()).code, r = await op('sim-upgrade', 'Upgrading the database…', () => D.simulateUpgrade()), fp1 = (await A.fingerprint()).code, integ = await A.integrity(true), ok = r.ok && fp0 === fp1 && integ.ok; await say(13, 'T44', 'SIMULATED: database upgraded by a later app version', ok ? 'pass' : 'fail', { simulated: true, versions: r.ok ? r.out : r.error.message, libraryUnchanged: fp0 === fp1, storedFilesIntact: integ.ok }, r.ms); return ok; };

  steps.marker = async () => { const fp = await A.fingerprint(); await D.kv.set('persistMarker', { setAt: U.now(), code: fp.code, photographs: fp.photos, bytes: fp.bytes }); await say(14, 'T70', 'Storage persistence marker set', 'pending', { setAt: U.now(), libraryCode: fp.code, photographs: fp.photos, bytes: U.bytes(fp.bytes), next: 'Close the lab. Open it again after seven days without opening it in between.' }); };
  steps.update = async () => { if (!('serviceWorker' in navigator)) return; const reg = await navigator.serviceWorker.getRegistration(); if (!reg) return say(14, 'T80', 'Check for a newer build', 'info', { note: 'Offline support is not active in this browser' }); await reg.update(); const w = reg.installing; if (w) await Promise.race([new Promise((res) => w.addEventListener('statechange', () => { if (w.state === 'installed' || w.state === 'redundant') res(); })), U.sleep(30000)]); else await U.sleep(1500); if (reg.waiting) { const fp = await A.fingerprint(); localStorage.setItem('lab.beforeUpdate', JSON.stringify({ code: fp.code, build: LAB.BUILD, at: U.now() })); reg.waiting.postMessage({ type: 'SKIP_WAITING' }); await U.sleep(800); location.reload(); } else await say(14, 'T80', 'Check for a newer build', 'info', { build: LAB.BUILD, note: 'This is the newest build' }); };

  const exportFile = () => new File([JSON.stringify(R.export(), null, 1)], 'Grossi Lab results ' + U.stamp() + '.json', { type: 'application/json' });
  steps['export-share'] = async () => { await probe(); const f = exportFile(); try { if (navigator.canShare && navigator.canShare({ files: [f] })) await navigator.share({ files: [f] }); else await navigator.share({ title: 'Grossi Lab results', text: R.text() }); } catch (e) { if (e.name !== 'AbortError') steps['export-download'](); } };
  steps['export-copy'] = async () => { await probe(); try { await navigator.clipboard.writeText(R.text()); alert('Results copied. Paste them into the chat.'); } catch (e) { const w = $('#out15'); w.innerHTML = '<textarea rows="12" cols="40" readonly>' + U.esc(R.text()) + '</textarea>' + w.innerHTML; } };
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
    mark('restoring the older archive changes nothing', old.added === 0 && before.code === after.code && old.keptNewerOnDevice > 0 && old.changedOnBothKeptForReview === 0);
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

  /* ---------- Fit or Fill ---------- */
  const drawFrames = async () => {
    const sh = state.show, scene = $('#scene').value; sh.collection = $('#scene-c').value; let url;
    if (scene === 'own') { const im = $('#preview img'); if (!im) { $('#frames').innerHTML = '<p>Choose a picture in step 9 first.</p>'; return; } url = im.src; }
    else { if (sh.scene !== scene) { if (sh.url) URL.revokeObjectURL(sh.url); sh.url = URL.createObjectURL(await U.toBlob(S.scene(scene, '', 7), 'image/jpeg', 0.88)); sh.scene = scene; } url = sh.url; }
    sh.now = url; await F.render($('#frames'), url, sh.collection, sh); const own = sh.zoom != null || !!sh.turn;
    for (const m of ['fit', 'fill', 'adjust']) document.querySelector('[data-act="' + m + '"]').classList.toggle('ghost', m === 'adjust' ? !own : own || sh.mode !== m);
  };
  const showAs = (d) => { delete state.show.zoom; delete state.show.turn; Object.assign(state.show, d); return drawFrames(); };
  steps.fit = () => showAs({ mode: 'fit', position: [0.5, 0.5] }); steps.fill = () => showAs({ mode: 'fill', position: [0.5, 0.5] });
  steps.adjust = async () => { if ($('#scene').value === 'own' && !$('#preview img')) return say(10, 'T54', 'Adjust photo', 'info', { note: 'Choose a picture in step 9 first, or pick an invented one in the list above.' }); await drawFrames(); const d = await LAB.adjust.open(state.show.now, state.show.collection, state.show); if (!d) return null; await showAs(d); return say(10, 'T54', 'Photo adjusted', 'info', { picture: $('#scene').value, collection: state.show.collection, mode: d.mode, zoom: F.zoomOf(d), quarterTurns: d.turn || 0, position: d.position }); };
  steps.viewer = () => LAB.adjust.view($('#frames .pv-viewer img').src);
  const judged = (yes) => say(10, 'T52', 'How the photograph looks (your judgment)', yes ? 'pass' : 'fail', { picture: $('#scene').value, collection: state.show.collection, mode: state.show.mode, zoom: F.zoomOf(state.show), quarterTurns: state.show.turn || 0, position: state.show.position });
  steps['display-ok'] = () => judged(true); steps['display-no'] = () => judged(false);
  /** The choice must survive backup, erasing, restoring, a database upgrade and a new workbook. */
  steps['display-check'] = async () => {
    if ((await D.count('photos')) > 0) return say(10, 'T53', 'Fit or Fill is kept', 'info', { note: 'Erase all lab data first (step 3).' });
    const r = await op('display', 'Checking that the choice is kept…', async () => {
      const f = await K.trial(null, 'lab-display-check'), R0 = await P.read(f); await P.apply(R0, await P.plan(R0)); const recs = (await D.all('photos')).filter((x) => x.state === 'attached'), want = {};
      for (const [i, x] of recs.entries()) { const d = { mode: i % 2 ? 'fill' : 'fit', position: [+(0.1 * (i % 9)).toFixed(3), +(1 - 0.07 * i).toFixed(3)] }, more = i % 3 === 1 ? { zoom: i % 2 ? 3.25 : 0.4, turn: 1 + (i % 3) } : {}; Object.assign(d, more); await L.setDisplay(x.photoId, d.mode, d.position, more); want[x.photoId] = U.canonical(d); }
      const holds = async () => { const now = new Map((await D.all('photos')).map((x) => [x.photoId, x])); return Object.keys(want).every((k) => now.get(k) && U.canonical(now.get(k).display) === want[k]); }, hashes = async () => (await D.all('photos')).map((x) => x.photoId + x.contentHash).sort().join(), h0 = await hashes(), out = { photographs: recs.length, stored: await holds() };
      await W.replace(W.edition('B')); out.afterNewWorkbook = await holds(); await W.replace(W.edition('A')); await A.prepare({}); const z = await copies(A.prepared.files); A.prepared = null; await D.eraseAll(); await A.restore(z, {}); out.afterBackupEraseRestore = await holds(); await D.simulateUpgrade(); out.afterDatabaseUpgrade = await holds(); out.imagesUnchanged = (await hashes()) === h0; await D.eraseAll(); return out; });
    const ok = r.ok && ['stored', 'afterNewWorkbook', 'afterBackupEraseRestore', 'afterDatabaseUpgrade', 'imagesUnchanged'].every((k) => r.out[k]); await say(10, 'T53', 'Fit or Fill, zoom, turn and position are kept', ok ? 'pass' : 'fail', r.ok ? r.out : { error: r.error.message }, r.ms); return ok;
  };

  /* ---------- photograph packages ---------- */
  steps['pkg-make'] = async () => { const v = $('#pkg-size').value, r = await op('package', 'Making an invented package…', () => (v === 'trial' ? K.trial() : K.sized(Number(v), progress, () => state.cancel)), true); if (r.ok) state.pkgFile = r.out; await say(11, 'T90', 'Make a package', r.ok ? 'info' : 'fail', r.ok ? { size: U.bytes(r.out.size), next: 'Save it, then choose it with "Import Photograph Package"' } : { error: r.error.message }, r.ms); };
  const savePkg = async (how) => { if (!state.pkgFile) return say(11, 'T90', 'Save the package', 'info', { note: 'Make a package first' }); const f = state.pkgFile; try { if (how === 'share') await navigator.share({ files: [f] }); else { const a = document.createElement('a'), url = URL.createObjectURL(f); a.href = url; a.download = f.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); } await say(11, 'T90', 'Package handed to the system (' + how + ')', 'info', { size: U.bytes(f.size) }); } catch (e) { await say(11, 'T90', 'Save the package (' + how + ')', e.name === 'AbortError' ? 'info' : 'fail', { outcome: e.name + ': ' + e.message }); } };
  steps['pkg-share'] = () => savePkg('share'); steps['pkg-download'] = () => savePkg('download');
  const LINES = [['attach', 'To be added and shown'], ['history', 'To be kept with history'], ['primaryToSet', 'Primary photographs to be set'], ['existingPrimaryKept', 'Products keeping the primary they have'], ['skip-here', 'Already imported'], ['skip-reassigned', 'Already here, moved by you to another product'], ['skip-removed', 'Removed by you, not brought back'], ['withheld', 'Held for your confirmation'], ['unmatched', 'Held as unmatched'], ['replacementsProposed', 'Proposed replacements (off)'], ['samePictureOnAnotherProduct', 'Same picture already on another product'], ['notImported', 'Not imported (errors)'], ['filesIgnored', 'Files ignored'], ['productsWithPhotographAfter', 'Products with a photograph afterwards'], ['productsWithout', 'Products still without one']];
  /** The person chose a package. Read it, show what would happen, change nothing. */
  steps.package = async (file) => {
    state.pkg = null; $('#pkg-go').hidden = true; const wait = notReady([file]); if (wait) { await say(11, 'T91', 'Package not read: the file is not ready yet', 'info', { note: wait }); return null; }
    const r = await op('import-preview', 'Reading the package…', async () => { const R0 = await P.read(file, (f) => progress(f, 'Checking every picture…')); return { R: R0, plan: R0.fatal.length ? null : await P.plan(R0) }; });
    if (!r.ok) { await say(11, 'T91', 'Read package', 'fail', { size: U.bytes(file.size), error: r.error.name + ': ' + r.error.message }, r.ms); return null; }
    if (r.out.R.fatal.length) { $('#pkg-preview').innerHTML = '<div class="r fail">Refused: ' + U.esc(r.out.R.fatal[0]) + '</div>'; await say(11, 'T91', 'Package refused, nothing changed', 'info', { reason: r.out.R.fatal }, r.ms); return r.out; }
    state.pkg = r.out; const c = r.out.plan.counts, why = r.out.plan.actions.filter((a) => a.why.length && a.do !== 'attach').map((a) => '<li>' + U.esc((a.key ? a.key.replace(':', ' ') : 'no product') + ': ' + a.why.join('; ')) + '</li>').concat(r.out.plan.notImported.map((n) => '<li>Entry ' + n.n + ' not imported: ' + U.esc(n.why.join(' ')) + '</li>'));
    $('#pkg-preview').innerHTML = '<h3>Before anything is changed</h3><table><tr><td>Photographs in the package</td><td>' + r.out.R.entries.length + '</td></tr>' + LINES.filter(([k]) => c[k]).map(([k, t]) => '<tr><td>' + t + '</td><td>' + c[k] + '</td></tr>').join('') + '<tr><td>Storage needed</td><td>' + U.bytes(r.out.plan.bytesNeeded) + '</td></tr></table>' + (why.length ? '<ul>' + why.slice(0, 40).join('') + '</ul>' : '');
    $('#pkg-go').hidden = false; await say(11, 'T91', 'Package read and previewed (nothing changed yet)', 'pass', Object.assign({ size: U.bytes(file.size), entries: r.out.R.entries.length }, c), r.ms); return r.out;
  };
  steps['pkg-import'] = async () => { if (!state.pkg) return; const { R: R0, plan } = state.pkg, before = await A.status(), r = await op('import', 'Importing…', () => P.apply(R0, plan, { progress: (f) => progress(f, 'Adding photographs…') })), integ = await A.integrity(false), after = await A.status(); state.pkg = null; $('#pkg-go').hidden = true; $('#pkg-preview').innerHTML = '';
    const ok = r.ok && integ.ok && after.awaitingBackup >= before.awaitingBackup + r.out.added; await say(11, 'T92', 'Import', ok ? 'pass' : 'fail', r.ok ? Object.assign({}, r.out, { photographsNow: after.photographs, awaitingBackup: after.awaitingBackup, storedFilesOk: integ.ok }) : { error: r.error.name + ': ' + r.error.message, note: 'What was already added is kept. Import the same package again to finish.' }, r.ms); return ok; };
  const workbook = async (x) => { const r = await op('workbook', 'Replacing the workbook…', () => W.replace(W.edition(x))); await say(11, 'T96', 'Workbook replaced with edition ' + x, r.ok ? 'pass' : 'fail', r.ok ? r.out : { error: r.error.message }, r.ms); };
  steps['wb-a'] = () => workbook('A'); steps['wb-b'] = () => workbook('B');

  /** Everything the import must do, on invented data. Needs an empty lab. */
  steps['import-checks'] = async () => {
    if ((await D.count('photos')) > 0) return say(11, 'T99', 'The import checks need an empty lab', 'info', { note: 'Erase all lab data first (step 3).' });
    const t0 = performance.now(), pass = [], E = K.EXPECT; let current = '';
    const t = async (test, title, fn) => { current = title; let ok = false, d; try { d = await fn(); ok = Object.values(d).every((v) => v !== false); } catch (e) { d = { error: e.name + ': ' + e.message }; } pass.push([title, ok]); await say(11, test, title, ok ? 'pass' : 'fail', d); return ok; };
    const recs = async () => (await D.all('photos')).filter((r) => !r.deleted), by = async (k) => (await recs()).filter((r) => r.productKey === k && r.state === 'attached').sort((a, b) => a.order - b.order), code = async () => (await A.fingerprint()).code, go = async (f, o) => { const R0 = await P.read(f), plan = await P.plan(R0); return { R: R0, plan, done: R0.fatal.length ? null : await P.apply(R0, plan, o || {}) }; }, fresh = async () => { await D.eraseAll(); }, backup = async () => { await A.prepare({}); const z = await copies(A.prepared.files); A.prepared = null; return z; };
    busy('Running the import checks…', false);
    try {
      const file = await K.trial(null, 'lab-trial-checks'), pre = await P.read(file); let one, fullCode;
      await t('T91', 'Reconciliation preview counts every entry correctly', async () => { const c = (await P.plan(pre)).counts; return { shown: c.attach === E.attach, held: c.withheld === E.withheld, unmatched: c.unmatched === E.unmatched, notImported: c.notImported === E.notImported, primaries: c.primaryToSet === E.primaryToSet, nothingStoredYet: (await D.count('photos')) === 0, counts: JSON.stringify(c) }; });
      await t('T92', 'Several photographs per product, with group photographs as primaries', async () => { one = await go(file); const c1 = await by('cigars:1'), l4 = await by('liquor:L004'), w1 = await by('wine:W001'); fullCode = await code(); return { cigar1HasThreeInOrder: c1.length === 3 && c1.map((r) => r.order).join() === '1,2,3', groupIsPrimary: c1[0].primary && c1[0].shows === 'group' && !c1[1].primary && !c1[2].primary, closeUpIsAdditional: c1[1].shows === 'closeup', boxIsPrimary: l4[0].primary && l4[0].shows === 'presentation', wineHasTwo: w1.length === 2, fillChoiceArrived: (await by('wine:W003'))[0].display.mode === 'fill', defaultIsFit: c1[0].display.mode === 'fit', filesIntact: (await A.integrity(true)).ok }; });
      await t('T93', 'Uncertain, unmatched and wrongly identified photographs are kept but not shown', async () => { const all = await recs(), held = all.filter((r) => r.state === 'withheld'), un = all.filter((r) => r.state === 'unmatched'), w6 = held.find((r) => r.productKey === 'wine:W006'); return { heldThree: held.length === 3, uncertainHeld: held.some((r) => r.productKey === 'cigars:7' && r.hold.reason === 'uncertain'), wrongVintageHeld: held.some((r) => r.productKey === 'wine:W005' && r.hold.reason === 'identity'), otherProductNamed: !!w6 && w6.hold.why.join(' ').includes('W002'), unmatchedTwo: un.length === 2, noneIsPrimary: held.concat(un).every((r) => !r.primary && r.order == null), errorsNotStored: all.length === E.attach + E.withheld + E.unmatched, samePictureOnTwoProductsKeptTwice: (await A.sharedImages()) === 1 }; });
      await t('T94', 'An import never counts as a backup', async () => { const s = await A.status(); return { allAwaiting: s.awaitingBackup === s.photographs, neverVerified: s.lastVerified === null, noBackupRecorded: (await D.count('backups')) === 0 }; });
      await t('T95', 'Importing the same package twice adds nothing', async () => { const n = await D.count('photos'), again = await go(file); return { added: again.done.added === 0, count: (await D.count('photos')) === n, codeUnchanged: (await code()) === fullCode, recognised: again.plan.counts['skip-here'] === n }; });
      await t('T96', 'Replacing the workbook keeps, holds or sets aside photographs correctly', async () => { const ids = (await recs()).map((r) => r.photoId).sort().join(), b = await W.replace(W.edition('B')), all = await recs(), st = (k) => [...new Set(all.filter((r) => r.productKey === k).map((r) => r.state))].join();
        const o = { spellingKept: st('wine:W001') === 'attached', sameSizeWrittenDifferentlyKept: st('cigars:4') === 'attached', blankFilledKept: st('liquor:L001') === 'attached', otherVintageHeld: st('wine:W003') === 'withheld', blankedDetailHeld: st('liquor:L004') === 'withheld', missingProductSetAside: st('cigars:2') === 'unmatched', finishedToHistory: st('cigars:1') === 'history', noPhotographLost: (await recs()).map((r) => r.photoId).sort().join() === ids, result: JSON.stringify(b) };
        await W.replace(W.edition('A')); const back = await recs(), s2 = (k) => [...new Set(back.filter((r) => r.productKey === k).map((r) => r.state))].join(); o.returnWhenWorkbookCorrected = ['wine:W003', 'cigars:2', 'cigars:1'].every((k) => s2(k) === 'attached'); o.completedDetailNowProtected = s2('liquor:L001') === 'withheld'; o.uncertainStillHeld = s2('cigars:7') === 'withheld'; return o; });
      await fresh(); await go(file);
      let arch, moved, gone;
      await t('T97', 'Backup and restore after an import', async () => { const c = await code(); arch = await backup(); const ver = await A.verify(arch, { mark: true }), cov = (await A.status()).awaitingBackup; await fresh(); const r = await A.restore(arch, {}), again = await go(file); return { verified: ver.ok, thenNothingAwaiting: cov === 0, restoredExactly: (await code()) === c, restoredCovered: (await A.status()).awaitingBackup === 0, allAdded: r.added === E.attach + E.withheld + E.unmatched, importAfterRestoreAddsNothing: again.done.added === 0 }; });
      await t('T98', 'A reassigned photograph keeps its permanent ID, and importing again leaves it where you put it', async () => { moved = (await by('wine:W001'))[0]; await L.reassign(moved.photoId, 'wine:W004'); const now = await D.get('photos', moved.photoId), before = await code(), again = await go(file), fixed = await go(await K.trial(async (list) => { const e = list.find((x) => x.m.file.endsWith('W001-01.jpg')).m; Object.assign(e, { file: 'photos/wine/W004/W004-01.jpg', id: 'W004', identity: W.edition('A').rows['wine:W004'] }); list.length = 1; }, 'lab-trial-corrected'));
        const z = await backup(), c2 = await code(); await fresh(); await A.restore(z, {}); const after = await D.get('photos', moved.photoId); return { sameId: now.photoId === moved.photoId && now.productKey === 'wine:W004', oldProductGotNewPrimary: (await by('wine:W001')).some((r) => r.primary), importAgainChangesNothing: again.done.added === 0 && again.plan.counts['skip-reassigned'] === 1 && before === c2, correctedPackageAddsNoSecondCopy: fixed.done.added === 0, survivesBackupAndRestore: after.productKey === 'wine:W004' && (await code()) === c2, originRemembered: after.sourceSha256 === moved.sourceSha256 }; });
      await t('T99a', 'A removed photograph is not brought back by importing again', async () => { gone = (await by('cigars:2'))[0]; await L.remove(gone.photoId); const a1 = await go(file), s1 = (await D.get('photos', gone.photoId)).state; await A.emptyRemoved(); const a2 = await go(file), rec = await D.get('photos', gone.photoId); await L.remove(moved.photoId); await A.emptyRemoved(); const a3 = await go(file); return { stillRemoved: s1 === 'removed' && a1.done.added === 0, afterEmptyingNotBroughtBack: a2.done.added === 0 && !!rec.deleted, reassignedThenRemovedNotBroughtBack: a3.done.added === 0 && !!(await D.get('photos', moved.photoId)).deleted, listedInPreview: a3.plan.counts['skip-removed'] === 2 }; });
      await fresh();
      await t('T99b', 'Existing photographs and their primary are never changed', async () => { const p = LAB.synth.products().find((x) => x.key === 'wine:W001'), files = await S.makeImage(p, 1, 60000), mine = await S.record(p, 1, files, { source: 'camera' }); await D.savePhoto(mine, files); const v0 = (await D.get('photos', mine.photoId)).versionId; const g = await go(file), w = await by('wine:W001'); return { mineUntouched: (await D.get('photos', mine.photoId)).versionId === v0, stillPrimary: w[0].photoId === mine.photoId && w[0].primary, importedPlacedAfter: w.map((r) => r.order).join() === '1,2,3' && !w[1].primary && !w[2].primary, saidInPreview: g.plan.counts.existingPrimaryKept === 1 }; });
      await fresh();
      await t('T99c', 'SIMULATED: import interrupted, then run again', async () => { let e1; try { await go(file, { interruptAfter: 6 }); } catch (e) { e1 = e; } const mid = await A.integrity(true), n = await D.count('photos'), st = (await D.get('imports', 'lab-trial-checks')).state, again = await go(file); return { simulated: true, stopped: !!(e1 && e1.simulated) && n === 6, storedOnesIntact: mid.ok, recordedAsInterrupted: st === 'interrupted', secondRunAddedTheRest: again.done.added === E.attach + E.withheld + E.unmatched - 6, sameAsUninterrupted: (await code()) === fullCode, recordedAsComplete: (await D.get('imports', 'lab-trial-checks')).state === 'complete' }; });
      await t('T99d', 'An unmatched photograph is assigned, not copied, when its product arrives; a replacement is only proposed', async () => {
        const un = (await recs()).find((r) => r.state === 'unmatched' && !r.productKey), n0 = await D.count('photos'), g = await go(await K.trial(async (list, h) => { const e = list.find((x) => x.m.match === 'none'); Object.assign(e.m, { file: 'photos/liquor/L002/L002-01.jpg', collection: 'liquor', id: 'L002', match: 'confirmed', identity: h.rows['liquor:L002'], order: 1, primary: true }); list.splice(0, list.length, e); }, 'lab-trial-identified')), now = await D.get('photos', un.photoId);
        const old = (await by('liquor:L001'))[0], rf = await K.trial(async (list, h) => { list.length = 0; await h.put(await h.pic('bottle', 'L001 again'), 'liquor:L001', 1, true, { replaces: old.sourceSha256 }); }, 'lab-trial-replace'), R0 = await P.read(rf), plan = await P.plan(R0); const o = { assignedInPlace: g.done.assigned === 1 && g.done.added === 0 && now.productKey === 'liquor:L002' && now.state === 'attached' && (await D.count('photos')) === n0, proposed: plan.counts.replacementsProposed === 1 };
        await P.apply(R0, plan, { replacements: true }); const l1 = await by('liquor:L001'); return Object.assign(o, { onlyWhenChosen: l1.length === 1 && l1[0].photoId !== old.photoId && l1[0].primary, oldOneInRecentlyRemoved: (await D.get('photos', old.photoId)).state === 'removed' }); });
      await t('T89', 'A package is refused as a backup, and a backup is refused as a package', async () => { const v = await A.verify([file], { mark: true }), z = await backup(), r = await P.read(z[0]); return { packageNotVerified: !v.ok, backupNotImported: r.fatal.length === 1 && /backup archive/.test(r.fatal[0]) }; });
    } finally { await fresh(); idle(); await refresh(); }
    const failed = pass.filter((p) => !p[1]).map((p) => p[0]); await say(11, 'T99', 'Import checks: ' + (pass.length - failed.length) + ' of ' + pass.length + ' passed', failed.length ? 'fail' : 'pass', { failed: failed.length ? failed : 'none' }, performance.now() - t0); return failed.length === 0;
  };

  /* ---------- changed on two devices ---------- */
  const renderConflicts = async () => {
    const o = $('#conflicts'); if (!o) return; const cs = (await D.all('conflicts')).filter((c) => c.status === 'open'); (state.urls || []).forEach((u) => URL.revokeObjectURL(u)); state.urls = []; const pics = [];
    const facts = (r, diff) => { if (!r || r.deleted) return 'Permanently deleted'; const m = { 'product': (r.productKey || 'no product').replace(':', ' '), 'order': 'place ' + r.order, 'primary photograph': r.primary ? 'primary' : 'not primary', 'status (shown, archived, removed …)': r.state, 'crop, rotation and straightening': r.edit ? 'edited: ' + JSON.stringify(r.edit) : 'not edited', 'Fit or Fill, zoom, turn and position': r.display ? r.display.mode + (r.display.zoom != null ? ', zoom ' + r.display.zoom : '') + (r.display.turn ? ', turned ' + r.display.turn * 90 + '°' : '') + ' at ' + r.display.position.join(', ') : 'fit', 'identity confirmation': r.identityDecision ? r.identityDecision.status : 'not confirmed', 'note': r.note || 'no note', 'image': 'see picture', 'kind of photograph': r.shows || 'not stated' }; return diff.map((d) => (m[d] !== undefined ? d + ': ' + m[d] : d)).join(' · '); };
    const parts = []; for (const c of cs.slice(0, 12)) {
      const idn = c.kind === 'identity', d = idn ? await D.get('identities', c.key) : await D.get('photos', c.photoId), mine = idn ? null : await D.photoFile(c.photoId), other = c.image ? U.asBlob(c.image, 'image/jpeg') : c.other.deleted ? null : mine, img = (b) => { if (!b) return '<span class="nopic">no picture</span>'; const u = URL.createObjectURL(b); state.urls.push(u); pics.push(u); return '<img alt="" data-u="' + (pics.length - 1) + '">'; };
      parts.push('<div class="conflict" data-id="' + c.conflictId + '"><b>' + U.esc(idn ? 'Identity of ' + c.key.replace(':', ' ') : 'Photograph of ' + ((d && d.productKey) || c.other.productKey || 'unknown').replace(':', ' ')) + '</b><small>Differs in: ' + U.esc(c.differences.join(', ')) + '</small><div class="two"><div>' + (idn ? '' : img(mine)) + '<span>This device: ' + U.esc(idn ? JSON.stringify(d.decision) : facts(d, c.differences)) + '</span></div><div>' + (idn ? '' : img(other)) + '<span>Other device: ' + U.esc(idn ? JSON.stringify(c.other.decision) : facts(c.other, c.differences)) + '</span></div></div><div class="row">' + btn('decide', 'Keep this device’s', '', ' data-choice="here"') + btn('decide', 'Use the other', 'ghost', ' data-choice="other"') + (c.kind === 'photograph' ? btn('decide', 'Keep both', 'ghost', ' data-choice="both"') : '') + '</div></div>'); }
    o.innerHTML = parts.join('') + (cs.length > 12 ? '<p>' + (cs.length - 12) + ' more after these.</p>' : ''); o.querySelectorAll('img[data-u]').forEach((i) => { i.src = pics[Number(i.dataset.u)]; });
  };
  steps.decide = async (el) => { const c = await D.get('conflicts', el.closest('.conflict').dataset.id); await A.resolve(c.conflictId, el.dataset.choice); await say(12, 'T36', 'Conflict decided by you', 'info', { choice: { here: 'this device', other: 'the other device', both: 'both kept' }[el.dataset.choice], differedIn: c.differences }); await refresh(); };
  /** For the test with a real iPhone and a real Mac: both change the same photograph, each differently. */
  steps['change-one'] = async () => { const r = (await D.all('photos')).filter((x) => x.state === 'attached' && !x.deleted).sort((a, b) => (a.photoId < b.photoId ? -1 : 1))[0]; if (!r) return say(12, 'T37', 'Change one photograph', 'info', { note: 'This device has no test photographs yet' }); const pos = [Math.round(Math.random() * 100) / 100, Math.round(Math.random() * 100) / 100]; await L.setDisplay(r.photoId, 'fill', pos); await say(12, 'T37', 'One photograph changed on this device', 'info', { photograph: r.productKey.replace(':', ' '), nowShownAs: 'fill at ' + pos.join(', ') }); await refresh(); };
  const after = [{ shows: 'other' }, { shows: 'label' }];
  /** For each fact, both devices end at the same revision number with the same image, differing only in that fact. */
  const CASES = [
    ['image content', null, null, ['image']],
    ['product assignment', { productKey: 'cigars:140', collection: 'cigars' }, { productKey: 'cigars:141', collection: 'cigars' }, ['product']],
    ['primary photograph', (r) => { r.primary = !r.primary; }, null, ['primary photograph']], ['order', { order: 41 }, { order: 42 }, ['order']],
    ['crop and straightening', { edit: { crop: [0, 0, 0.9, 1], quarterTurns: 0, straightenDegrees: 1 } }, { edit: { crop: [0, 0, 0.9, 1], quarterTurns: 0, straightenDegrees: -1 } }, ['crop, rotation and straightening']],
    ['Fit or Fill', { display: { mode: 'fill', position: [0.5, 0.5] } }, null, ['Fit or Fill, zoom, turn and position']], ['position', { display: { mode: 'fit', position: [0.5, 0.2] } }, { display: { mode: 'fit', position: [0.5, 0.8] } }, ['Fit or Fill, zoom, turn and position']],
    ['removal', { state: 'removed', removedAt: '2027-01-01' }, null, ['status (shown, archived, removed …)']], ['identity confirmation', { identityDecision: { status: 'confirmed', by: 'owner' } }, { identityDecision: { status: 'rejected', by: 'owner' } }, ['identity confirmation']],
  ];
  const twoDevices = async () => {
    await S.generate(9 * MB, { avgBytes: 220 * 1024, seed: 99 }); const pool = (await D.all('photos')).filter((r) => r.state === 'attached' && !r.note).sort((a, b) => (a.photoId < b.photoId ? -1 : 1)), ids = CASES.map((_, i) => pool[i].photoId), X = { only: pool[9].photoId, mac: pool[10].photoId, both: pool[11].photoId, uneven: pool[12].photoId, deleted: pool[13].photoId, idKey: pool[14].productKey };
    await A.prepare({}); const base = await copies(A.prepared.files); A.prepared = null; const pictures = [await S.makeImage({ id: 'iPhone', collection: 'wine' }, 1, 90000), await S.makeImage({ id: 'Mac', collection: 'wine' }, 1, 90000)];
    const play = async (side) => {                                          /* side 0 = the iPhone, 1 = the Mac */
      for (const [i, c] of CASES.entries()) { if (i === 0) { await D.replaceImage(ids[0], pictures[side].image, pictures[side].thumb); await D.updatePhoto(ids[0], after[1]); continue; } if (side === 0 || c[2]) { await D.updatePhoto(ids[i], c[1 + side]); await D.updatePhoto(ids[i], after[1]); } else for (const a of after) await D.updatePhoto(ids[i], a); }
      await D.updatePhoto(X.both, { note: 'the same change made on both' }); if (side === 0) { await D.updatePhoto(X.only, { note: 'changed on the iPhone only' }); await D.updatePhoto(X.uneven, { note: 'one change' }); await D.updatePhoto(X.deleted, { state: 'removed' }); }
      else { await D.updatePhoto(X.mac, { note: 'changed on the Mac only' }); for (const n of ['a', 'b', 'c']) await D.updatePhoto(X.uneven, { note: n }); await D.updatePhoto(X.deleted, { note: 'edited on the Mac' }); }
      await D.updateIdentity(X.idKey, { decision: { status: side ? 'different product' : 'confirmed', by: 'owner' } });
    };
    await play(0); const phoneDeleted = X.deleted; await D.tx(['photos', 'photoData'], 'readwrite', (tx) => { const g = tx.objectStore('photos').get(phoneDeleted); g.onsuccess = () => { const r = g.result, x = { photoId: r.photoId, deleted: true, deletedAt: U.now(), rev: r.rev, stateHash: r.stateHash, versionId: r.versionId, ancestors: r.ancestors, productKey: r.productKey, sourceSha256: null }; V.next(x); tx.objectStore('photos').put(x); tx.objectStore('photoData').delete(phoneDeleted); }; });
    await A.prepare({}); const phone = await copies(A.prepared.files); A.prepared = null; const phoneRecs = new Map((await D.all('photos')).map((r) => [r.photoId, r])); await D.eraseAll(); await A.restore(base, {}); await play(1);
    return { ids, X, base, phone, phoneRecs };
  };
  steps['conflict-demo'] = async () => { if ((await D.count('photos')) > 0) return say(12, 'T36', 'The example needs an empty lab', 'info', { note: 'Erase all lab data first (step 3).' }); const r = await op('conflict-demo', 'Playing both devices…', async () => { const s = await twoDevices(); return A.restore(s.phone, {}); }); await say(12, 'T36', 'Example ready: decide each one', r.ok ? 'info' : 'fail', r.ok ? { toDecide: r.out.changedOnBothKeptForReview + r.out.identityConflicts } : { error: r.error.message }, r.ms); };
  steps['conflict-checks'] = async () => {
    if ((await D.count('photos')) > 0) return say(12, 'T35', 'The two-device checks need an empty lab', 'info', { note: 'Erase all lab data first (step 3).' });
    const t0 = performance.now(), pass = [], n = CASES.length, t = async (test, title, fn) => { let ok = false, d; try { d = await fn(); ok = Object.values(d).every((v) => v !== false); } catch (e) { d = { error: e.name + ': ' + e.message }; } pass.push([title, ok]); await say(12, test, title, ok ? 'pass' : 'fail', d); }, code = async () => (await A.fingerprint()).code, all = async () => new Map((await D.all('photos')).map((r) => [r.photoId, r]));
    busy('Playing the iPhone and the Mac…', false); let s, mac0;
    try {
      s = await twoDevices(); mac0 = await all(); const same = s.ids.map((id) => [s.phoneRecs.get(id), mac0.get(id)]);
      await t('T33', 'The test is real: same revision number, same image, different facts', async () => ({ sameRevisionInEveryCase: same.every(([a, b]) => a.rev === b.rev && a.rev > 1), sameImageExceptTheImageCase: same.every(([a, b], i) => (i === 0) !== (a.contentHash === b.contentHash)), eachDiffersOnlyInItsOwnFact: same.every(([a, b], i) => U.canonical(V.differences(a, b)) === U.canonical(CASES[i][3])), cases: CASES.map((c) => c[0]).join(', ') }));
      await t('T33a', 'A backup from the other device does not count for a photograph changed on both', async () => { const v = await A.verify(s.phone, { mark: true }), now = await all(); return { archiveItselfIsSound: v.ok, reportedAsChangedOnBoth: v.compare.changedOnBoth === n + 2, noneMarkedAsBackedUp: s.ids.concat(s.X.uneven, s.X.deleted, s.X.mac).every((id) => !A.covered(now.get(id))), sameChangeOnBothIsCovered: A.covered(now.get(s.X.both)), identityRecordsNotCovered: (await A.status()).ledgerAwaitingBackup }; });
      let rep; await t('T34', 'Restoring keeps both versions and overwrites nothing', async () => { const before = U.canonical([...(await all()).values()].map((r) => [r.photoId, r.versionId, r.stateHash])); rep = await A.restore(s.phone, {}); const c = (await D.all('conflicts')), now = await all(); return { everyConflictListed: rep.changedOnBothKeptForReview === n + 2 && rep.identityConflicts === 1 && c.length === n + 3, thisDeviceUnchanged: U.canonical([...now.values()].map((r) => [r.photoId, r.versionId, r.stateHash])) === before, otherVersionKeptWhole: s.ids.every((id) => { const x = c.find((k) => k.photoId === id); return x && x.other.stateHash === s.phoneRecs.get(id).stateHash; }), otherImageKeptWhereItDiffers: !!c.find((k) => k.photoId === s.ids[0]).image, differenceNamed: s.ids.every((id, i) => U.canonical(c.find((k) => k.photoId === id).differences) === U.canonical(CASES[i][3])), unevenRevisionsAlsoCaught: !!c.find((k) => k.photoId === s.X.uneven && !k.sameRevisionNumber), deletionAgainstEditCaught: c.find((k) => k.photoId === s.X.deleted).kind === 'deleted-there' && !now.get(s.X.deleted).deleted, changedOnlyElsewhereListedNotApplied: rep.newerInArchive === 1 && rep.newerInArchiveApplied === 0 }; });
      await t('T34a', 'Restoring again does not list the same conflict twice', async () => { const c0 = (await D.all('conflicts')).length, again = await A.restore(s.phone, {}); return { noneAdded: (await D.all('conflicts')).length === c0 && again.changedOnBothKeptForReview === 0, recognised: again.conflictsAlreadyListed === n + 2 }; });
      await t('T34b', 'Undecided conflicts are part of a backup', async () => { const c = await code(); await A.prepare({}); const z = await copies(A.prepared.files), v = await A.verify(z, { mark: true }), aw = (await A.status()).awaitingBackup; A.prepared = null; await D.eraseAll(); await A.restore(z, {}); const cs = await D.all('conflicts'); return { verified: v.ok, thenNothingAwaiting: aw === 0, restoredWithConflicts: cs.length === n + 3 && (await code()) === c, imageOfOtherVersionRestored: !!cs.find((k) => k.photoId === s.ids[0]).image }; });
      await t('T34c', 'A photograph changed only on the other device is brought over when you ask', async () => { const r = await A.restore(s.phone, { applyNewer: true }), now = await all(); return { applied: r.newerInArchiveApplied === 1 && now.get(s.X.only).note === 'changed on the iPhone only', conflictsLeftAlone: (await D.all('conflicts')).filter((c) => c.status === 'open').length === n + 3 }; });
      let macArchive, macCode; await t('T35a', 'Your decisions are carried out: this device, the other, or both', async () => { const pick3 = ['other', 'here', 'both'], before = (await all()).size, results = []; for (const [i, id] of s.ids.entries()) { const c = (await D.all('conflicts')).find((k) => k.photoId === id && k.status === 'open'), ch = pick3[i % 3], r = await A.resolve(c.conflictId, ch); results.push(ch === 'other' ? r.stateHash === s.phoneRecs.get(id).stateHash : r.stateHash === mac0.get(id).stateHash); }
        for (const c of (await D.all('conflicts')).filter((k) => k.status === 'open')) await A.resolve(c.conflictId, 'here'); const now = await all(), img = await D.photoFile(s.ids[0]); macCode = await code(); await A.prepare({}); macArchive = await copies(A.prepared.files); A.prepared = null;
        return { eachDecisionCarriedOut: results.every(Boolean), chosenImageInPlace: (await U.sha256(img)) === s.phoneRecs.get(s.ids[0]).contentHash, keptBothAsSeparatePhotographs: now.size === before + CASES.filter((_, i) => i % 3 === 2).length, noneLeft: (await A.status()).conflicts === 0, decidedOnesAwaitBackup: s.ids.every((id) => !A.covered(now.get(id))), filesIntact: (await A.integrity(true)).ok }; });
      await t('T35b', 'The other device receives your decisions without being asked again', async () => { await D.eraseAll(); await A.restore(s.phone, {}); const r = await A.restore(macArchive, { applyNewer: true }); return { noNewConflicts: r.changedOnBothKeptForReview === 0 && r.identityConflicts === 0, bothDevicesNowAgree: (await code()) === macCode }; });
      await t('T35c', 'Two photographs claiming to be primary are listed; the one already here keeps its place', async () => { await D.eraseAll(); const p = S.products()[20], mk = async (nm) => { const f = await S.makeImage({ id: nm, collection: 'wine' }, 1, 70000); return [await S.record(p, 1, f), f]; }, a = await mk('one'), b = await mk('two'); await D.savePhoto(a[0], a[1]); await A.prepare({}); const z = await copies(A.prepared.files); A.prepared = null; await D.eraseAll(); await D.savePhoto(b[0], b[1]); const r = await A.restore(z, {}), rs = (await D.all('photos')); const first = A.primaryOf(rs).photoId === b[0].photoId; await L.setPrimary(a[0].photoId); return { bothKept: rs.length === 2, listed: r.productsToReview === 1, ownOneShownFirst: first, onePrimaryAfterDeciding: (await D.all('photos')).filter((x) => x.primary).length === 1 }; });
    } catch (e) { pass.push(['set-up', false]); await say(12, 'T33', 'The two-device checks could not run', 'fail', { error: e.name + ': ' + e.message }); }
    finally { await D.eraseAll(); A.prepared = null; idle(); await refresh(); }
    const failed = pass.filter((p) => !p[1]).map((p) => p[0]); await say(12, 'T35', 'Two-device checks: ' + (pass.length - failed.length) + ' of ' + pass.length + ' passed', failed.length ? 'fail' : 'pass', { simulated: 'both devices were played on this one', failed: failed.length ? failed : 'none' }, performance.now() - t0); return failed.length === 0;
  };

  /* ---------- launch ---------- */
  const launch = async () => {
    $('#build').textContent = LAB.BUILD; render();
    state.results = (await D.kv.get('results')) || []; renderResults();
    const e = await probe(); $('#mode').textContent = e.standalone ? 'installed' : 'in a browser tab (install it for valid results)';
    const cut = await D.kv.get('op');
    if (cut) { await D.del('kv', 'op'); await D.kv.set('notice', { name: cut.name, at: U.now() }); const integ = await A.integrity(false); await R.add('T60', 'A previous step did not finish: "' + cut.name + '"', integ.ok ? 'pass' : 'fail', { startedAt: cut.startedAt, detectedAt: U.now(), storedFilesIntact: integ.ok, problems: integ.problemCount || undefined, note: 'The lab was closed or suspended during this step. Stored photographs were checked afterwards.' }); }
    const cutImport = (await D.all('imports')).find((i) => i.state === 'running'); if (cutImport) { await D.put('imports', Object.assign(cutImport, { state: 'interrupted' })); await R.add('T61', 'An import was interrupted. Import the same package again to finish it', 'info', { startedAt: cutImport.startedAt, note: 'What was already added is kept and complete.' }); }
    const m = await D.kv.get('persistMarker'), fp = await A.fingerprint(), launches = (await D.kv.get('launches')) || [], prev = launches[launches.length - 1];
    if (m && prev) { const gapDays = (Date.now() - Date.parse(prev.at)) / 86400000; if (gapDays >= 6.9 && !m.reported) { const deep = await A.integrity(true), ok = m.code === fp.code && deep.ok; await R.add('T70', 'Storage survived ' + gapDays.toFixed(1) + ' days unopened', ok ? 'pass' : 'fail', { markerSetAt: m.setAt, lastOpenedBefore: prev.at, libraryCodeThen: m.code, libraryCodeNow: fp.code, photographs: fp.photos, everyChecksumConfirmed: deep.ok }); m.reported = U.now(); await D.kv.set('persistMarker', m); } }
    launches.push({ at: U.now(), standalone: e.standalone, photographs: fp.photos, code: fp.code }); await D.kv.set('launches', launches.slice(-200));
    const bu = JSON.parse(localStorage.getItem('lab.beforeUpdate') || 'null');
    if (bu && bu.build !== LAB.BUILD) { localStorage.removeItem('lab.beforeUpdate'); const deep = await A.integrity(true); await R.add('T80', 'Data survived an app update (' + bu.build + ' to ' + LAB.BUILD + ')', bu.code === fp.code && deep.ok ? 'pass' : 'fail', { before: bu.code, after: fp.code, photographs: fp.photos, everyChecksumConfirmed: deep.ok, problems: deep.problemCount || undefined }); }
    try { if (D.storeAs === 'blob' && !(await D.kv.get('sliceReported'))) { const sl = await D.sliceProbe(); if (sl) { await D.kv.set('sliceReported', true); await R.add('T03', sl.affected ? 'This device stores a whole file where only a part was saved (the lab now avoids this)' : 'This device stores parts of files correctly', 'info', sl); } } } catch (e) { /* a diagnostic only */ }
    await A.clearTemp(); await refresh();
    document.addEventListener('click', (ev) => { const b = ev.target.closest('[data-act]'); if (!b) return; const f = steps[b.dataset.act]; if (f) Promise.resolve(f(b)).catch((err) => R.add('ERR', 'Unexpected error in "' + b.dataset.act + '"', 'fail', { error: String((err && err.message) || err) })); });
    $('#busy-cancel').addEventListener('click', () => { state.cancel = true; $('#busy-note').textContent = 'Stopping after the current photograph…'; });
    const onPick = (id, fn) => document.addEventListener('change', (ev) => { if (ev.target.id !== id) return; const files = [...ev.target.files]; ev.target.value = ''; if (files.length) Promise.resolve(fn(files)).catch((err) => R.add('ERR', 'Unexpected error', 'fail', { error: String((err && err.message) || err) })); });
    onPick('pkg-file', (f) => steps.package(f[0])); onPick('verify-files', (f) => steps.verify(f)); onPick('restore-files', (f) => steps.restore(f));
    onPick('cam', (f) => steps.pictures(f, 'camera')); onPick('lib', (f) => steps.pictures(f, 'photo library')); onPick('files', (f) => steps.pictures(f, 'Files'));
    $('#scene').addEventListener('change', () => showAs({ mode: 'fit', position: [0.5, 0.5] })); $('#scene-c').addEventListener('change', drawFrames); await drawFrames();
    if ('serviceWorker' in navigator && window.top === window.self) navigator.serviceWorker.register('sw.js').catch(() => {});
    LAB.ready = true;
  };
  LAB.steps = steps; LAB.refresh = refresh;
  launch().catch((e) => { $('#status').textContent = 'The lab could not start: ' + ((e && e.message) || e); });
})();
