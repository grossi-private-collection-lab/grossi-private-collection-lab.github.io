/* Grossi Lab: shared helpers. This is a test tool. It holds no collection data and makes no network requests. */
(function () {
  'use strict';
  const LAB = (window.LAB = window.LAB || {});
  LAB.BUILD = '4A.1.0';

  const CRC = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; }
  const U = (LAB.util = {});
  /** CRC-32 of bytes; pass a previous result to continue. */
  U.crc32 = (bytes, prev) => { let c = (prev === undefined ? 0 : prev) ^ 0xffffffff; for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  U.hex = (buf) => { const b = new Uint8Array(buf); let s = ''; for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, '0'); return s; };
  U.sha256 = async (data) => U.hex(await crypto.subtle.digest('SHA-256', data instanceof Blob ? await data.arrayBuffer() : data));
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
  U.toBlob = (canvas, type, q) => new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('The image could not be encoded'))), type, q));
  U.asBlob = (v, type) => (v instanceof Blob ? v : new Blob([v], { type: type || 'application/octet-stream' }));
  U.stamp = () => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + p(d.getMinutes()); };
})();
