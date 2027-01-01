/* Grossi Lab: device database. The layout follows the proposed "database version 2" of the real app so the test exercises it.
   Stores: kv, identities, photos (records), photoData (image files), backups, oplog, imports, conflicts. */
(function () {
  'use strict';
  const LAB = window.LAB, NAME = 'grossi-lab', V = LAB.versions, U = LAB.util;
  /* an earlier build could give up keeping files for good after one false alarm (a locked phone): forget that decision, and keep one that a real trial reached */
  if (localStorage.getItem('lab.storeAs') === 'buffer' && !localStorage.getItem('lab.storeWhy')) localStorage.removeItem('lab.storeAs');
  const D = (LAB.db = { name: NAME, storeAs: localStorage.getItem('lab.storeAs') || 'blob', fellBack: localStorage.getItem('lab.storeWhy') || null, simulatedLimit: null, written: 0 });
  let handle = null, opening = null;
  const target = () => Math.max(2, Number(localStorage.getItem('lab.dbv') || 2));

  D.TIMEOUT = 20000;
  D.open = () => {
    if (handle) return Promise.resolve(handle);
    if (opening) return opening;                                       /* never two connections: a forgotten one would block a later upgrade */
    opening = new Promise((res, rej) => {
      let late = false; const stop = U.patience(D.TIMEOUT, () => { late = true; const e = new Error(blocked ? 'The database is open in another tab' : 'The browser did not open the database'); e.name = 'TimeoutError'; rej(e); }); let blocked = false;
      const rq = indexedDB.open(NAME, target());
      rq.onupgradeneeded = (ev) => {
        const db = rq.result, old = ev.oldVersion;
        if (old < 2) {
          db.createObjectStore('kv');
          db.createObjectStore('identities', { keyPath: 'key' });
          const p = db.createObjectStore('photos', { keyPath: 'photoId' });
          p.createIndex('productKey', 'productKey'); p.createIndex('state', 'state'); p.createIndex('contentHash', 'contentHash');
          db.createObjectStore('photoData', { keyPath: 'photoId' });
          db.createObjectStore('backups', { keyPath: 'archiveId' });
          db.createObjectStore('oplog', { autoIncrement: true });
          db.createObjectStore('imports', { keyPath: 'packageId' });
          db.createObjectStore('conflicts', { keyPath: 'conflictId' });
        }
        if (old >= 2 && ev.newVersion > old) {            /* the simulated later upgrade: only ever adds */
          const nm = 'upgradeProbe' + ev.newVersion;
          if (!db.objectStoreNames.contains(nm)) db.createObjectStore(nm);
          const p = rq.transaction.objectStore('photos');
          if (!p.indexNames.contains('modifiedAt')) p.createIndex('modifiedAt', 'modifiedAt');
        }
      };
      rq.onsuccess = () => { stop(); const db = rq.result; if (late) { db.close(); return; } db.onversionchange = () => { db.close(); if (handle === db) handle = null; }; db.onclose = () => { if (handle === db) handle = null; }; handle = db; res(db); };
      rq.onerror = () => { stop(); rej(rq.error); }; rq.onblocked = () => { blocked = true; };            /* an earlier connection is still finishing: wait for it */
    }).finally(() => { opening = null; });
    return opening;
  };
  D.close = () => { if (handle) { handle.close(); handle = null; } };
  D.version = async () => (await D.open()).version;
  /** Run fn(tx) in one transaction; resolves with fn's value once the transaction has committed.
      A watchdog ends the wait if the browser never answers: some browsers have been seen to neither finish nor fail a write.
      If the phone itself cancels the write (locked, or another app in front), nothing of it is kept, so it is simply done again. */
  D.retries = 0; D.retryLog = [];      /* when a save cancelled by the system was done again, and on which attempt */
  D.tx = async (stores, mode, fn, limit) => {
    for (let n = 0; ; n++) { try { return await once(stores, mode, fn, limit); } catch (e) { if (!e || !e.cancelledBySystem || n >= 3) throw e; D.retries++; D.retryLog.push({ at: U.now(), into: [].concat(stores).join('+'), attempt: n + 2, reason: String(e.message || e.name).slice(0, 80) }); await U.onScreen(); await U.sleep(150 * (n + 1)); } }
  };
  const once = async (stores, mode, fn, limit) => {
    const db = await D.open();
    return new Promise((res, rej) => {
      let tx; try { tx = db.transaction(stores, mode); } catch (e) { if (e && e.name === 'InvalidStateError') { if (handle === db) handle = null; e.cancelledBySystem = true; } rej(e); return; } let out, settled = false;
      const stop = U.patience(limit || D.TIMEOUT, () => { if (settled) return; settled = true; const e = new Error('The browser did not finish saving within ' + Math.round((limit || D.TIMEOUT) / 1000) + ' seconds'); e.name = 'TimeoutError'; try { tx.abort(); } catch (x) {} rej(e); });
      const end = (f, v) => { if (settled) return; settled = true; stop(); f(v); };
      tx.oncomplete = () => end(res, out); tx.onabort = () => end(rej, tx.error && !/AbortError|UnknownError/.test(tx.error.name) ? tx.error : Object.assign(new Error('The phone stopped this step while it was saving. Nothing was half written; run it again to finish.'), { name: 'StoppedError', cancelledBySystem: true })); tx.onerror = () => {};
      try { out = fn(tx); } catch (e) { try { tx.abort(); } catch (x) {} end(rej, e); }
    });
  };
  const rq = (r) => new Promise((res, rej) => { const stop = U.patience(D.TIMEOUT, () => { const e = new Error('The browser did not answer a read within ' + D.TIMEOUT / 1000 + ' seconds'); e.name = 'TimeoutError'; rej(e); }); r.onsuccess = () => { stop(); res(r.result); }; r.onerror = () => { stop(); rej(r.error); }; });

  /** Find out, in a separate throwaway database, whether this browser can keep image files as files. A browser that cannot
      may fail, or may simply never answer; doing the trial elsewhere keeps the real database free of a stuck write. */
  D.checkMode = () => {
    if (D.modeChecked) return D.modeChecked;
    D.modeChecked = (async () => {
      if (localStorage.getItem('lab.storeAs') === 'buffer') { D.storeAs = 'buffer'; return 'buffer'; }
      const why = await new Promise((done) => {
        let over = false; const finish = (v) => { if (!over) { over = true; done(v); } }; U.patience(5000, () => finish('no answer within 5 seconds'));
        try { const o = indexedDB.open(NAME + '-probe-' + Date.now(), 1); o.onupgradeneeded = () => o.result.createObjectStore('p'); o.onerror = () => finish('probe database could not be opened');
          o.onsuccess = () => { try { const db = o.result, tx = db.transaction('p', 'readwrite'); tx.objectStore('p').put({ b: new Blob([new Uint8Array(2048)], { type: 'image/jpeg' }) }, 1);
            tx.oncomplete = () => { const g = db.transaction('p').objectStore('p').get(1); g.onsuccess = () => { const ok = g.result && g.result.b instanceof Blob && g.result.b.size === 2048; db.close(); try { indexedDB.deleteDatabase(db.name); } catch (x) {} finish(ok ? null : 'the stored file did not come back intact'); }; g.onerror = () => finish('the stored file could not be read back'); };
            tx.onabort = () => finish(String((tx.error && tx.error.name) || 'refused') + (tx.error && tx.error.message ? ': ' + tx.error.message : '')); } catch (e) { finish(String(e.name || e)); } }; } catch (e) { finish(String(e.name || e)); }
      });
      if (why) { D.storeAs = 'buffer'; D.fellBack = why; localStorage.setItem('lab.storeAs', 'buffer'); localStorage.setItem('lab.storeWhy', why); }
      return D.storeAs;
    })();
    return D.modeChecked;
  };
  D.get = async (store, key) => rq((await D.open()).transaction(store).objectStore(store).get(key));
  D.all = async (store) => rq((await D.open()).transaction(store).objectStore(store).getAll());
  D.count = async (store) => rq((await D.open()).transaction(store).objectStore(store).count());
  D.put = (store, value, key) => D.tx([store], 'readwrite', (tx) => { key === undefined ? tx.objectStore(store).put(value) : tx.objectStore(store).put(value, key); });
  D.del = (store, key) => D.tx([store], 'readwrite', (tx) => { tx.objectStore(store).delete(key); });
  D.kv = { get: (k) => D.get('kv', k), set: (k, v) => D.put('kv', v, k) };
  D.log = (entry) => D.put('oplog', Object.assign({ at: LAB.util.now() }, entry));

  /** What is actually stored: always one complete, independent copy of the picture's bytes. Some versions of Safari's engine store
      the whole source file where a picture was made from parts (slices) of another file: the size still looks right but the content
      is wrong once the page has let go of the original. A fresh copy has no parts, so it cannot be affected. */
  D.whole = async (b) => { if (!b) return b; const bytes = b instanceof Blob ? await b.arrayBuffer() : b; return D.storeAs === 'buffer' ? bytes : new Blob([bytes], { type: (b instanceof Blob && b.type) || 'image/jpeg' }); };

  /** Save one photograph (record + files) in a single transaction: either all of it is stored or none. */
  D.savePhoto = async (rec, files) => {
    if (!rec.versionId) V.first(rec);
    const size = (files.image ? files.image.size || files.image.byteLength : 0) + (files.original ? files.original.size || files.original.byteLength : 0) + (files.thumb ? files.thumb.size || files.thumb.byteLength : 0);
    if (D.simulatedLimit != null && D.written + size > D.simulatedLimit) { const e = new Error('Simulated: the device has no space left'); e.name = 'QuotaExceededError'; e.simulated = true; throw e; }
    await D.checkMode();
    const write = async (limit) => { const data = { photoId: rec.photoId };
      for (const k of ['image', 'original', 'thumb']) if (files[k]) data[k] = await D.whole(files[k]);
      await D.tx(['photos', 'photoData'], 'readwrite', (tx) => { tx.objectStore('photos').put(rec); tx.objectStore('photoData').put(data); }, limit); };
    try { await write(); }
    catch (e) {   /* some browser modes cannot keep image files as files inside the database; keep their bytes instead */
      if (D.storeAs !== 'blob' || (e && (e.name === 'QuotaExceededError' || e.cancelledBySystem))) throw e;
      D.storeAs = 'buffer'; /* until the lab is next opened: only a real trial (checkMode) decides for good */ D.fellBack = String((e && e.name) || e) + ': ' + String((e && e.message) || ''); await write(); }
    D.written += size;
  };
  D.photoFile = async (photoId, which) => { const d = await D.get('photoData', photoId); if (!d || !d[which || 'image']) return null; return LAB.util.asBlob(d[which || 'image'], 'image/jpeg'); };
  /** Change photographs' records in one transaction: [[photoId, change], ...]. change is an object or a function that edits the record.
      Every real change makes a new version that remembers the one before it. */
  D.updatePhotos = (list) => D.tx(['photos'], 'readwrite', (tx) => {
    const st = tx.objectStore('photos');
    for (const [photoId, change] of list) { const g = st.get(photoId); g.onsuccess = () => { const r = g.result; if (!r || r.deleted) return; if (typeof change === 'function') change(r); else Object.assign(r, change); const v = r.versionId; V.next(r); if (r.versionId !== v) r.modifiedAt = LAB.util.now(); st.put(r); }; }
  });
  D.updatePhoto = (photoId, change) => D.updatePhotos([[photoId, change]]);
  D.updateIdentity = (key, change) => D.tx(['identities'], 'readwrite', (tx) => { const st = tx.objectStore('identities'), g = st.get(key); g.onsuccess = () => { const r = g.result; if (!r) return; Object.assign(r, change); V.next(r); st.put(r); }; });
  /** Give a photograph a new image (an edit): record and files change together or not at all. */
  D.replaceImage = async (photoId, image, thumb, change) => {
    await D.checkMode(); const U = LAB.util, buf = new Uint8Array(await image.arrayBuffer()), hash = await U.sha256(buf.buffer), img = await D.whole(image), th = thumb ? await D.whole(thumb) : null, was = await D.get('photoData', photoId), orig = was && was.original ? await D.whole(was.original) : null, oldThumb = was && was.thumb ? await D.whole(was.thumb) : null;
    await D.tx(['photos', 'photoData'], 'readwrite', (tx) => { const ps = tx.objectStore('photos'), ds = tx.objectStore('photoData'), g = ps.get(photoId), h = ds.get(photoId); let r = null;
      g.onsuccess = () => { r = g.result; }; h.onsuccess = () => { const d = h.result; if (!r || !d) return; Object.assign(r, { contentHash: hash, crc32: U.crc32(buf), bytes: buf.length }, change || {}); V.next(r); r.modifiedAt = U.now(); d.image = img; if (orig) d.original = orig; if (th || oldThumb) d.thumb = th || oldThumb; ps.put(r); ds.put(d); }; });
  };
  /** Does this device have the "slices" fault? One launch stores three letters cut from ten, in a small separate database; a later
      launch reads them back. Resolves with null (nothing to report yet), or { affected, stored, cameBack }. */
  D.sliceProbe = async () => {
    const db = await new Promise((res, rej) => { const o = indexedDB.open(NAME + '-slice-check', 1); o.onupgradeneeded = () => o.result.createObjectStore('p'); o.onsuccess = () => res(o.result); o.onerror = () => rej(o.error); });
    try {
      const v = await rq(db.transaction('p').objectStore('p').get('slice'));
      if (v) { const text = await v.text(); return { affected: text !== 'abc', stored: 'abc', cameBack: text, sizeReported: v.size }; }
      await new Promise((res, rej) => { const tx = db.transaction('p', 'readwrite'); tx.objectStore('p').put(new Blob(['abcdefghij']).slice(0, 3), 'slice'); tx.oncomplete = res; tx.onabort = () => rej(tx.error); }); return null;
    } finally { db.close(); }
  };
  /** Erase everything except the results list, and give the space back.
      Safari's engine does not remove the picture files when a store is emptied with clear(): they stay on the device, unseen and not
      counted. Its database file also never gets smaller. Deleting the whole database removes both. What must survive is first put
      aside in localStorage, so closing the lab half-way loses nothing (see D.recover). */
  const ERASED_KEYS = ['ledgerProtected', 'workbook', 'persistMarker', 'restoreProgress', 'lastExport', 'lastVerified', 'notice'], ASIDE = 'lab.keepWhileErasing';
  const dropDatabase = () => new Promise((res, rej) => { const stop = U.patience(D.TIMEOUT, () => { const e = new Error('The database is open in another tab, so its space could not be given back'); e.name = 'TimeoutError'; rej(e); }); const r = indexedDB.deleteDatabase(NAME); r.onsuccess = () => { stop(); res(); }; r.onerror = () => { stop(); rej(r.error || new Error('The database could not be deleted')); }; });
  const putBack = async () => { const kept = JSON.parse(localStorage.getItem(ASIDE) || 'null'); if (!kept) return; await D.tx(['kv'], 'readwrite', (tx) => { for (const [k, v] of kept) tx.objectStore('kv').put(v, k); }); localStorage.removeItem(ASIDE); };
  /** If the lab was closed while erasing, put the results list back. Runs at launch, before anything is read. */
  D.recover = async () => { if (!localStorage.getItem(ASIDE)) return false; if ((await D.count('photos')) === 0 && !(await D.kv.get('results'))) await putBack(); else localStorage.removeItem(ASIDE); return true; };
  D.spaceReturned = null;            /* did the last erase delete the whole database? */
  D.eraseAll = async () => {
    const h = await D.open(), tx0 = h.transaction('kv').objectStore('kv'), [keys, vals] = await Promise.all([rq(tx0.getAllKeys()), rq(tx0.getAll())]), kept = keys.map((k, n) => [k, vals[n]]).filter(([k]) => !ERASED_KEYS.includes(k));
    try {
      localStorage.setItem(ASIDE, JSON.stringify(kept)); D.close(); await dropDatabase(); await D.open(); await putBack(); D.spaceReturned = true;
    } catch (e) {                    /* never leave the erase undone: empty the stores, and say that the space was not given back */
      D.spaceWhy = String((e && e.message) || e); await D.open();      /* a delete that was only late has happened by now: then the new database is empty */
      if ((await D.count('photos')) === 0 && !(await D.kv.get('results')) && kept.some(([k]) => k === 'results')) { await putBack(); D.spaceReturned = true; D.written = 0; return; }
      D.spaceReturned = false;
      await D.tx(['kv', 'identities', 'photos', 'photoData', 'backups', 'oplog', 'imports', 'conflicts'], 'readwrite', (tx) => { for (const s of ['identities', 'photos', 'photoData', 'backups', 'oplog', 'imports', 'conflicts']) tx.objectStore(s).clear(); for (const k of ERASED_KEYS) tx.objectStore('kv').delete(k); for (const [k, v] of kept) tx.objectStore('kv').put(v, k); });
      localStorage.removeItem(ASIDE);
    }
    D.written = 0;
  };
  /** What the lab itself keeps on this device, measured by reading the sizes of the stored files, not taken from the browser. */
  D.measure = async () => {
    const size = (b) => (b ? b.size || b.byteLength || 0 : 0), out = { photographs: 0, pictures: 0, thumbnails: 0, otherVersions: 0, temporaryArchives: 0, temporaryArchiveFiles: 0, appFiles: 0, databases: null };
    const keys = await rq((await D.open()).transaction('photoData').objectStore('photoData').getAllKeys());
    for (const k of keys) { const d = await D.get('photoData', k); if (!d) continue; out.photographs++; out.pictures += size(d.image) + size(d.original); out.thumbnails += size(d.thumb); }
    for (const c of await D.all('conflicts')) out.otherVersions += size(c.image) + size(c.thumb);
    try { const root = await navigator.storage.getDirectory(); for await (const [, h] of root.entries()) if (h.kind === 'file') { out.temporaryArchiveFiles++; out.temporaryArchives += (await h.getFile()).size; } } catch (e) { out.temporaryArchives = null; }
    try { for (const n of await caches.keys()) { const c = await caches.open(n); for (const r of await c.keys()) { const x = await c.match(r); out.appFiles += (await x.blob()).size; } } } catch (e) { out.appFiles = null; }
    try { out.databases = (await indexedDB.databases()).map((x) => x.name.replace(/-probe-.*/, '-probe')); } catch (e) {}
    return out;
  };
  /** Open the database one version higher, the way a later release would, adding to it without touching what is there. */
  D.simulateUpgrade = async () => { const v = await D.version(); D.close(); localStorage.setItem('lab.dbv', String(v + 1)); await D.open(); return { from: v, to: await D.version() }; };
})();
