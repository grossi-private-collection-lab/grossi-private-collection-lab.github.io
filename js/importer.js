/* Grossi Lab: importing a photograph package prepared outside the app (format "grossi-photo-import", version 1).
   This is not a restore. A package brings pictures and says which product each one shows; everything else (permanent photograph ID,
   thumbnail, identity snapshot, state, version) is created here. Nothing in a package counts as a backup.
   The rules are those of the External Photograph Import Specification, and the same as the Python checker's. */
(function () {
  'use strict';
  const LAB = window.LAB, U = LAB.util, D = LAB.db, Z = LAB.zip, V = LAB.versions, N = LAB.identity, A = LAB.archive, I = LAB.imaging;
  const P = (LAB.importer = { FORMAT: 'grossi-photo-import', VERSION: 1 });
  const C = ['wine', 'liquor', 'cigars'], ID = { wine: /^W\d{3,}$/, liquor: /^L\d{3,}$/, cigars: /^[1-9]\d{0,4}$/ }, SHOWS = ['single', 'group', 'presentation', 'closeup', 'label', 'other'];
  const PATH = /^[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/, JUNK = /(^|\/)(__MACOSX\/|\.DS_Store$|Thumbs\.db$|desktop\.ini$|\._)/, HEX = /^[0-9a-fA-F]{64}$/;
  const HARD_SIDE = 4096, HARD_BYTES = 8000000, HARD_PHOTOS = 1000, HARD_TOTAL = 500 * 1048576;
  const obj = (v) => v && typeof v === 'object' && !Array.isArray(v), unit = (v) => typeof v === 'number' && v >= 0 && v <= 1, pair = (v) => Array.isArray(v) && v.length === 2 && v.every(unit);

  /** Size, kind and leftover camera data of a picture. Throws a plain sentence when it cannot be used. */
  P.imageInfo = (b) => {
    const u16 = (o) => (b[o] << 8) | b[o + 1], asc = (o, n) => String.fromCharCode.apply(null, b.subarray(o, o + n));
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
      const r = { format: 'jpeg', width: null, height: null, process: null, camera: false, gps: false, orientation: null }; let i = 2; const n = b.length;
      while (i + 4 <= n) {
        if (b[i] !== 0xff) throw new Error('Damaged JPEG structure'); while (i < n && b[i] === 0xff) i++; const m = b[i++]; if (m === 1 || (m >= 0xd0 && m <= 0xd8)) continue; if (m === 0xd9) break; if (i + 2 > n) throw new Error('Truncated JPEG');
        const len = u16(i), s = i + 2;
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) { r.height = u16(s + 1); r.width = u16(s + 3); r.components = b[s + 5]; r.process = m <= 0xc2 ? 'ordinary' : 'unsupported'; }
        else if (m === 0xe1 && asc(s, 6) === 'Exif\0\0') { r.camera = true; try { const t = s + 6, le = b[t] === 0x49, g16 = (o) => (le ? b[o] | (b[o + 1] << 8) : u16(o)), g32 = (o) => (le ? (g16(o) | (g16(o + 2) << 16)) >>> 0 : ((g16(o) << 16) | g16(o + 2)) >>> 0), d = t + g32(t + 4), c = g16(d); if (d + 2 + c * 12 > i + len) throw new Error('x'); for (let k = 0; k < c; k++) { const e = d + 2 + 12 * k, tag = g16(e); if (tag === 0x8825) r.gps = true; if (tag === 0x0112) r.orientation = g16(e + 8); } } catch (e) { r.gps = true; } }
        else if (m === 0xe1 && asc(s, 28) === 'http://ns.adobe.com/xap/1.0/') r.camera = true; else if (m === 0xed) r.camera = true; else if (m === 0xda) break;
        i += len;
      }
      if (!r.width) throw new Error('No image size found in the JPEG'); return r;
    }
    if (b[0] === 0x89 && asc(1, 3) === 'PNG') { if (b.length < 33 || asc(12, 4) !== 'IHDR') throw new Error('Damaged PNG structure'); const u32 = (o) => ((u16(o) << 16) | u16(o + 2)) >>> 0; return { format: 'png', width: u32(16), height: u32(20) }; }
    if (asc(4, 4) === 'ftyp') throw new Error('HEIC, HEIF and AVIF files are not accepted in a package; convert to JPEG'); if (asc(0, 4) === 'RIFF' && asc(8, 4) === 'WEBP') throw new Error('WebP files are not accepted in a package; convert to JPEG');
    throw new Error('Not a JPEG or PNG image');
  };

  /** The permanent ID an imported photograph gets: the same picture for the same product is always the same photograph, on any device. */
  P.photoId = (collection, id, sha) => { const h = U.sha256text(['grossi-photo-import', collection || 'none', id || 'none', sha].join('|')); return [h.slice(0, 8), h.slice(8, 12), '8' + h.slice(13, 16), '8' + h.slice(17, 20), h.slice(20, 32)].join('-'); };

  /** Read and validate a package. Changes nothing. { fatal: [...] } means the whole package is refused. */
  P.read = async (file, progress) => {
    const R = { fatal: [], entries: [], ignored: [], warnings: [], manifest: null, name: file.name, size: file.size }; let zip;
    const refuse = (t) => { R.fatal.push(t); return R; };
    try { zip = await Z.open(file); } catch (e) { return refuse('This is not a complete ZIP file. ' + e.message); } R.zip = zip;
    const names = [...zip.entries.keys()].filter((n) => !JUNK.test(n)), roots = [...new Set(names.map((n) => n.split('/')[0]))];
    if (names.some((n) => zip.entries.get(n).encrypted)) return refuse('The ZIP is password protected. Packages must not be encrypted.');
    if (/^grossi-photo-archive/.test(zip.comment) || (names.some((n) => n.endsWith('END.json')) && names.some((n) => n.endsWith('index.json')))) return refuse('This is a Grossi backup archive, not an import package. Backups are restored with "Restore from backup", never imported.');
    let root = ''; if (!names.includes('manifest.json')) { if (roots.length === 1 && names.includes(roots[0] + '/manifest.json')) { root = roots[0] + '/'; R.warnings.push('Everything sits inside one folder'); } else return refuse('manifest.json was not found at the top level of the ZIP.'); }
    let M; try { let t = await Z.read(zip, root + 'manifest.json'); if (t[0] === 0xef && t[1] === 0xbb) t = t.subarray(3); M = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(t)); } catch (e) { return refuse('manifest.json is not valid UTF-8 JSON.'); }
    if (!obj(M) || M.format !== P.FORMAT) return refuse('manifest.json does not say "format": "' + P.FORMAT + '".'); if (M.version !== P.VERSION) return refuse('Package version ' + JSON.stringify(M.version) + ' is not supported.');
    if (typeof M.packageId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9-]{7,63}$/.test(M.packageId)) return refuse('"packageId" must be 8 to 64 letters, digits and hyphens.');
    if (!Array.isArray(M.photos) || !M.photos.length) return refuse('"photos" must be a list with at least one entry.'); if (M.photos.length > HARD_PHOTOS) return refuse('The package lists ' + M.photos.length + ' photographs. The limit is ' + HARD_PHOTOS + ' per package.');
    R.manifest = M; R.root = root; R.manifestHash = await U.sha256(U.enc(JSON.stringify(M)).buffer); const seen = new Map(); let total = 0;
    for (let n = 0; n < M.photos.length; n++) {
      const e = M.photos[n], x = { n: n + 1, file: obj(e) ? e.file : null, errors: [], raw: e, ok: false }; R.entries.push(x); const bad = (t) => x.errors.push(t);
      if (!obj(e)) { bad('Each entry must be an object.'); continue; }
      if (typeof e.file !== 'string' || !PATH.test(e.file) || e.file.split('/').includes('..') || e.file.length > 180) { bad('"file" must be a path inside the ZIP using only letters, digits, dot, hyphen and underscore, with forward slashes.'); continue; }
      if (seen.has(e.file.toLowerCase())) { bad('The same file is listed twice.'); continue; } seen.set(e.file.toLowerCase(), n);
      const c = e.collection, m = e.match, id = Number.isInteger(e.id) ? String(e.id) : e.id; x.id = id;
      if (!['confirmed', 'uncertain', 'none'].includes(m)) bad('"match" must be "confirmed", "uncertain" or "none".'); if (!C.includes(c) && !(m === 'none' && c == null)) bad('"collection" must be "wine", "liquor" or "cigars".');
      if (m === 'confirmed' || m === 'uncertain') {
        if (typeof id !== 'string' || !C.includes(c) || !ID[c].test(id)) bad('"id" ' + JSON.stringify(e.id) + ' is not a valid ' + (c || 'product') + ' ID.');
        if (!obj(e.identity)) bad('"identity" is required: the product\'s identity fields copied from the workbook.');
        else if (C.includes(c)) { const miss = N.FIELDS[c].filter((k) => !(k in e.identity)); if (miss.length) bad('"identity" is missing: ' + miss.join(', ') + '. Use null for a blank cell.'); for (const k of N.FIELDS[c].slice(0, N.NAME_FIELDS)) if (k in e.identity && !N.plain(e.identity[k])) bad('"identity" field "' + k + '" must not be blank.'); }
        if (!Number.isInteger(e.order) || e.order < 1) bad('"order" must be a whole number, 1 or more.'); if (typeof e.primary !== 'boolean') bad('"primary" must be true or false.'); if (m === 'uncertain' && e.primary === true) bad('An uncertain photograph cannot be the primary photograph.');
      } else if (m === 'none' && id != null && id !== '') bad('"match": "none" means no product ID is given. Use "uncertain" with a suggested ID instead.');
      const f = /^photos\/([^/]+)\/([^/]+)\//.exec(e.file); if (m === 'confirmed' && f && !x.errors.length && (f[1] !== c || f[2] !== id)) bad('The folder says ' + f[1] + ' ' + f[2] + ' but the manifest says ' + c + ' ' + id + '.');
      if (e.focus != null && !pair(e.focus)) bad('"focus" must be two numbers between 0 and 1: [across, down].');
      if (e.display != null && !(obj(e.display) && ['fit', 'fill'].includes(e.display.mode) && (e.display.position == null || pair(e.display.position)) && (e.display.zoom == null || (typeof e.display.zoom === 'number' && e.display.zoom >= 0 && e.display.zoom <= V.MAX_ZOOM && (e.display.mode === 'fill') === (e.display.zoom >= 1))) && (e.display.turn == null || [0, 1, 2, 3].includes(e.display.turn)))) bad('"display" must give "mode" ("fit" or "fill") and, optionally, "position" as two numbers between 0 and 1, "zoom" (below 1 for "fit", 1 to ' + V.MAX_ZOOM + ' for "fill") and "turn" (0, 1, 2 or 3 quarter turns).');
      if (e.shows != null && !SHOWS.includes(e.shows)) bad('"shows" must be one of: ' + SHOWS.join(', ') + '.'); if (e.takenOn != null && !/^\d{4}-\d{2}-\d{2}$/.test(String(e.takenOn))) bad('"takenOn" must be a date written YYYY-MM-DD.');
      for (const [k, lim] of [['note', 300], ['sourceFile', 200]]) if (e[k] != null && (typeof e[k] !== 'string' || Array.from(e[k]).length > lim)) bad('"' + k + '" must be text of at most ' + lim + ' characters.'); if (e.replaces != null && !(typeof e.replaces === 'string' && HEX.test(e.replaces))) bad('"replaces" must be the 64-character SHA-256 of the earlier image.');
      const z = zip.entries.get(root + e.file); if (!z) { bad('The file is listed in the manifest but is not in the ZIP.'); continue; } if (z.usize > HARD_BYTES) { bad('The file is ' + (z.usize / 1e6).toFixed(1) + ' MB. The limit for one image is 8 MB.'); continue; }
      let b; try { b = await Z.read(zip, root + e.file); } catch (err) { bad(err.message); continue; } total += b.length; x.bytes = b.length;
      if (e.bytes !== b.length) bad('"bytes" says ' + e.bytes + ' but the file is ' + b.length + ' bytes.'); x.sha = await U.sha256(b.buffer); if (typeof e.sha256 !== 'string' || e.sha256.toLowerCase() !== x.sha) bad('"sha256" does not match the file.');
      let info; try { info = P.imageInfo(b); } catch (err) { bad(err.message + '.'); continue; } x.info = info; const ext = e.file.toLowerCase().split('.').pop();
      if ((info.format === 'jpeg') !== (ext === 'jpg' || ext === 'jpeg') || (info.format === 'png') !== (ext === 'png')) bad('The file name ends in .' + ext + ' but the content is ' + info.format.toUpperCase() + '.');
      if (e.width !== info.width || e.height !== info.height) bad('"width" and "height" say ' + e.width + ' x ' + e.height + ' but the image is ' + info.width + ' x ' + info.height + '.'); if (Math.max(info.width, info.height) > HARD_SIDE) bad('The image is ' + Math.max(info.width, info.height) + ' pixels on its longest side. The limit is ' + HARD_SIDE + '.');
      if (info.format === 'jpeg') { if (info.process === 'unsupported') bad('This kind of JPEG is not accepted. Save as an ordinary baseline or progressive JPEG.'); if (info.components === 4) bad('CMYK JPEG. Convert to sRGB.'); if (info.gps) bad('The image contains location (GPS) data. Remove all camera data before packaging.'); if (info.orientation != null && info.orientation !== 1) bad('The image relies on an orientation tag. Rotate the pixels upright and remove the tag.'); }
      if (!x.errors.length) { x.ok = true; x.match = m; x.collection = c || null; x.key = m === 'none' ? null : c + ':' + id; x.asSupplied = info.format === 'jpeg' && !info.camera && Math.max(info.width, info.height) <= I.MAX; }
      if (progress && n % 10 === 9) { progress((n + 1) / M.photos.length); await U.sleep(0); }
    }
    /* within one product: each place once, each picture once, one primary */
    const groups = new Map(); for (const x of R.entries) if (x.ok && x.key) (groups.get(x.key) || groups.set(x.key, []).get(x.key)).push(x);
    for (const [key, xs] of groups) { const o = new Map(), h = new Map(), label = key.replace(':', ' '); let prim = null;
      for (const x of xs) { if (o.has(x.raw.order)) { x.ok = false; x.errors.push('Order ' + x.raw.order + ' is used twice for ' + label + '.'); } else o.set(x.raw.order, 1); if (h.has(x.sha)) { x.ok = false; x.errors.push('The same picture is listed twice for ' + label + '.'); } else h.set(x.sha, 1); }
      for (const x of xs) if (x.ok && x.match === 'confirmed' && x.raw.primary) { if (prim) { x.ok = false; x.errors.push('More than one primary photograph is marked for ' + label + '.'); } else prim = x; } }
    if (total > HARD_TOTAL) return refuse('The photographs total ' + Math.round(total / 1048576) + ' MB. The limit is 500 MB per package.');
    const listed = new Set(R.entries.map((x) => String(x.file || '').toLowerCase())); R.ignored = names.filter((n) => n.startsWith(root)).map((n) => n.slice(root.length)).filter((n) => n !== 'manifest.json' && n !== 'README.txt' && !listed.has(n.toLowerCase())); R.totalBytes = total; return R;
  };

  /** Decide what would happen to every photograph, against the workbook and the photographs already here. Changes nothing. */
  P.plan = async (R, opt) => {
    opt = opt || {}; const w = await LAB.workbook.current(), all = await D.all('photos'), byId = new Map(all.map((r) => [r.photoId, r])), out = { actions: [], notImported: [], counts: {} }, planned = new Set();
    const count = (k) => { out.counts[k] = (out.counts[k] || 0) + 1; }, here = (r) => (r.deleted ? 'permanently deleted by you' : r.state === 'removed' ? 'in Recently Removed' : null);
    for (const x of R.entries.slice().sort((a, b) => (a.ok && b.ok ? (a.key || '~') === (b.key || '~') ? (a.raw.order || 0) - (b.raw.order || 0) : 0 : 0))) {
      if (!x.ok) { out.notImported.push({ n: x.n, file: x.file, why: x.errors }); count('notImported'); continue; }
      const e = x.raw, photoId = P.photoId(x.key ? x.collection : null, x.key ? x.id : null, x.sha), a = { n: x.n, file: x.file, key: x.key, photoId, x, why: [] }; out.actions.push(a);
      if (planned.has(photoId)) { a.do = 'skip-here'; a.why.push('The same picture is listed twice'); count(a.do); continue; } planned.add(photoId);
      const mine = byId.get(photoId), sameHere = x.key ? all.find((r) => r.sourceSha256 === x.sha && r.productKey === x.key) || all.find((r) => !r.deleted && r.contentHash === x.sha && r.productKey === x.key) : null, known = mine || sameHere;
      if (known) { const gone = here(known); a.known = known.photoId;
        if (gone) { a.do = 'skip-removed'; a.why.push('You removed this photograph: it is ' + gone + '. An import does not bring it back.'); }
        else if (mine && x.key && known.productKey !== x.key) { a.do = 'skip-reassigned'; a.why.push('Already here. You have since moved it to ' + known.productKey.replace(':', ' ') + '; it stays there.'); }
        else { a.do = 'skip-here'; a.why.push(known.state === 'withheld' ? 'Already here, held for your confirmation' : 'Already imported'); } count(a.do); continue; }
      if (!x.key) { a.do = 'unmatched'; a.why.push('No product was identified'); count(a.do); continue; }
      /* a picture held as unmatched that now arrives with its product: the photograph already here is assigned, no second copy */
      const orphan = all.find((r) => !r.deleted && r.state === 'unmatched' && r.sourceSha256 === x.sha && !r.productKey); if (orphan) a.assign = orphan.photoId;
      const row = w.rows[x.key], hist = w.history[x.key];
      if (!row && !hist) { a.do = 'unmatched'; a.why.push(x.key.replace(':', ' ') + ' is not in the workbook'); count(a.do); continue; }
      const id = row ? e.identity : Object.fromEntries(N.FIELDS[x.collection].map((f) => [f, e.identity[f]])), cmp = N.compare(x.collection, id, row || hist); a.why = cmp.why; a.row = row || hist;
      if (cmp.why.length) { const other = Object.keys(w.rows).find((k) => k !== x.key && k.startsWith(x.collection + ':') && N.exact(x.collection, e.identity, w.rows[k])); if (other) { cmp.outcome = 'withheld'; a.why.push('The identity given is that of ' + other.replace(':', ' ')); } }
      if (x.match === 'uncertain') { a.do = 'withheld'; a.hold = 'uncertain'; a.why.push('Marked uncertain by the preparer'); } else if (cmp.outcome === 'withheld') { a.do = 'withheld'; a.hold = 'identity'; } else a.do = row ? 'attach' : 'history';
      if (e.replaces && a.do === 'attach') { const old = all.find((r) => !r.deleted && r.state === 'attached' && r.productKey === x.key && r.sourceSha256 === e.replaces.toLowerCase()); if (old) { a.replaces = old.photoId; count('replacementsProposed'); } }
      const elsewhere = all.find((r) => !r.deleted && r.sourceSha256 === x.sha && r.productKey && r.productKey !== x.key); if (elsewhere) { a.why.push('The same picture is already on ' + elsewhere.productKey.replace(':', ' ')); count('samePictureOnAnotherProduct'); }
      count(a.do);
    }
    /* which photograph becomes primary: only where the product has none */
    const per = new Map(); for (const a of out.actions) if (a.do === 'attach') (per.get(a.key) || per.set(a.key, []).get(a.key)).push(a);
    for (const [key, as] of per) { if (all.some((r) => r.state === 'attached' && r.productKey === key && r.primary)) { if (as.some((a) => a.x.raw.primary)) count('existingPrimaryKept'); continue; } (as.find((a) => a.x.raw.primary) || as.slice().sort((p, q) => p.x.raw.order - q.x.raw.order)[0]).primary = true; count('primaryToSet'); }
    const shown = new Set(all.filter((r) => r.state === 'attached').map((r) => r.productKey)); for (const k of per.keys()) shown.add(k); out.counts.productsWithPhotographAfter = [...shown].filter((k) => w.rows[k]).length; out.counts.productsWithout = Object.keys(w.rows).filter((k) => !shown.has(k)).length;
    out.counts.filesIgnored = R.ignored.length; out.bytesNeeded = out.actions.filter((a) => !/^skip/.test(a.do)).reduce((n, a) => n + a.x.bytes, 0); out.workbook = w.name; return out;
  };

  const thumb = U.thumb;
  /** Carry out a plan. Only adds. Each photograph is stored whole or not at all; importing the same package again finishes an interrupted import. */
  P.apply = async (R, plan, opt) => {
    opt = opt || {}; const M = R.manifest, src = { kind: 'import', packageId: M.packageId }, log = { packageId: M.packageId, manifestHash: R.manifestHash, preparedBy: M.preparedBy || null, startedAt: U.now(), state: 'running', counts: plan.counts }, done = { added: 0, assigned: 0, replaced: 0 }, report = [], all = (await D.all('photos')).filter((r) => !r.deleted); await D.put('imports', log);
    for (const a of plan.actions) {
      if (/^skip/.test(a.do)) { report.push([a.n, a.do, a.why]); continue; }
      if (opt.interruptAfter != null && done.added + done.assigned >= opt.interruptAfter) { await D.put('imports', Object.assign(log, { state: 'interrupted' })); const e = new Error('Simulated: the import was interrupted'); e.simulated = true; e.done = done; throw e; }
      const e = a.x.raw, attach = a.do === 'attach' || a.do === 'history', display = e.display ? V.display(e.display) : e.focus ? { mode: 'fill', position: e.focus } : V.DISPLAY();
      const facts = { productKey: a.key, collection: a.x.collection, state: { attach: 'attached', history: 'history', withheld: 'withheld', unmatched: 'unmatched' }[a.do], primary: attach && !!a.primary, order: attach ? LAB.library.nextOrder(all, a.key) : null, display, shows: e.shows || null, note: e.note || null, identityAtCapture: a.do === 'attach' || a.do === 'history' ? a.row : e.identity || null };
      if (a.do === 'withheld') { facts.hold = { reason: a.hold, why: a.why }; facts.proposed = { order: e.order, primary: e.primary }; }
      if (a.assign) { Object.assign(all.find((r) => r.photoId === a.assign), facts); await D.updatePhoto(a.assign, (r) => { Object.assign(r, facts); if (!facts.hold) { delete r.hold; delete r.proposed; } }); done.assigned++; report.push([a.n, 'assigned', a.why]); continue; }
      const bytes = await Z.read(R.zip, R.root + e.file); let image = new Blob([bytes], { type: 'image/jpeg' }), w = a.x.info.width, h = a.x.info.height, hash = a.x.sha, crc = U.crc32(bytes), size = bytes.length;
      if (!a.x.asSupplied) { const r = await I.process(new File([bytes], a.x.info.format === 'png' ? 'x.png' : 'x.jpg', { type: a.x.info.format === 'png' ? 'image/png' : 'image/jpeg' }), 'import'); if (!r.image) throw new Error(r.report.error || 'A picture could not be prepared'); image = r.image; const b = new Uint8Array(await image.arrayBuffer()); hash = await U.sha256(b.buffer); crc = U.crc32(b); size = b.length; w = r.report.outputWidth; h = r.report.outputHeight; }
      const rec = Object.assign({ photoId: a.photoId, rev: 1, addedAt: U.now(), modifiedAt: U.now(), source: Object.assign({ file: e.file, match: e.match, sourceFile: e.sourceFile || null, takenOn: e.takenOn || null }, src), sourceSha256: a.x.sha, contentHash: hash, crc32: crc, bytes: size, width: w, height: h, edit: null, original: null }, facts);
      if (opt.replacements && a.replaces) { const old = all.find((r) => r.photoId === a.replaces); rec.order = old.order; rec.primary = old.primary; await D.savePhoto(rec, { image, thumb: await thumb(image) }); await D.updatePhoto(old.photoId, { state: 'removed', removedAt: U.now(), primary: false }); done.replaced++; }
      else await D.savePhoto(rec, { image, thumb: await thumb(image) });
      all.push(rec); done.added++; report.push([a.n, a.do, a.why]); if (opt.progress) opt.progress(done.added / Math.max(1, plan.actions.length)); if (done.added % 10 === 0) await U.sleep(0);
    }
    for (const n of plan.notImported) report.push([n.n, 'not imported', n.why]);
    await D.put('imports', Object.assign(log, { state: 'complete', finishedAt: U.now(), added: done.added, report })); await D.log({ op: 'import', packageId: M.packageId, added: done.added }); return done;
  };
})();
