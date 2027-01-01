"""Automated check in an ordinary (not private) WebKit window, on a computer. Not an iPhone or Mac result.

Why it exists: the WebKit run in test_lab.py uses a private window, which refuses to keep picture files, so the lab stores plain bytes
there. An iPhone keeps files. This run uses files, reloads the page, reopens the window, and recomputes every checksum each time.

    xvfb-run -a python3 tests/test_webkit_window.py        # needs PyGObject and WebKit2GTK 4.1
"""
import functools, http.server, json, pathlib, sys, tempfile, threading, time
import gi
gi.require_version('Gtk', '3.0'); gi.require_version('WebKit2', '4.1')
from gi.repository import Gtk, WebKit2

ROOT = pathlib.Path(__file__).resolve().parent.parent
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(ROOT)))
threading.Thread(target=server.serve_forever, daemon=True).start(); URL = 'http://127.0.0.1:%d/' % server.server_port
base = tempfile.mkdtemp(); context = WebKit2.WebContext.new_with_website_data_manager(WebKit2.WebsiteDataManager(base_data_directory=base + '/data', base_cache_directory=base + '/cache'))
now = {}; rows = []

def spin(done, limit):
    end = time.time() + limit
    while not done() and time.time() < end: Gtk.main_iteration_do(False) if Gtk.events_pending() else time.sleep(0.005)
def pause(s): end = time.time() + s; spin(lambda: time.time() > end, s + 1)
def window(): now['w'] = Gtk.Window(); now['v'] = WebKit2.WebView.new_with_context(context); now['w'].set_default_size(420, 900); now['w'].add(now['v']); now['w'].show_all()
def load():
    seen = []; h = now['v'].connect('load-changed', lambda v, e: seen.append(1) if e == WebKit2.LoadEvent.FINISHED else None); now['v'].load_uri(URL); spin(lambda: seen, 30); now['v'].disconnect(h); pause(3)
def reopen(): now['w'].destroy(); pause(1); window(); load()
def js(body, limit=400):
    out = []
    def back(v, r):
        try: out.append(json.loads(v.call_async_javascript_function_finish(r).to_string()))
        except Exception as e: out.append({'error': str(e)})
    now['v'].call_async_javascript_function('return JSON.stringify(await (async () => {' + body + '})())', -1, None, None, None, None, back); spin(lambda: out, limit); return out[0] if out else {'error': 'no answer'}
def check(title, ok, detail=''): rows.append(bool(ok)); print(('  PASS  ' if ok else '  FAIL  ') + title + ('' if ok else ' — ' + str(detail)[:400]))
def intact(title): r = js('return await LAB.archive.integrity(true)'); check(title + ' (%s photographs)' % r.get('checked'), r.get('ok') and r.get('checked', 0) > 0, r)

