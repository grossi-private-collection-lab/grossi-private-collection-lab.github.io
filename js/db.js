/* Grossi Lab: device database. The layout follows the proposed "database version 2" of the real app so the test exercises it.
   Stores: kv, identities, photos (records), photoData (image files), backups, oplog. */
(function () {
  'use strict';
  const LAB = window.LAB, NAME = 'grossi-lab';
  const D = (LAB.db = { name: NAME, storeAs: localStorage.getItem('lab.storeAs') || 'blob', fellBack: localStorage.getItem('lab.storeWhy') || null, simulatedLimit: null, written: 0 });
  let handle = null;
  const target = () => Math.max(2, Number(localStorage.getItem('lab.dbv') || 2));

  D.open = () => {
    if (handle) return Promise.resolve(handle);
    return new Promise((res, rej) => {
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
        }
        if (old >= 2 && ev.newVersion > old) {            /* the simulated later upgrade: only ever adds */
          const nm = 'upgradeProbe' + ev.newVersion;
          if (!db.objectStoreNames.contains(nm)) db.createObjectStore(nm);
          const p = rq.transaction.objectStore('photos');
          if (!p.indexNames.contains('modifiedAt')) p.createIndex('modifiedAt', 'modifiedAt');
        }
      };
      rq.onsuccess = () => { handle = rq.result; handle.onversionchange = () => { handle.close(); handle = null; }; res(handle); };
      rq.onerror = () => rej(rq.error); rq.onblocked = () => rej(new Error('The database is open in another tab'));
    });
  };
  D.close = () => { if (handle) { handle.close(); handle = null; } };
  D.version = async () => (await D.open()).version;
  /** Run fn(tx) in one transaction; resolves with fn's value once the transaction has committed.
      A watchdog ends the wait if the browser never answers: some browsers have been seen to neither finish nor fail a write. */
  D.TIMEOUT = 20000;
  D.tx = async (stores, mode, fn, limit) => {
    const db = await D.open();
    return new Promise((res, rej) => {
      const tx = db.transaction(stores, mode); let out, settled = false;
      const timer = setTimeout(() => { if (settled) return; settled = true; const e = new Error('The browser did not finish saving within ' + Math.round((limit || D.TIMEOUT) / 1000) + ' seconds'); e.name = 'TimeoutError'; try { tx.abort(); } catch (x) {} rej(e); }, limit || D.TIMEOUT);
      const end = (f, v) => { if (settled) return; settled = true; clearTimeout(timer); f(v); };
      tx.oncomplete = () => end(res, out); tx.onabort = () => end(rej, tx.error || new Error('The operation was cancelled')); tx.onerror = () => {};
      try { out = fn(tx); } catch (e) { try { tx.abort(); } catch (x) {} end(rej, e); }
    });
  };
  const rq = (r) => new Promise((res, rej) => { const t = setTimeout(() => { const e = new Error('The browser did not answer a read within ' + D.TIMEOUT / 1000 + ' seconds'); e.name = 'TimeoutError'; rej(e); }, D.TIMEOUT); r.onsuccess = () => { clearTimeout(t); res(r.result); }; r.onerror = () => { clearTimeout(t); rej(r.error); }; });

  /** Find out, in a separate throwaway database, whether this browser can keep image files as files. A browser that cannot
      may fail, or may simply never answer; doing the trial elsewhere keeps the real database free of a stuck write. */
  D.checkMode = () => {
    if (D.modeChecked) return D.modeChecked;
    D.modeChecked = (async () => {
      if (localStorage.getItem('lab.storeAs') === 'buffer') { D.storeAs = 'buffer'; return 'buffer'; }
      const why = await new Promise((done) => {
        let over = false; const finish = (v) => { if (!over) { over = true; done(v); } }; setTimeout(() => finish('no answer within 5 seconds'), 5000);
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

  /** Save one photograph (record + files) in a single transaction: either all of it is stored or none. */
  D.savePhoto = async (rec, files) => {
    const size = (files.image ? files.image.size || files.image.byteLength : 0) + (files.original ? files.original.size || files.original.byteLength : 0) + (files.thumb ? files.thumb.size || files.thumb.byteLength : 0);
    if (D.simulatedLimit != null && D.written + size > D.simulatedLimit) { const e = new Error('Simulated: the device has no space left'); e.name = 'QuotaExceededError'; e.simulated = true; throw e; }
    await D.checkMode();
    const write = async (limit) => { const data = { photoId: rec.photoId };
      for (const k of ['image', 'original', 'thumb']) if (files[k]) data[k] = D.storeAs === 'buffer' && files[k] instanceof Blob ? await files[k].arrayBuffer() : files[k];
      await D.tx(['photos', 'photoData'], 'readwrite', (tx) => { tx.objectStore('photos').put(rec); tx.objectStore('photoData').put(data); }, limit); };
    try { await write(); }
    catch (e) {   /* some browser modes cannot keep image files as files inside the database; keep their bytes instead */
      if (D.storeAs !== 'blob' || (e && e.name === 'QuotaExceededError')) throw e;
      D.storeAs = 'buffer'; localStorage.setItem('lab.storeAs', 'buffer'); D.fellBack = String((e && e.name) || e) + ': ' + String((e && e.message) || ''); await write(); }
    D.written += size;
  };
  D.photoFile = async (photoId, which) => { const d = await D.get('photoData', photoId); if (!d || !d[which || 'image']) return null; return LAB.util.asBlob(d[which || 'image'], 'image/jpeg'); };
  /** Change a photograph's record; every change raises its revision so backups know it is newer. */
  D.updatePhoto = (photoId, change) => D.tx(['photos'], 'readwrite', (tx) => {
    const st = tx.objectStore('photos'), g = st.get(photoId);
    g.onsuccess = () => { const r = g.result; if (!r) return; Object.assign(r, change); r.rev = (r.rev || 1) + 1; r.modifiedAt = LAB.util.now(); st.put(r); };
  });
  D.eraseAll = async () => {
    await D.tx(['kv', 'identities', 'photos', 'photoData', 'backups', 'oplog'], 'readwrite', (tx) => { for (const s of ['identities', 'photos', 'photoData', 'backups', 'oplog']) tx.objectStore(s).clear(); for (const k of ['ledgerRev', 'ledgerProtectedRev', 'persistMarker', 'restoreProgress', 'lastExport', 'lastVerified']) tx.objectStore('kv').delete(k); });
    D.written = 0;
  };
  /** Open the database one version higher, the way a later release would, adding to it without touching what is there. */
  D.simulateUpgrade = async () => { const v = await D.version(); D.close(); localStorage.setItem('lab.dbv', String(v + 1)); await D.open(); return { from: v, to: await D.version() }; };
})();
