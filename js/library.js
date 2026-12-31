/* Grossi Lab: what can be done to a photograph once it is on the device, and what happens to photographs when the workbook is replaced. */
(function () {
  'use strict';
  const LAB = window.LAB, U = LAB.util, D = LAB.db, V = LAB.versions, N = LAB.identity, A = LAB.archive, L = (LAB.library = {}), W = (LAB.workbook = {});
  const live = async () => (await D.all('photos')).filter((r) => !r.deleted), of = (all, key) => all.filter((r) => r.productKey === key && r.state === 'attached').sort((a, b) => a.order - b.order);
  L.nextOrder = (all, key) => 1 + Math.max(0, ...all.filter((r) => r.productKey === key && r.state !== 'unmatched').map((r) => r.order || 0));

  L.ensureIdentities = async (products) => { const have = new Set((await D.all('identities')).map((i) => i.key)), add = products.filter((p) => !have.has(p.key)); if (add.length) await D.tx(['identities'], 'readwrite', (tx) => { for (const p of add) tx.objectStore('identities').put(V.first({ key: p.key, collection: p.collection, id: p.id, state: 'active', snapshot: p.identity, decision: null, rev: 1, firstSeen: U.now() })); }); };

  /** If a product has photographs but none is primary, the first in order becomes primary. Never touches a product that has one. */
  const promote = (list, all, key, without) => { const rest = of(all, key).filter((r) => r.photoId !== without); if (rest.length && !rest.some((r) => r.primary)) list.push([rest[0].photoId, { primary: true }]); };
  L.setPrimary = async (photoId) => { const all = await live(), r = all.find((x) => x.photoId === photoId); await D.updatePhotos(of(all, r.productKey).filter((x) => x.primary !== (x.photoId === photoId) || x.arrived).map((x) => [x.photoId, (y) => { y.primary = y.photoId === photoId; delete y.arrived; }])); };
  L.setDisplay = (photoId, mode, position) => D.updatePhoto(photoId, { display: { mode: mode === 'fill' ? 'fill' : 'fit', position: position.map((x) => Math.round(Math.min(1, Math.max(0, x)) * 1000) / 1000) } });
  /** Move a photograph to another product. It keeps its permanent ID and its origin. */
  L.reassign = async (photoId, key) => {
    const all = await live(), r = all.find((x) => x.photoId === photoId), was = r.productKey, first = !of(all, key).some((x) => x.primary), row = (await W.current()).rows[key], list = [];
    list.push([photoId, (y) => { y.productKey = key; y.collection = key.split(':')[0]; y.order = L.nextOrder(all, key); y.primary = first; y.state = 'attached'; delete y.hold; delete y.proposed; if (row) y.identityAtCapture = row; y.identityDecision = { status: 'confirmed', by: 'owner' }; }]);
    if (r.primary && was) promote(list, all, was, photoId); await D.updatePhotos(list);
  };
  L.remove = async (photoId) => { const all = await live(), r = all.find((x) => x.photoId === photoId), list = [[photoId, { state: 'removed', removedAt: U.now(), primary: false }]]; if (r.primary) promote(list, all, r.productKey, photoId); await D.updatePhotos(list); };
  /** The person confirms a photograph that was being held back. */
  L.confirm = async (photoId) => { const all = await live(), r = all.find((x) => x.photoId === photoId), key = r.productKey, row = (await W.current()).rows[key], none = !of(all, key).some((x) => x.primary);
    await D.updatePhoto(photoId, (y) => { if (y.order == null) y.order = L.nextOrder(all, key); y.primary = none; y.state = 'attached'; delete y.hold; delete y.proposed; if (row) y.identityAtCapture = row; y.identityDecision = { status: 'confirmed', by: 'owner' }; }); };

  /* ---------- the workbook the lab pretends to hold ---------- */
  W.edition = (which) => {
    const rows = {}, history = {}; for (const p of LAB.synth.products()) rows[p.key] = p.identity;
    for (const k of ['wine:W002', 'wine:W004', 'liquor:L003', 'cigars:3', 'cigars:7']) history[k] = rows[k];
    if (which !== 'B') return { name: 'Synthetic workbook A', rows, history };
    const change = (k, c) => { rows[k] = Object.assign({}, rows[k], c); }, back = {};
    change('wine:W001', { Producer: 'Castelo Finto' });                                       /* a spelling correction */
    change('cigars:4', { Size: '5 × 50 RG', 'Length in': '7"' });                              /* the same size written differently */
    change('liquor:L001', { 'Batch Number': 'Batch 1-23' });                                   /* a blank filled in */
    change('wine:W003', { Vintage: 2022 });                                                    /* another vintage under the same ID */
    change('liquor:L004', { 'Collector Set': null, 'Bottles per Set': null });                 /* a recorded detail now blank */
    delete rows['cigars:2'];                                                                   /* gone, with no history */
    history['cigars:1'] = rows['cigars:1']; delete rows['cigars:1'];                            /* finished: moved to history */
    for (const k of Object.keys(rows).reverse()) back[k] = rows[k];                            /* and every row in a different order */
    return { name: 'Synthetic workbook B', rows: back, history };
  };
  W.current = async () => { let w = await D.kv.get('workbook'); if (!w) { w = W.edition('A'); await D.kv.set('workbook', w); } return w; };

  /** What replacing the workbook would do to every photograph. Reads only. */
  W.preview = async (next) => {
    const out = { stays: [], recordCompleted: [], withheld: [], toHistory: [], unmatched: [], returns: [], stillHeld: [] };
    for (const r of await live()) {
      if (!r.productKey || !['attached', 'withheld', 'history', 'unmatched', 'archived', 'removed'].includes(r.state)) continue;
      const row = next.rows[r.productKey], hist = next.history[r.productKey], item = { photoId: r.photoId, key: r.productKey, why: [] };
      if (r.state === 'archived' || r.state === 'removed') { out.stays.push(item); continue; }
      if (r.hold && r.hold.reason === 'uncertain') { out.stillHeld.push(item); continue; }
      if (!row && !hist) { (r.state === 'unmatched' ? out.stillHeld : out.unmatched).push(item); continue; }
      const cmp = N.compare(r.collection, r.identityAtCapture, row || hist, 'the photograph’s record'); item.why = cmp.why;
      if (cmp.outcome === 'withheld') { (r.state === 'withheld' ? out.stillHeld : out.withheld).push(item); continue; }
      item.snapshot = cmp.why.length ? row || hist : null;
      if (!row) (r.state === 'history' ? out.stays : out.toHistory).push(item);
      else if (r.state !== 'attached') out.returns.push(item); else (item.snapshot ? out.recordCompleted : out.stays).push(item);
    }
    return out;
  };
  /** Accept the new workbook. Photographs are only ever shown, held back or set aside: none is deleted or moved to another product. */
  W.replace = async (next) => {
    const p = await W.preview(next), list = [], put = (items, f) => { for (const i of items) list.push([i.photoId, (r) => f(r, i)]); };
    put(p.recordCompleted, (r, i) => { r.identityAtCapture = i.snapshot; }); put(p.withheld, (r, i) => { r.state = 'withheld'; r.hold = { reason: 'identity', why: i.why }; });
    put(p.toHistory, (r) => { r.state = 'history'; }); put(p.unmatched, (r) => { r.state = 'unmatched'; }); put(p.returns, (r, i) => { r.state = 'attached'; delete r.hold; if (i.snapshot) r.identityAtCapture = i.snapshot; });
    await D.updatePhotos(list); await D.kv.set('workbook', next); await D.log({ op: 'workbook', name: next.name });
    return Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v.length]));
  };
})();
