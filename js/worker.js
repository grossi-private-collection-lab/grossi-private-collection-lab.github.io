/* Grossi Lab: writes an archive into the app's private file storage piece by piece, off the main screen thread.
   The page sends { open }, then { write: [pieces] } as many times as needed, then { close }. Each is answered. */
let handle = null, writer = null, at = 0;
self.onmessage = async (e) => {
  try {
    const m = e.data;
    if (m.open) { const root = await navigator.storage.getDirectory(), fh = await root.getFileHandle(m.open, { create: true }); at = 0;
      if (fh.createSyncAccessHandle) { handle = await fh.createSyncAccessHandle(); handle.truncate(0); }
      else if (fh.createWritable) writer = await fh.createWritable();
      else throw new Error('This browser cannot write to private file storage');
      self.postMessage({ opened: true }); }
    else if (m.write) { for (const p of m.write) { if (handle) { const b = p instanceof Blob ? new Uint8Array(await p.arrayBuffer()) : p; handle.write(b, { at }); at += b.byteLength; } else { await writer.write(p); at += p.size !== undefined ? p.size : p.byteLength; } }
      self.postMessage({ at }); }
    else if (m.close) { if (handle) { handle.flush(); handle.close(); handle = null; } else if (writer) { await writer.close(); writer = null; } self.postMessage({ done: true, size: at }); }
  } catch (err) { try { if (handle) handle.close(); } catch (x) {} self.postMessage({ error: String((err && err.message) || err) }); }
};
