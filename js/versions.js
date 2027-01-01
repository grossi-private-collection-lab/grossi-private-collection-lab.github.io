/* Grossi Lab: what counts as "the same photograph record", and which of two versions came from which.
   A revision number cannot answer that: two devices can each make one change and both arrive at revision 5. So every record carries
     stateHash   a fingerprint of everything that matters about it (image, product, order, primary, state, editing, display, identity)
     versionId   a fingerprint of this version and the version it was made from
     ancestors   the versionIds it came from
   The revision number is kept only as a counter for people to read. No decision is taken from it. */
(function () {
  'use strict';
  const LAB = window.LAB, U = LAB.util, V = (LAB.versions = {});
  V.KEEP = 200;                                                       /* ancestors remembered; an older common version is treated as a conflict, which is the safe side */
  V.DISPLAY = () => ({ mode: 'fit', position: [0.5, 0.5] });
  V.MAX_ZOOM = 6;
  /** One written form for a display preference. Zoom and turn are left out when they say nothing new, so records made before they existed keep their fingerprint. */
  V.display = (d) => {
    const c = (v, a, b) => Math.round(Math.min(b, Math.max(a, v)) * 1000) / 1000, z = c(d.zoom == null ? (d.mode === 'fill' ? 1 : 0) : d.zoom, 0, V.MAX_ZOOM), out = { mode: z >= 1 ? 'fill' : 'fit', position: (d.position || [0.5, 0.5]).map((x) => c(x, 0, 1)) };
    if (z !== 0 && z !== 1) out.zoom = z; if (d.turn) out.turn = d.turn % 4; return out;
  };
  /** Everything that matters about a photograph. Works on a device record and on an archive index entry alike. */
  V.photoState = (r) => (r.deleted ? { deleted: true } : { contentHash: r.contentHash, preEditHash: ((r.original || r.preEdit || {}).contentHash) || null, collection: r.collection || null, productKey: r.productKey || null, order: r.order == null ? null : r.order, primary: !!r.primary, state: r.state,
    edit: r.edit || null, display: r.display || V.DISPLAY(), identityAtCapture: r.identityAtCapture || null, identityDecision: r.identityDecision || null, hold: (r.hold && r.hold.reason) || null, proposed: r.proposed || null, shows: r.shows || null, note: r.note || null });
  V.identityState = (r) => ({ key: r.key, state: r.state, snapshot: r.snapshot || null, decision: r.decision || null });
  const stateOf = (r) => (r.key !== undefined && r.photoId === undefined ? V.identityState(r) : V.photoState(r));
  V.hash = (r) => U.sha256text(U.canonical(stateOf(r))).slice(0, 40);
  const id = (parents, stateHash) => U.sha256text(parents.slice().sort().join('+') + '|' + stateHash).slice(0, 24);
  V.first = (r) => { r.stateHash = V.hash(r); r.ancestors = []; r.versionId = id([], r.stateHash); return r; };
  /** Call after changing r. Records the version it came from. A change that changes nothing makes no new version. */
  V.next = (r) => { const h = V.hash(r); if (h === r.stateHash) return r; r.ancestors = [r.versionId].concat(r.ancestors || []).slice(0, V.KEEP); r.stateHash = h; r.versionId = id([r.ancestors[0]], h); r.rev = (r.rev || 1) + 1; return r; };
  /** r (already holding the chosen facts) settles two versions, so it descends from both. */
  V.merge = (r, a, b) => { r.stateHash = V.hash(r); r.ancestors = [...new Set([a.versionId, b.versionId].concat(a.ancestors || [], b.ancestors || []))].slice(0, V.KEEP); r.versionId = id([a.versionId, b.versionId], r.stateHash); r.rev = Math.max(a.rev || 1, b.rev || 1) + 1; return r; };
  /** How two versions of one record relate: same | a-newer | b-newer | diverged. */
  V.relate = (a, b) => {
    if (a.versionId === b.versionId && a.stateHash === b.stateHash) return 'same';
    if (a.versionId !== b.versionId) { if ((a.ancestors || []).includes(b.versionId)) return 'a-newer'; if ((b.ancestors || []).includes(a.versionId)) return 'b-newer'; if (a.stateHash === b.stateHash) return 'same'; }
    return 'diverged';
  };
  const NAMES = { contentHash: 'image', preEditHash: 'pre-edit image', collection: 'collection', productKey: 'product', order: 'order', primary: 'primary photograph', state: 'status (shown, archived, removed …)', edit: 'crop, rotation and straightening', display: 'Fit or Fill, zoom, turn and position', identityAtCapture: 'product identity', identityDecision: 'identity confirmation', hold: 'reason for holding', proposed: 'proposed place', shows: 'kind of photograph', note: 'note', deleted: 'permanent deletion', snapshot: 'product identity', decision: 'identity confirmation' };
  V.differences = (a, b) => { const x = stateOf(a), y = stateOf(b); return [...new Set(Object.keys(x).concat(Object.keys(y)))].filter((k) => U.canonical(x[k]) !== U.canonical(y[k])).filter((k) => !(x.deleted || y.deleted) || k === 'deleted').map((k) => NAMES[k] || k); };
})();
