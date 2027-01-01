/* Grossi Lab: what happens to a photograph chosen from the camera, the photo library or Files.
   The picture is reduced to at most 2,048 pixels on its longest side and saved as a fresh JPEG, which carries no camera
   data and no location. Nothing about the chosen file is recorded except its type, size and dimensions. */
(function () {
  'use strict';
  const LAB = window.LAB, U = LAB.util;
  const I = (LAB.imaging = { MAX: 2048, QUALITY: 0.88, AREA: 16000000 });

  /** Look inside the first part of a file for its real type and for camera data. */
  I.inspect = async (file) => {
    const b = new Uint8Array(await file.slice(0, Math.min(file.size, 262144)).arrayBuffer()), out = { declaredType: file.type || '(none)', extension: (file.name.match(/\.([A-Za-z0-9]{1,5})$/) || [, ''])[1].toLowerCase(), bytes: file.size, kind: 'unknown', hasExif: false, hasGps: false, hasXmp: false };
    const ascii = (o, n) => String.fromCharCode.apply(null, b.subarray(o, o + n));
    if (b[0] === 0xff && b[1] === 0xd8) {
      out.kind = 'jpeg'; let p = 2;
      while (p + 4 < b.length && b[p] === 0xff) { const m = b[p + 1], len = (b[p + 2] << 8) | b[p + 3]; if (m === 0xda) break;
        if (m === 0xe1) { const id = ascii(p + 4, 6); if (id.startsWith('Exif')) { out.hasExif = true; out.hasGps = I._gps(b, p + 10); } else if (ascii(p + 4, 28).includes('ns.adobe.com')) out.hasXmp = true; }
        p += 2 + len; }
    } else if (b[0] === 0x89 && ascii(1, 3) === 'PNG') out.kind = 'png';
    else if (ascii(4, 4) === 'ftyp') { const brand = ascii(8, 4); out.kind = /hei[cxms]|mif1|msf1|hevc/.test(brand) ? 'heic' : /avif/.test(brand) ? 'avif' : 'iso-media (' + brand + ')'; }
    else if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') out.kind = 'webp';
    return out;
  };
  I._gps = (b, tiff) => { try { const le = b[tiff] === 0x49, u16 = (o) => (le ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1]), u32 = (o) => (le ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0 : ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0);
      const ifd = tiff + u32(tiff + 4), n = u16(ifd); for (let i = 0; i < n; i++) if (u16(ifd + 2 + i * 12) === 0x8825) return true; } catch (e) {} return false; };

  const decode = async (file) => {
    if (window.createImageBitmap) { try { return { src: await U.within(createImageBitmap(file), 15000, 'opening a picture'), how: 'createImageBitmap' }; } catch (e) {} }
    const url = URL.createObjectURL(file);
    try { const img = new Image(); img.decoding = 'async'; img.src = url; await U.within(img.decode ? img.decode() : new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('The picture could not be opened')); }), 30000, 'opening a picture'); return { src: img, how: 'image element', url }; }
    catch (e) { URL.revokeObjectURL(url); throw new Error('This picture could not be opened by the browser'); }
  };
  /** Reduce in halving steps (kept under the iPhone's canvas size limit), then to the final size. */
  const reduce = (src, sw, sh, max) => {
    let w = sw, h = sh, cur = src; const s = Math.min(1, max / Math.max(w, h)), tw = Math.max(1, Math.round(w * s)), th = Math.max(1, Math.round(h * s)); let steps = 0;
    const step = (nw, nh) => { const c = document.createElement('canvas'); c.width = nw; c.height = nh; const g = c.getContext('2d'); if (!g) throw new Error('The picture is too large for this device to reduce'); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.drawImage(cur, 0, 0, nw, nh); cur = c; w = nw; h = nh; steps++; };
    while (w / 2 >= tw * 1.5 || w * h > I.AREA) { let nw = Math.round(w / 2), nh = Math.round(h / 2); if (nw * nh > I.AREA) { const k = Math.sqrt(I.AREA / (nw * nh)); nw = Math.floor(nw * k); nh = Math.floor(nh * k); } if (nw < tw) { nw = tw; nh = th; } step(nw, nh); if (nw === tw) return { canvas: cur, steps }; }
    step(tw, th); return { canvas: cur, steps };
  };
  /** Process one chosen picture. Returns facts for the report and the resulting image. */
  I.process = async (file, source) => {
    const t0 = performance.now(), info = await I.inspect(file), rep = { source, input: info, decoded: false };
    let d; try { d = await decode(file); } catch (e) { rep.error = e.message; rep.ms = performance.now() - t0; return { report: rep }; }
    const sw = d.src.width || d.src.naturalWidth, sh = d.src.height || d.src.naturalHeight;
    rep.decoded = true; rep.decodeMethod = d.how; rep.inputWidth = sw; rep.inputHeight = sh; rep.inputMegapixels = +((sw * sh) / 1e6).toFixed(1);
    let out; try { out = reduce(d.src, sw, sh, I.MAX); } catch (e) { rep.error = e.message; rep.ms = performance.now() - t0; return { report: rep }; } finally { if (d.url) URL.revokeObjectURL(d.url); }
    const made = await U.encodeRaw(out.canvas, 'image/jpeg', I.QUALITY), first = await I.inspect(new File([made], 'made.jpg')), cleaned = await U.cleanJpeg(made), image = cleaned.blob; if (d.src.close) d.src.close();
    const check = await I.inspect(new File([image], 'out.jpg')), audit = await U.auditJpeg(image);
    Object.assign(rep, { outputWidth: out.canvas.width, outputHeight: out.canvas.height, outputBytes: image.size, reduceSteps: out.steps, outputKind: check.kind,
      outputHasExif: check.hasExif, outputHasGps: check.hasGps, outputHasXmp: check.hasXmp, browserAdded: cleaned.removed.length ? cleaned.removed.join(', ') + (first.hasGps ? ' WITH LOCATION' : ' (no location)') + ', removed or replaced' : 'nothing', colourProfile: audit.profile, nothingButThePicture: audit.clean, stillInside: audit.extra.length ? audit.extra : 'nothing', locationRemoved: audit.clean && !check.hasGps && !check.hasExif && !check.hasXmp, ms: Math.round(performance.now() - t0) });
    return { report: rep, image, canvas: out.canvas };
  };
})();