window(); load()
check('Picture files are kept as files, as on an iPhone', js('return await LAB.db.checkMode()') == 'blob')
check('Quick automatic checks all pass', js('return await LAB.steps.quick()') is True, js("return LAB.state.results.filter(r => r.outcome === 'fail').map(r => r.title)"))
load(); intact('Every checksum confirmed after a reload'); reopen(); intact('Every checksum confirmed after reopening the window')
for step in ('import-checks', 'conflict-checks'): js('await LAB.db.eraseAll(); return 1'); check(step + ' all pass', js("return await LAB.steps['%s']()" % step) is True)
js('await LAB.db.eraseAll(); return 1'); js('return await LAB.steps.generate(100, true)'); reopen(); intact('100 MB library confirmed after reopening the window')
r = js("const r = await LAB.archive.prepare({ strategy: 'blob' }); return { ok: r.selfCheck }"); check('An archive made after reopening passes its self-check', r.get('ok'), r)
js('await LAB.db.eraseAll(); return 1'); js('return await LAB.steps.generate(20, true)')
r = js('''const D = LAB.db, lim = D.TIMEOUT; D.TIMEOUT = 1500; try { const p = D.tx(['kv'], 'readwrite', (tx) => { tx.objectStore('kv').put(1, 'pause-test'); }); const end = Date.now() + 4000; while (Date.now() < end); await p; return { ok: (await D.kv.get('pause-test')) === 1, mode: D.storeAs }; } catch (e) { return { ok: false, e: String(e) }; } finally { D.TIMEOUT = lim; }''')
check('A long pause is not mistaken for a browser that does not answer', r.get('ok') and r.get('mode') == 'blob', r)
r = js('''const D = LAB.db, real = IDBDatabase.prototype.transaction; let left = 6, n0 = D.retries; IDBDatabase.prototype.transaction = function (s, m) { const tx = real.apply(this, arguments); if (m === 'readwrite' && [].concat(s).includes('photoData') && left-- > 0 && left % 2) setTimeout(() => { try { tx.abort(); } catch (e) {} }, 0); return tx; };
  try { await LAB.archive.prepare({}); const f = []; for (const x of LAB.archive.prepared.files) f.push(new File([await x.arrayBuffer()], x.name)); const code = (await LAB.archive.fingerprint()).code; await D.eraseAll(); const rep = await LAB.archive.restore(f, {}); return { same: (await LAB.archive.fingerprint()).code === code, intact: (await LAB.archive.integrity(true)).ok, retried: D.retries - n0, mode: D.storeAs, failures: rep.failures.length }; } catch (e) { return { e: String(e) }; } finally { IDBDatabase.prototype.transaction = real; }''')
check('Writes cancelled by the phone are done again and the restore completes', r.get('same') and r.get('intact') and r.get('retried', 0) > 0 and r.get('mode') == 'blob', r)
r = js("""const real = IDBDatabase.prototype.transaction; let left = 4; IDBDatabase.prototype.transaction = function (s, m) { const tx = real.apply(this, arguments); if (m === 'readwrite' && [].concat(s).includes('photoData') && left-- > 0 && left % 2) setTimeout(() => { try { tx.abort(); } catch (e) {} }, 0); return tx; };
  await LAB.db.eraseAll(); try { await LAB.steps.generate(20, true); } finally { IDBDatabase.prototype.transaction = real; } const t = LAB.state.results.filter((x) => x.test === 'T62').slice(-1)[0]; return { t, intact: (await LAB.archive.integrity(true)).ok };"""); check('Repeated saves are written into the results', r.get('intact') and r.get('t') and r['t']['outcome'] == 'pass' and r['t']['details']['repeated'] > 0, r)
