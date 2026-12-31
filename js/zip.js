/* Grossi Lab: a small reader and writer for ordinary ZIP files (files stored without compression, because photographs are
   already compressed). Archives made here open in Files on iPhone and Finder on Mac. */
(function () {
  'use strict';
  const LAB = window.LAB, U = LAB.util;
  const Z = (LAB.zip = {});
  const MAX = 0xffffffff;
  const dos = (d) => ({ time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() });

  /** Plan an archive as a list of pieces (headers as bytes, files as Blobs). Nothing is copied until the pieces are joined. */
  Z.Plan = class {
    constructor() { this.parts = []; this.entries = []; this.offset = 0; this.when = dos(new Date()); }
    /** source: Blob, Uint8Array, or { lazy: true, size, get() } for a file fetched only when the archive is written; crc: CRC-32 of its bytes. */
    add(name, source, crc) {
      const nm = U.enc(name), size = source.size !== undefined ? source.size : source.byteLength;
      if (size > MAX || this.offset > MAX - size - 100) throw new Error('This archive would exceed the 4 GB limit of an ordinary ZIP; use volumes');
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true); h.setUint16(10, this.when.time, true); h.setUint16(12, this.when.date, true);
      h.setUint32(14, crc, true); h.setUint32(18, size, true); h.setUint32(22, size, true); h.setUint16(26, nm.length, true); h.setUint16(28, 0, true);
      this.entries.push({ name, nm, crc, size, offset: this.offset });
      this.parts.push(new Uint8Array(h.buffer), nm, source); this.offset += 30 + nm.length + size;
    }
    finish(comment) {
      if (this.entries.length > 65000) throw new Error('Too many files for an ordinary ZIP; use volumes');
      const cdStart = this.offset; let cdSize = 0;
      for (const e of this.entries) {
        const c = new DataView(new ArrayBuffer(46));
        c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true); c.setUint16(12, this.when.time, true); c.setUint16(14, this.when.date, true);
        c.setUint32(16, e.crc, true); c.setUint32(20, e.size, true); c.setUint32(24, e.size, true); c.setUint16(28, e.nm.length, true); c.setUint32(42, e.offset, true);
        this.parts.push(new Uint8Array(c.buffer), e.nm); cdSize += 46 + e.nm.length;
      }
      const cm = U.enc(comment || ''), end = new DataView(new ArrayBuffer(22));
      end.setUint32(0, 0x06054b50, true); end.setUint16(8, this.entries.length, true); end.setUint16(10, this.entries.length, true); end.setUint32(12, cdSize, true); end.setUint32(16, cdStart, true); end.setUint16(20, cm.length, true);
      this.parts.push(new Uint8Array(end.buffer), cm);
      this.size = cdStart + cdSize + 22 + cm.length; return this;
    }
  };

  const view = async (file, start, end) => new DataView(await file.slice(start, end).arrayBuffer());
  /** Open an archive without loading it: only the directory at the end is read. Throws a plain-language error if it is not a complete ZIP. */
  Z.open = async (file) => {
    if (file.size < 22) throw new Error('This file is too small to be an archive');
    const tailStart = Math.max(0, file.size - 66000), tail = await view(file, tailStart, file.size); let at = -1;
    for (let i = tail.byteLength - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { at = i; break; }
    if (at < 0) throw new Error('The end of the archive is missing: the file is incomplete or is not a ZIP');
    const count = tail.getUint16(at + 10, true), cdSize = tail.getUint32(at + 12, true), cdStart = tail.getUint32(at + 16, true), cl = tail.getUint16(at + 20, true);
    const comment = U.dec(new Uint8Array(tail.buffer, at + 22, Math.min(cl, tail.byteLength - at - 22)));
    if (cdStart + cdSize > file.size) throw new Error('The archive directory points past the end of the file: the file is incomplete');
    const cd = await view(file, cdStart, cdStart + cdSize), entries = new Map(); let p = 0;
    for (let i = 0; i < count; i++) {
      if (p + 46 > cd.byteLength || cd.getUint32(p, true) !== 0x02014b50) throw new Error('The archive directory is damaged');
      const method = cd.getUint16(p + 10, true), crc = cd.getUint32(p + 16, true), csize = cd.getUint32(p + 20, true), usize = cd.getUint32(p + 24, true), nl = cd.getUint16(p + 28, true), el = cd.getUint16(p + 30, true), ml = cd.getUint16(p + 32, true), offset = cd.getUint32(p + 42, true);
      const name = U.dec(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nl));
      if (!name.endsWith('/') && !name.startsWith('__MACOSX/')) entries.set(name, { name, method, crc, csize, usize, offset, encrypted: !!(cd.getUint16(p + 8, true) & 1) });
      p += 46 + nl + el + ml;
    }
    return { file, entries, comment, count };
  };
  /** Read one file out of an opened archive and confirm its CRC. */
  Z.read = async (zip, name) => {
    const e = zip.entries.get(name); if (!e) throw new Error('Missing from the archive: ' + name);
    const h = await view(zip.file, e.offset, e.offset + 30);
    if (h.byteLength < 30 || h.getUint32(0, true) !== 0x04034b50) throw new Error('Damaged entry: ' + name);
    const start = e.offset + 30 + h.getUint16(26, true) + h.getUint16(28, true);
    if (start + e.csize > zip.file.size) throw new Error('Cut short: ' + name);
    let bytes = new Uint8Array(await zip.file.slice(start, start + e.csize).arrayBuffer());
    if (e.method === 8) {
      if (typeof DecompressionStream === 'undefined') throw new Error('This archive was re-compressed and this browser cannot read it: ' + name);
      bytes = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    } else if (e.method !== 0) throw new Error('Unsupported compression in ' + name);
    if (bytes.length !== e.usize || U.crc32(bytes) !== e.crc) throw new Error('Damaged (checksum does not match): ' + name);
    return bytes;
  };
})();
