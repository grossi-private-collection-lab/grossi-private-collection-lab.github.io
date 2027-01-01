/* Grossi Lab: shared helpers. This is a test tool. It holds no collection data and makes no network requests. */
(function () {
  'use strict';
  const LAB = (window.LAB = window.LAB || {});
  LAB.BUILD = '4A.2.5';

  const CRC = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; }
  const U = (LAB.util = {});
  /** CRC-32 of bytes; pass a previous result to continue. */
  U.crc32 = (bytes, prev) => { let c = (prev === undefined ? 0 : prev) ^ 0xffffffff; for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  U.hex = (buf) => { const b = new Uint8Array(buf); let s = ''; for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, '0'); return s; };
  U.sha256 = async (data) => U.hex(await crypto.subtle.digest('SHA-256', data instanceof Blob ? await data.arrayBuffer() : data));
  /** SHA-256 of a short text, computed at once (needed inside a database transaction, which cannot wait for the browser's own). */
  const K = (() => { const k = [], prime = (n) => { for (let i = 2; i * i <= n; i++) if (n % i === 0) return false; return true; }; for (let n = 2; k.length < 64; n++) if (prime(n)) { const r = Math.cbrt(n); k.push(((r - Math.floor(r)) * 4294967296) | 0); } return k; })();
  U.sha256text = (text) => {
    const m = new TextEncoder().encode(text), len = m.length, w = new Int32Array(64), b = new Uint8Array(((len + 72) >> 6) << 6), dv = new DataView(b.buffer); b.set(m); b[len] = 0x80; dv.setUint32(b.length - 8, Math.floor(len / 536870912)); dv.setUint32(b.length - 4, (len << 3) >>> 0);
    let h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19].map((x) => x | 0); const rr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let o = 0; o < b.length; o += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getInt32(o + i * 4);
      for (let i = 16; i < 64; i++) { const x = w[i - 15], y = w[i - 2]; w[i] = (w[i - 16] + (rr(x, 7) ^ rr(x, 18) ^ (x >>> 3)) + w[i - 7] + (rr(y, 17) ^ rr(y, 19) ^ (y >>> 10))) | 0; }
      let [a, c, d, e, f, g, i2, j] = h;
      for (let i = 0; i < 64; i++) { const t1 = (j + (rr(f, 6) ^ rr(f, 11) ^ rr(f, 25)) + ((f & g) ^ (~f & i2)) + K[i] + w[i]) | 0, t2 = ((rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) + ((a & c) ^ (a & d) ^ (c & d))) | 0; j = i2; i2 = g; g = f; f = (e + t1) | 0; e = d; d = c; c = a; a = (t1 + t2) | 0; }
      h = [h[0] + a, h[1] + c, h[2] + d, h[3] + e, h[4] + f, h[5] + g, h[6] + i2, h[7] + j].map((x) => x | 0);
    }
    return h.map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
  };
  /** The same facts always give the same text: keys sorted, absent values left out. */
  U.canonical = (v) => (Array.isArray(v) ? '[' + v.map((x) => U.canonical(x === undefined ? null : x)).join(',') + ']' : v && typeof v === 'object' ? '{' + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + U.canonical(v[k])).join(',') + '}' : JSON.stringify(v === undefined ? null : v));
  U.enc = (s) => new TextEncoder().encode(s);
  U.dec = (b) => new TextDecoder().decode(b);
  U.uuid = () => (crypto.randomUUID ? crypto.randomUUID() : ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));
  U.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  U.now = () => new Date().toISOString();
  U.bytes = (n) => (n == null ? '—' : n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : n < 1073741824 ? (n / 1048576).toFixed(1) + ' MB' : (n / 1073741824).toFixed(2) + ' GB');
  U.ms = (n) => (n < 1000 ? Math.round(n) + ' ms' : n < 60000 ? (n / 1000).toFixed(1) + ' s' : Math.floor(n / 60000) + ' min ' + Math.round((n % 60000) / 1000) + ' s');
  U.esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  /** Small repeatable random number generator (so a synthetic library has the same shape every time). */
  U.rng = (seed) => () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  U.randomBytes = (n) => { const out = new Uint8Array(n); for (let i = 0; i < n; i += 65536) crypto.getRandomValues(out.subarray(i, Math.min(n, i + 65536))); return out; };
  /** A time limit that counts only time the lab was really running on screen. A phone stops everything while it is locked or while
      another app is in front; that waiting must never be mistaken for a browser that does not answer. Returns a function that cancels it. */
  U.patience = (ms, done) => {
    const step = Math.min(ms, 500); let left = ms, last = performance.now(), t = 0;
    const tick = () => { const now = performance.now(), gone = now - last; last = now; if (!document.hidden) left -= Math.min(gone, step * 1.5); if (left <= 0) done(); else t = setTimeout(tick, Math.min(step, Math.max(left, 1))); };
    t = setTimeout(tick, step); return () => clearTimeout(t);
  };
  U.onScreen = () => (document.hidden ? new Promise((res) => { const f = () => { if (!document.hidden) { document.removeEventListener('visibilitychange', f); res(); } }; document.addEventListener('visibilitychange', f); }) : Promise.resolve());
  /** Wait for a promise, but not for ever. Some browsers have been seen to leave a request unanswered. */
  U.within = (promise, ms, what) => new Promise((res, rej) => { const stop = U.patience(ms, () => { const e = new Error('The browser did not answer within ' + ms / 1000 + ' seconds: ' + what); e.name = 'TimeoutError'; rej(e); }); promise.then((v) => { stop(); res(v); }, (e) => { stop(); rej(e); }); });
  /** The one colour profile every stored picture carries: plain sRGB, with no device, maker or program named in it. A canvas always holds sRGB,
      so a picture from a wide-colour camera has already been converted when it gets here. */
  U.SRGB = Uint8Array.from(atob('AAACTAAAAAAEQAAAbW50clJHQiBYWVogB+oAAQABAAAAAAAAYWNzcEFQUEwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPbWAAEAAAAA0y0AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAALZGVzYwAAAQgAAAA2Y3BydAAAAUAAAABMd3RwdAAAAYwAAAAUY2hhZAAAAaAAAAAsclhZWgAAAcwAAAAUYlhZWgAAAeAAAAAUZ1hZWgAAAfQAAAAUclRSQwAAAggAAAAgZ1RSQwAAAggAAAAgYlRSQwAAAggAAAAgY2hybQAAAigAAAAkbWx1YwAAAAAAAAABAAAADGVuVVMAAAAaAAAAHABzAFIARwBCACAAYgB1AGkAbAB0AC0AaQBuAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAADAAAAAcAE4AbwAgAGMAbwBwAHkAcgBpAGcAaAB0ACwAIAB1AHMAZQAgAGYAcgBlAGUAbAB5WFlaIAAAAAAAAPbWAAEAAAAA0y1zZjMyAAAAAAABDEIAAAXe///zJQAAB5MAAP2Q///7of///aIAAAPcAADAblhZWiAAAAAAAABvoAAAOPUAAAOQWFlaIAAAAAAAACSfAAAPhAAAtsNYWVogAAAAAAAAYpcAALeHAAAY2XBhcmEAAAAAAAMAAAACZmYAAPKnAAANWQAAE9AAAApbY2hybQAAAAAAAwAAAACj1wAAVHsAAEzNAACZmgAAJmYAAA9c'), (c) => c.charCodeAt(0));
  const text = (b, o, n) => String.fromCharCode.apply(null, b.subarray(o, Math.min(b.length, o + n)));
  const parts = (b) => { const out = []; let p = 2; while (p + 4 <= b.length && b[p] === 0xff) { const m = b[p + 1]; if (m === 0xff) { p++; continue; } if (m === 0xda) break; const end = p + 2 + ((b[p + 2] << 8) | b[p + 3]); out.push({ m, p, end, id: text(b, p + 4, 12) }); p = end; } out.rest = p; return out; };
  /** Take every note out of a JPEG the browser made and leave only the picture, with the standard colour profile. Safari's own encoder writes a small
      camera-data block into each picture (colour space and size, not location), and browsers add colour profiles that can name their maker. */
  U.cleanJpeg = async (blob) => {
    const b = new Uint8Array(await blob.arrayBuffer()), removed = []; if (b[0] !== 0xff || b[1] !== 0xd8) return { blob, removed };
    const seg = parts(b), keep = [b.subarray(0, 2)], n = U.SRGB.length + 16, icc = new Uint8Array(n + 2); icc.set([0xff, 0xe2, n >> 8, n & 255]); icc.set([...'ICC_PROFILE\0'].map((c) => c.charCodeAt(0)), 4); icc.set([1, 1], 16); icc.set(U.SRGB, 18);
    const jfif = (s) => s.m === 0xe0 && s.id.startsWith('JFIF'); for (const s of seg) if (jfif(s)) keep.push(b.subarray(s.p, s.end)); keep.push(icc);
    for (const s of seg) { if (jfif(s)) continue; if (s.m === 0xfe || (s.m >= 0xe0 && s.m <= 0xef && s.m !== 0xee)) { const isIcc = s.m === 0xe2 && s.id.startsWith('ICC_PROFILE'); removed.push((s.m === 0xfe ? 'comment' : s.id.startsWith('Exif') ? 'Exif' : isIcc ? 'colour profile' : 'APP' + (s.m - 0xe0)) + ' ' + (s.end - s.p - 2) + ' bytes'); } else keep.push(b.subarray(s.p, s.end)); }
    keep.push(b.subarray(seg.rest)); return { blob: new Blob([await new Blob(keep).arrayBuffer()], { type: 'image/jpeg' }), removed };
  };
  /** Read a finished picture again from the beginning, trusting nothing that was done before, and name everything in it that is not the picture itself. */
  U.auditJpeg = async (blob) => {
    const b = new Uint8Array(await blob.arrayBuffer()), extra = []; let profile = 'none'; if (b[0] !== 0xff || b[1] !== 0xd8) return { clean: false, extra: ['not a JPEG'], profile };
    const seg = parts(b); for (const s of seg) { const m = s.m; if (m === 0xe2 && s.id.startsWith('ICC_PROFILE')) { const d = b.subarray(s.p + 18, s.end); profile = d.length === U.SRGB.length && d.every((v, i) => v === U.SRGB[i]) ? 'standard sRGB' : 'other'; if (profile === 'other') extra.push('a colour profile that is not the standard one'); }
      else if (!((m === 0xe0 && s.id.startsWith('JFIF')) || m === 0xee || m === 0xdb || m === 0xdd || (m >= 0xc0 && m <= 0xcf))) extra.push((m === 0xfe ? 'comment' : 'block ' + m.toString(16)) + ' ' + s.id.replace(/[^ -~]/g, '')); }
    if (b[seg.rest + 1] !== 0xda) extra.push('unreadable structure'); if (b[b.length - 2] !== 0xff || b[b.length - 1] !== 0xd9) extra.push('something after the end of the picture'); return { clean: !extra.length && profile === 'standard sRGB', extra, profile };
  };
  U.ENCODE_LIMIT = 4000; U.encodeFallbacks = 0; U.encodeDirect = false;
  /** Encode a canvas. If the browser's background encoder never answers, encode directly instead, and keep doing so until the lab is next opened. */
  U.toBlob = async (canvas, type, q) => { const made = await U.encodeRaw(canvas, type, q); return type === 'image/jpeg' ? (await U.cleanJpeg(made)).blob : made; };
  U.encodeRaw = async (canvas, type, q) => {
    try { if (U.encodeDirect) throw Object.assign(new Error('direct'), { name: 'TimeoutError' }); return await U.within(new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('The image could not be encoded'))), type, q)), U.ENCODE_LIMIT, 'encoding a picture'); }
    catch (e) { if (e.name !== 'TimeoutError') throw e; U.encodeDirect = true; U.encodeFallbacks++; const s = atob(canvas.toDataURL(type, q).split(',')[1]), b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); if (!b.length) throw new Error('The image could not be encoded'); return new Blob([b], { type }); }
  };
  /** A small copy for lists; null if it cannot be made (the photograph itself is unaffected). */
  U.thumb = async (blob) => { try { const b = await U.within(createImageBitmap(blob), 8000, 'opening a picture'), s = Math.min(1, 320 / Math.max(b.width, b.height)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(b.width * s)); c.height = Math.max(1, Math.round(b.height * s)); c.getContext('2d').drawImage(b, 0, 0, c.width, c.height); if (b.close) b.close(); return await U.toBlob(c, 'image/jpeg', 0.7); } catch (e) { return null; } };
  U.asBlob = (v, type) => (v instanceof Blob ? v : new Blob([v], { type: type || 'application/octet-stream' }));
  U.stamp = () => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + p(d.getMinutes()); };
})();