js("await LAB.db.kv.set('op', { name: 'restore', startedAt: LAB.util.now() }); return 1"); load()
r = js("const b = document.getElementById('notice'); return { shown: !b.hidden, text: b.textContent }"); check('After closing part-way, the message is at the top of the screen', r.get('shown') and 'Restore the same backup again' in r.get('text', ''), r)
r = js("const n = await LAB.db.count('photos'), e = new File([], 'x vol 2 of 3.zip'); const a = await LAB.steps.verify([e]), b = await LAB.steps.restore([e], { auto: true }), l = LAB.state.results.slice(-2); return { ok: a === null && b === null && n === (await LAB.db.count('photos')) && l.every((x) => /not ready/.test(x.title)) }"); check('An empty file (still in iCloud) is explained and nothing is changed', r.get('ok'), r)
r = js("LAB.pretendPhone = true; const keep = LAB.archive.prepared, sh = navigator.share; let called = 0; try { LAB.archive.prepared = { files: [{ size: 1e9, name: 'big.zip' }] }; await LAB.steps.share(); return { ok: /Too large/.test(LAB.state.results.slice(-1)[0].title) }; } finally { LAB.archive.prepared = keep; LAB.pretendPhone = false; }"); check('A file too large for an iPhone to save is stopped with advice, instead of the page closing', r.get('ok'), r)
r = js('''const real = HTMLCanvasElement.prototype.toBlob; /* make this browser behave like Safari on an iPhone: its encoder adds a camera-data block; here one with a location too */
  const tiff = [0x49,0x49,0x2a,0, 8,0,0,0, 1,0, 0x25,0x88, 4,0, 1,0,0,0, 26,0,0,0, 0,0,0,0, 1,0, 1,0, 2,0, 2,0,0,0, 0x4e,0,0,0, 0,0,0,0], pay = [0x45,0x78,0x69,0x66,0,0].concat(tiff), n = pay.length + 2, seg = new Uint8Array([0xff,0xe1,n>>8,n&255].concat(pay));
  HTMLCanvasElement.prototype.toBlob = function (cb, type, q) { real.call(this, async (b) => { if (type !== 'image/jpeg') return cb(b); const x = await b.arrayBuffer(); cb(new Blob([x.slice(0, 2), seg, x.slice(2)], { type })); }, type, q); };
  try { const c = document.createElement('canvas'); c.width = 3000; c.height = 2250; const g = c.getContext('2d'); g.fillStyle = '#a52'; g.fillRect(0, 0, 3000, 2250); const f = new File([await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.9))], 'x.jpg', { type: 'image/jpeg' }), seen = await LAB.imaging.inspect(f);
    await LAB.steps.pictures([f], 'photo library'); const last = LAB.state.results.slice(-1)[0], im = document.querySelector('#preview img'); await im.decode(); const box = document.getElementById('preview'), whole = im.offsetWidth <= box.clientWidth; LAB.steps.zoom(); const inn = im.offsetWidth; LAB.steps.zoom();
    return { beforeHadLocation: seen.hasGps, outcome: last.outcome, d: last.details, opens: im.naturalWidth === 2048, whole, zoomedWider: inn > box.clientWidth, backToWhole: im.offsetWidth <= box.clientWidth }; } finally { HTMLCanvasElement.prototype.toBlob = real; }''')
check('A camera-data block added by the browser itself is removed, and the picture passes', r.get('beforeHadLocation') and r.get('outcome') == 'pass' and 'Exif' in r.get('d', {}).get('browserAdded', '') and r.get('opens'), r)
check('The preview starts with the whole picture; the button zooms in and back', r.get('whole') and r.get('zoomedWider') and r.get('backToWhole'), r)
js("document.querySelector('#scene').value = 'cigars'; await LAB.steps.fit(); LAB.steps.adjust(); return 1"); pause(1)
r = js("""const s = document.querySelector('.adj-stage'), b = s.getBoundingClientRect(), send = (n, id, x, y) => s.dispatchEvent(new PointerEvent(n, { pointerId: id, pointerType: 'touch', clientX: b.x + b.width / 2 + x, clientY: b.y + b.height / 2 + y, bubbles: true, cancelable: true }));
  const open = document.getElementById('adjust').open, d = document.getElementById('adjust'), fits = d.scrollHeight <= d.clientHeight + 1; send('pointerdown', 11, -15, 0); send('pointerdown', 12, 15, 0); send('pointermove', 11, -70, 0); send('pointermove', 12, 70, 0); send('pointerup', 11, -70, 0); send('pointerup', 12, 70, 0); const a = LAB.adjust.state(); send('pointerdown', 13, 0, 0); send('pointermove', 13, 20, 10); send('pointerup', 13, 20, 10); const c = LAB.adjust.state();
  document.querySelector('[data-adj=right90]').click(); const e = LAB.adjust.state(); document.querySelector('[data-adj=save]').click(); await new Promise((r) => setTimeout(r, 400)); const kept = { zoom: LAB.state.show.zoom, turn: LAB.state.show.turn }; document.querySelector('.in-list').click(); await new Promise((r) => setTimeout(r, 400)); const whole = document.getElementById('viewer').dataset.whole, v = LAB.adjust.viewState(); document.querySelector('[data-view=close]').click(); return { open, fits, a, c, e, kept, whole, v };""")
check('Adjust photo: opens, fits, two fingers zoom, one drags, turning and saving work', r.get('open') and r.get('fits') and r['a']['zoom'] > 1 and r['c']['position'] != r['a']['position'] and r['e']['turn'] == 1 and r['kept']['turn'] == 1 and abs(r['kept']['zoom'] - r['e']['zoom']) < 0.001, r)
check('A zoomed small picture opens as the whole photograph', r.get('whole') == 'yes' and r.get('v', {}).get('turn') == 0, r)
js('await LAB.db.eraseAll(); return 1'); check('Zoom and turn survive a new workbook, backup, erase, restore and a database upgrade', js("return await LAB.steps['display-check']()") is True)
import os
def disk():      # what is really on the disk, which no web page can see
    fs = [os.path.join(r, f) for r, _, n in os.walk(base + '/data') for f in n]; return sum(os.path.getsize(f) for f in fs) / 1048576, sum(f.endswith('.blob') for f in fs)
js('await LAB.steps.erase(true); return 1'); pause(1); d0 = disk(); js('return await LAB.steps.generate(20, true)'); d1 = disk()
js("const h = await LAB.db.open(), t = h.transaction(['photos', 'photoData'], 'readwrite'); t.objectStore('photos').clear(); t.objectStore('photoData').clear(); await new Promise((r) => { t.oncomplete = r; }); return 1"); d2 = disk()
check('The fault is real here: emptying a store leaves the picture files on the disk (%.1f MB stored, %.1f MB after emptying)' % (d1[0], d2[0]), d1[0] > 20 and d2[1] >= d1[1] and d2[0] > 20, [d0, d1, d2])
js('await LAB.steps.erase(true); return 1'); pause(1); d3 = disk(); check('Erase in this build removes those leftovers too (%.1f MB, %d picture files)' % d3, d3[0] < 2 and d3[1] <= 2, d3)
for n in range(3): js('return await LAB.steps.quick()'); js('await LAB.steps.erase(true); return 1')
pause(1); d4 = disk(); check('Three full runs of the quick checks leave nothing behind (%.1f MB)' % d4[0], d4[0] < 2 and d4[1] <= 2, d4)
js('return await LAB.steps.generate(20, true)'); d5 = disk(); r = js("const ps = (await LAB.db.all('photos')).filter((r) => r.state === 'attached').slice(0, 10); let b = 0; for (const p of ps) { b += p.bytes; await LAB.library.remove(p.photoId); } return { b, n: await LAB.archive.emptyRemoved() }"); d6 = disk()
check('Deleting single photographs for good removes their files (%.1f MB)' % (d5[0] - d6[0]), r.get('n', 0) >= 10 and d5[0] - d6[0] >= r.get('b', 0) / 1048576 * 0.98, [d5, d6, r])
r = js("const p = (await LAB.db.all('photos')).find((r) => r.state === 'attached'); for (let i = 0; i < 8; i++) await LAB.db.replaceImage(p.photoId, new Blob([new Uint8Array(1048576 + i)], { type: 'image/jpeg' })); return 1"); d7 = disk(); check('Editing one photograph eight times leaves one picture, not eight (%+.1f MB)' % (d7[0] - d6[0]), d7[0] - d6[0] < 2, [d6, d7])
js("LAB.db.storeAs = 'buffer'; return await LAB.steps.generate(60, true)"); d8 = disk(); js("LAB.db.storeAs = 'blob'; await LAB.steps.erase(true); return 1"); pause(1); d9 = disk()
check('A database file grown large by pictures kept as bytes is given back too (%.1f MB, then %.1f MB)' % (d8[0], d9[0]), d8[0] > 55 and d9[0] < 2, [d8, d9])
print('\n%d of %d checks passed' % (sum(rows), len(rows))); sys.exit(0 if all(rows) else 1)
