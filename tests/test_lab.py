"""Automated checks for Grossi Lab (the Phase 4A proof of concept).

These run the lab in a desktop browser on a computer. They prove the logic; they are NOT tests on an iPhone or a Mac,
and nothing here exercises the iPhone share sheet, Files, iCloud Drive, the camera or the photo library.

Everything uses invented images that the lab draws itself.

    python3 tests/test_lab.py                 # Chrome: full run with a 100 MB library
    python3 tests/test_lab.py --sizes 100,250,500,1000
    python3 tests/test_lab.py --webkit        # WebKit engine: the on-device cycle (needs WebKitWebDriver and a display)
"""
import argparse, json, pathlib, shutil, subprocess, sys, tempfile, time

ROOT = pathlib.Path(__file__).resolve().parent.parent
CHROME = '/usr/bin/google-chrome'
MB = 1048576


class Checks:
    def __init__(self): self.rows = []; self.group_name = ''
    def group(self, name): self.group_name = name; print('\n' + name)
    def check(self, title, ok, detail=''):
        self.rows.append({'group': self.group_name, 'check': title, 'ok': bool(ok), 'detail': str(detail)[:300]})
        print(('  PASS  ' if ok else '  FAIL  ') + title + ((' — ' + str(detail)[:200]) if (detail and not ok) else ''))
        return bool(ok)
    def note(self, title, detail): self.rows.append({'group': self.group_name, 'check': title, 'ok': None, 'detail': str(detail)[:400]}); print('  NOTE  ' + title + ' — ' + str(detail)[:300])
    def summary(self):
        done = [r for r in self.rows if r['ok'] is not None]; bad = [r for r in done if not r['ok']]
        print('\n%d of %d checks passed' % (len(done) - len(bad), len(done)))
        for r in bad: print('  FAILED: ' + r['group'] + ' / ' + r['check'])
        return not bad


class Server:
    def __init__(self, folder):
        import socket
        self.folder = folder
        with socket.socket() as k: k.bind(('127.0.0.1', 0)); self.port = k.getsockname()[1]      # a free port, so a server left by an earlier run can never answer instead
    def __enter__(self):
        self.p = subprocess.Popen([sys.executable, '-m', 'http.server', str(self.port), '--bind', '127.0.0.1'], cwd=self.folder, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(0.8)
        return 'http://127.0.0.1:%d/' % self.port
    def __exit__(self, *a): self.p.terminate()


def ready(pg, timeout=20):
    end = time.time() + timeout
    while time.time() < end:
        if pg.evaluate('!!(window.LAB && LAB.ready)'): return True
        time.sleep(0.1)
    return False

def until(pg, expr, timeout=30000):
    """Wait until a JavaScript expression is true. Polls from outside the page, because the lab's security policy
    forbids evaluating text as code inside it (which is how the browser driver's own waiting works)."""
    end = time.time() + timeout / 1000
    while time.time() < end:
        try:
            if pg.evaluate(expr): return True
        except Exception: pass
        time.sleep(0.1)
    raise AssertionError('Timed out waiting for: ' + expr[:120])

def results(pg): return pg.evaluate('LAB.state.results')
def last(pg, test):
    rows = [r for r in results(pg) if r['test'] == test]
    return rows[-1] if rows else None

EXIF_JPEG = """async () => {
  const c = document.createElement('canvas'); c.width = 800; c.height = 600; const g = c.getContext('2d'); g.fillStyle = '#246'; g.fillRect(0, 0, 800, 600); g.fillStyle = '#fff'; g.font = '40px sans-serif'; g.fillText('synthetic, with fake location', 40, 300);
  const blob = await LAB.util.toBlob(c, 'image/jpeg', 0.9), body = new Uint8Array(await blob.arrayBuffer());
  const tiff = [0x49,0x49,0x2a,0x00, 8,0,0,0,  1,0,  0x25,0x88, 4,0, 1,0,0,0, 26,0,0,0,  0,0,0,0,   1,0,  1,0, 2,0, 2,0,0,0, 0x4e,0,0,0,  0,0,0,0];
  const payload = [0x45,0x78,0x69,0x66,0,0].concat(tiff), len = payload.length + 2, seg = [0xff,0xe1,(len>>8)&255,len&255].concat(payload);
  const out = new Uint8Array(2 + seg.length + body.length - 2); out.set(body.subarray(0, 2), 0); out.set(seg, 2); out.set(body.subarray(2), 2 + seg.length);
  const file = new File([out], 'sample.jpg', { type: 'image/jpeg' }), seen = await LAB.imaging.inspect(file), r = await LAB.imaging.process(file, 'automated test');
  return { inputHasExif: seen.hasExif, inputHasGps: seen.hasGps, report: r.report };
}"""

BIG_PNG = """async (dim) => {
  const c = document.createElement('canvas'); c.width = dim[0]; c.height = dim[1]; const g = c.getContext('2d'); const gr = g.createLinearGradient(0, 0, dim[0], dim[1]); gr.addColorStop(0, '#135'); gr.addColorStop(1, '#fa3'); g.fillStyle = gr; g.fillRect(0, 0, dim[0], dim[1]);
  g.fillStyle = '#fff'; g.font = Math.round(dim[1] / 20) + 'px sans-serif'; g.fillText('synthetic large picture ' + dim[0] + 'x' + dim[1], dim[0] / 20, dim[1] / 2);
  const blob = await LAB.util.toBlob(c, 'image/png'); const r = await LAB.imaging.process(new File([blob], 'big.png', { type: 'image/png' }), 'automated test'); return r.report;
}"""


def chrome_run(C, sizes, keep, packages=None, import_sizes=()):
    from playwright.sync_api import sync_playwright
    work = pathlib.Path(tempfile.mkdtemp(prefix='lab-test-')); site = work / 'site'; shutil.copytree(ROOT, site, ignore=shutil.ignore_patterns('tests', '__pycache__', '.git'))
    with Server(site) as url, sync_playwright() as p:
        # a real profile on disk, so the browser offers real storage space (a private window offers very little)
        ctx = p.chromium.launch_persistent_context(str(work / 'profile'), executable_path=CHROME, args=['--no-sandbox'], viewport={'width': 390, 'height': 844}, accept_downloads=True); b = ctx
        pg = ctx.pages[0] if ctx.pages else ctx.new_page(); errs = []; reqs = []
        pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
        pg.on('request', lambda r: reqs.append(r.url)); pg.on('dialog', lambda d: d.accept())

        C.group('The lab opens and is clearly separate from the real app')
        pg.goto(url); C.check('The lab starts', ready(pg))
        C.check('The files being tested are the files in this folder', pg.evaluate("Promise.all(['js/util.js', 'js/db.js', 'js/app.js', 'js/archive.js', 'js/importer.js'].map(f => fetch(f, { cache: 'no-store' }).then(r => r.arrayBuffer()).then(b => LAB.util.sha256(b))))") == [__import__('hashlib').sha256((ROOT / f).read_bytes()).hexdigest() for f in ('js/util.js', 'js/db.js', 'js/app.js', 'js/archive.js', 'js/importer.js')])
        C.check('Named Grossi Lab', pg.title() == 'Grossi Lab' and 'Grossi Lab' in pg.inner_text('h1'))
        C.check('Shows a "test tool, not your collection" banner', 'NOT YOUR COLLECTION' in pg.inner_text('.banner'))
        man = pg.evaluate("fetch('manifest.webmanifest').then(r => r.json())")
        C.check('Installs under its own name and colour', man['short_name'] == 'Grossi Lab' and man['theme_color'] == '#d9480f', man)
        C.check('Uses its own database name', pg.evaluate('LAB.db.name') == 'grossi-lab')
        C.check('Security policy blocks every outside connection', "default-src 'none'" in pg.evaluate("document.querySelector('meta[http-equiv]').content") and "connect-src 'self'" in pg.evaluate("document.querySelector('meta[http-equiv]').content"))
        C.check('No sideways scrolling at iPhone width', pg.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1'))
        C.check('Starts empty', pg.evaluate("LAB.archive.status().then(s => s.photographs)") == 0)

        C.group('The whole cycle on a small invented library (the same checks the phone runs)')
        t = time.time(); ok = pg.evaluate('LAB.steps.quick()'); q = last(pg, 'Q99')
        C.check('Quick automatic checks all pass', ok, q['details'] if q else 'no summary'); C.note('Quick checks', q['title'] + ' in %.1f s' % (time.time() - t))
        for r in results(pg):
            if r['test'] in ('T23', 'T25', 'T30', 'T31', 'T32', 'T40', 'T42', 'T43', 'T44'): C.check(r['test'] + ' ' + r['title'], r['outcome'] == 'pass', r['details'])
        C.check('Simulated cases are labelled as simulated', all(r['details'].get('simulated') for r in results(pg) if r['test'] in ('T42', 'T43', 'T44')))

        C.group('Prepared, saved and verified are three different things')
        pg.evaluate('LAB.db.eraseAll()'); pg.evaluate('LAB.steps.generate(20)')
        st0 = pg.evaluate('LAB.archive.status()'); C.check('New photographs are awaiting backup', st0['awaitingBackup'] == st0['photographs'] > 0, st0)
        pg.evaluate("LAB.steps.prepare('opfs-worker', 0)"); st1 = pg.evaluate('LAB.archive.status()')
        C.check('Preparing an archive does not count as a backup', st1['awaitingBackup'] == st0['awaitingBackup'] and st1['lastVerified'] is None, st1)
        C.check('The prepared archive is recorded only as "generated"', pg.evaluate("LAB.db.all('backups').then(b => b.map(x => x.state))") == ['generated'])
        with pg.expect_download() as dl: pg.evaluate("LAB.steps.download()")
        saved = work / 'saved.zip'; dl.value.save_as(saved); st2 = pg.evaluate('LAB.archive.status()')
        C.check('Saving does not count as verified either', st2['awaitingBackup'] == st0['awaitingBackup'] and st2['lastVerified'] is None and st2['lastExport'] is not None, st2)
        pg.set_input_files('#verify-files', str(saved)); until(pg, "LAB.state.results.some(r => r.test === 'T22')"); v = last(pg, 'T22'); st3 = pg.evaluate('LAB.archive.status()')
        C.check('Reading the saved file back verifies it', v['outcome'] == 'pass' and v['title'] == 'VERIFIED backup', v)
        C.check('Only now is everything covered', st3['awaitingBackup'] == 0 and st3['lastVerified'] is not None and not st3['ledgerAwaitingBackup'], st3)
        C.check('The backup is now recorded as "verified"', pg.evaluate("LAB.db.all('backups').then(b => b.map(x => x.state))") == ['verified'])

        C.group('The saved archive is usable without the lab')
        import zipfile, csv, io, hashlib
        z = zipfile.ZipFile(saved); names = z.namelist(); ix = json.loads(z.read('index.json'))
        C.check('Opens as an ordinary ZIP with no errors', z.testzip() is None)
        C.check('Has the documented files, with the end marker last', names[:4] == ['README.txt', 'index.json', 'index.csv', 'ledger.json'] and names[-1] == 'END.json', names[:5] + names[-1:])
        C.check('Photographs are JPEG files in folders by collection and product', all(n.endswith('.jpg') and n.split('/')[1] in ('wine', 'liquor', 'cigars') for n in names if n.split('/')[0] in ('photos', 'unmatched', 'archived', 'removed', 'pre-edit')))
        C.check('Every photograph starts with a JPEG header', all(z.read(p['file'])[:2] == b'\xff\xd8' for p in ix['photos']))
        C.check('Index checksums match the files', all(hashlib.sha256(z.read(p['file'])).hexdigest() == p['contentHash'] for p in ix['photos']))
        rows = list(csv.DictReader(io.StringIO(z.read('index.csv').decode('utf-8'))))
        C.check('The product-to-photograph list opens as a spreadsheet and matches the index', len(rows) == len(ix['photos']) and {r['file'] for r in rows} == {p['file'] for p in ix['photos']} and all(r['product_id'] for r in rows))
        C.check('Format and version are declared', ix['format'] == 'grossi-photo-archive' and ix['formatVersion'] == 1 and ix['minimumReaderVersion'] == 1)
        C.check('Order, primary flag, state, version, Fit or Fill and identity snapshot are in the index', all(k in ix['photos'][0] for k in ('order', 'primary', 'state', 'rev', 'identityAtCapture', 'photoId', 'edit', 'display', 'versionId', 'stateHash', 'ancestors')))
        C.check('Withheld, unmatched, archived and removed photographs are all included', {'withheld', 'unmatched', 'archived', 'removed'} <= {p['state'] for p in ix['photos']}, sorted({p['state'] for p in ix['photos']}))
        C.check('Each is filed in its own folder', all(p['file'].startswith({'unmatched': 'unmatched/', 'archived': 'archived/', 'removed': 'removed/'}.get(p['state'], 'photos/')) for p in ix['photos']))
        C.check('Edited photographs carry their pre-edit image', any(p['preEdit'] for p in ix['photos']) and all(p['preEdit']['file'] in names and p['preEdit']['file'].startswith('pre-edit/') for p in ix['photos'] if p['preEdit']))
        C.check('An identical picture on two products is stored for both', len({p['contentHash'] for p in ix['photos']}) < len(ix['photos']))

        rez = work / 'recompressed.zip'
        with zipfile.ZipFile(rez, 'w', zipfile.ZIP_DEFLATED) as out:
            for n in names: out.writestr(n, z.read(n))
        n = len([r for r in results(pg) if r['test'] == 'T22']); pg.set_input_files('#verify-files', str(rez)); until(pg, "LAB.state.results.filter(r => r.test === 'T22').length > %d" % n)
        C.check('A copy re-compressed by another tool (same structure) still verifies', last(pg, 'T22')['outcome'] == 'pass', last(pg, 'T22')['details'])

        C.group('A damaged copy that has been saved and re-opened is refused')
        lv = pg.evaluate("LAB.db.kv.get('lastVerified')"); pg.evaluate("LAB.steps.damaged()")
        for i, name in enumerate(['cut short', 'one byte', 'index altered', 'file missing', 'no end marker']):
            with pg.expect_download() as dl: pg.evaluate("LAB.archive.save([LAB.state.damaged[%d].file], 'download')" % i)
            f = work / ('damaged-%d.zip' % i); dl.value.save_as(f); n = len([r for r in results(pg) if r['test'] == 'T22'])
            pg.set_input_files('#verify-files', str(f)); until(pg, "LAB.state.results.filter(r => r.test === 'T22').length > %d" % n); r = last(pg, 'T22')
            C.check('Refused: ' + name, r['outcome'] == 'fail' and 'NOT verified' in r['title'], r['details'].get('problems'))
        C.check('None of them replaced the good verified backup', pg.evaluate("LAB.db.kv.get('lastVerified')") == lv)
        notzip = work / 'not-an-archive.zip'; notzip.write_bytes(b'this is not an archive at all' * 50); n = len([r for r in results(pg) if r['test'] == 'T22'])
        pg.set_input_files('#verify-files', str(notzip)); until(pg, "LAB.state.results.filter(r => r.test === 'T22').length > %d" % n)
        C.check('A file that is not an archive is refused with a plain message', last(pg, 'T22')['outcome'] == 'fail')

        C.group('Clean recovery through the real file picker')
        code = pg.evaluate("LAB.archive.fingerprint().then(f => f.code)"); pg.evaluate("LAB.steps.erase(true)")
        C.check('Erased', pg.evaluate("LAB.archive.status().then(s => s.photographs)") == 0)
        pg.set_input_files('#restore-files', str(saved)); until(pg, "LAB.state.results.some(r => r.test === 'T40' && r.details.codeOfRestoredLibrary)", timeout=120000)
        r = [x for x in results(pg) if x['test'] == 'T40' and 'codeOfRestoredLibrary' in x['details']][-1]
        C.check('Restored library matches the source exactly', r['outcome'] == 'pass' and r['details']['codeOfRestoredLibrary'] == code, r['details'])
        pg.evaluate("LAB.steps.compare()"); C.check('Matches the code noted before erasing', last(pg, 'T40b')['outcome'] == 'pass', last(pg, 'T40b')['details'])
        C.check('Stored files all intact after restore', pg.evaluate("LAB.archive.integrity(true).then(r => r.ok)"))
        C.check('Restored photographs count as backed up (they came from a clean archive)', pg.evaluate("LAB.archive.status().then(s => s.awaitingBackup)") == 0)
        n0 = pg.evaluate("LAB.archive.status().then(s => s.photographs)"); pg.set_input_files('#restore-files', str(saved)); until(pg, "LAB.state.results.filter(r => r.test === 'T41').length >= 2", timeout=120000)
        C.check('Restoring the same archive twice adds nothing', pg.evaluate("LAB.archive.status().then(s => s.photographs)") == n0 and last(pg, 'T41')['details'].get('alreadyHere') == n0, last(pg, 'T41')['details'])

        C.group('Volumes')
        pg.evaluate("LAB.steps.prepare('opfs-worker', %d)" % (6 * MB)); count = pg.evaluate('LAB.archive.prepared.files.length'); vols = []
        for i in range(count):
            with pg.expect_download() as dl: pg.evaluate("LAB.archive.save([LAB.archive.prepared.files[%d]], 'download')" % i)
            f = work / dl.value.suggested_filename; dl.value.save_as(f); vols.append(str(f))
        C.check('Several volumes were produced, each named with its place in the set', count >= 3 and all(' vol %d of %d' % (i + 1, count) in vols[i] for i in range(count)), vols)
        pg.evaluate('LAB.steps.meta()'); n = len([r for r in results(pg) if r['test'] == 'T22'])
        pg.evaluate("LAB.steps.prepare('opfs-worker', %d)" % (6 * MB)); vols = []
        for i in range(pg.evaluate('LAB.archive.prepared.files.length')):
            with pg.expect_download() as dl: pg.evaluate("LAB.archive.save([LAB.archive.prepared.files[%d]], 'download')" % i)
            f = work / ('v2-' + dl.value.suggested_filename); dl.value.save_as(f); vols.append(str(f))
        pg.set_input_files('#verify-files', vols[:-1]); until(pg, "LAB.state.results.filter(r => r.test === 'T22').length > %d" % n); r = last(pg, 'T22')
        C.check('A set with one volume missing is not verified, and the missing volume is named', r['outcome'] == 'fail' and 'incomplete' in r['title'] and r['details'].get('missingVolumes') == [len(vols)], r)
        C.check('Nothing was marked as backed up by the incomplete set', pg.evaluate("LAB.archive.status().then(s => s.awaitingBackup)") > 0)
        pg.set_input_files('#verify-files', vols); until(pg, "LAB.state.results.filter(r => r.test === 'T22').length > %d" % (n + 1)); r = last(pg, 'T22')
        C.check('The complete set verifies', r['outcome'] == 'pass' and pg.evaluate("LAB.archive.status().then(s => s.awaitingBackup)") == 0, r)
        other = [str(saved), vols[0]]; pg.set_input_files('#verify-files', other); until(pg, "LAB.state.results.filter(r => r.test === 'T22').length > %d" % (n + 2)); r = last(pg, 'T22')
        C.check('Volumes from two different backups are not accepted as one', r['outcome'] == 'fail', r['details'].get('problems'))
        code = pg.evaluate("LAB.archive.fingerprint().then(f => f.code)"); pg.evaluate("LAB.steps.erase(true)"); pg.set_input_files('#restore-files', list(reversed(vols)))
        until(pg, "LAB.state.results.filter(r => r.test === 'T40' && r.details.codeOfRestoredLibrary).length >= 2", timeout=120000)
        C.check('Restoring from all volumes (chosen in any order) reproduces the library', pg.evaluate("LAB.archive.fingerprint().then(f => f.code)") == code)
        pg.evaluate("LAB.steps.erase(true)"); pg.set_input_files('#restore-files', vols[:1]); until(pg, "LAB.state.results.filter(r => r.test === 'T41').length >= 4", timeout=120000); r = last(pg, 'T41')
        C.check('One volume alone restores what it holds and reports the rest as unavailable', r['details'].get('added', 0) > 0 and r['details'].get('unavailableMissingVolume', 0) > 0 and r['outcome'] == 'fail', r['details'])

        C.group('Pictures: reduced to 2,048 pixels with camera data and location removed')
        e = pg.evaluate(EXIF_JPEG); rp = e['report']
        C.check('The test picture really carries camera data and a location tag', e['inputHasExif'] and e['inputHasGps'])
        C.check('The stored result carries neither', rp['decoded'] and not rp['outputHasExif'] and not rp['outputHasGps'] and rp['locationRemoved'], rp)
        for dim in ([6000, 4500], [8064, 6048]):
            rp = pg.evaluate(BIG_PNG, dim)
            C.check('%dx%d picture (%.0f megapixels) is reduced to 2,048 on its longest side' % (dim[0], dim[1], dim[0] * dim[1] / 1e6), rp.get('decoded') and max(rp['outputWidth'], rp['outputHeight']) == 2048 and rp['outputKind'] == 'jpeg', rp)
        rp = pg.evaluate("LAB.imaging.process(new File([new Uint8Array(5000)], 'broken.jpg', { type: 'image/jpeg' }), 'automated test').then(r => r.report)")
        C.check('A file that is not a picture fails cleanly with a message', rp['decoded'] is False and 'error' in rp, rp)
        small = pg.evaluate(BIG_PNG, [1200, 900]); C.check('A small picture is not enlarged', small['outputWidth'] == 1200 and small['outputHeight'] == 900, small)

        C.group('Interrupted steps and long-running checks (logic)')
        pg.evaluate("LAB.db.kv.set('op', { name: 'generate', startedAt: new Date().toISOString() })"); pg.reload(); ready(pg)
        r = last(pg, 'T60'); C.check('A step cut off by closing the lab is noticed on the next launch, and stored data is checked', r and r['outcome'] == 'pass' and r['details']['storedFilesIntact'], r)
        pg.evaluate("LAB.steps.generate(20)"); pg.evaluate("LAB.steps.marker()"); C.check('The persistence check is reported as pending until it has really run', last(pg, 'T70')['outcome'] == 'pending')
        pg.evaluate("LAB.db.kv.get('launches').then(l => { l[l.length - 1].at = new Date(Date.now() - 8 * 86400000).toISOString(); return LAB.db.kv.set('launches', l); })"); pg.reload(); ready(pg)
        r = last(pg, 'T70'); C.check('After a simulated eight-day gap with data intact, it reports that storage survived', r['outcome'] == 'pass' and 'days unopened' in r['title'], r)
        C.note('Persistence', 'The eight-day gap above is simulated by the test. The real seven-day check on the iPhone is still pending.')

        new_checks(C, p, work, url, pg, packages); pg.evaluate('LAB.steps.generate(10)')

        C.group('Erasing gives the space back; storage is measured')
        r = pg.evaluate("""async () => { const D = LAB.db; await D.eraseAll(); await LAB.steps.generate(10); await D.kv.set('launchTest', 7); const n = LAB.state.results.length, was = (await D.all('photos')).reduce((t, x) => t + x.bytes + (x.original ? x.original.bytes : 0), 0), m = await LAB.steps.storage(), v = await D.version(); await LAB.steps.erase(true); const e = await D.measure();
          return { match: m.pictures === was && was > 0, pictures: m.pictures, was, v, v2: await D.version(), results: (await D.kv.get('results')).length > n, other: await D.kv.get('launchTest'), back: D.spaceReturned, photos: e.photographs, pics: e.pictures, tmp: e.temporaryArchiveFiles, aside: localStorage.getItem('lab.keepWhileErasing') }; }""")
        C.check('The measured size equals the sizes in the records', r['match'], r); C.check('Erase removes the whole database, keeps the results list and the version', r['back'] and r['photos'] == 0 and r['pics'] == 0 and r['tmp'] == 0 and r['results'] and r['other'] == 7 and r['v'] == r['v2'] and r['aside'] is None, r)
        r = pg.evaluate("""async () => { const D = LAB.db, n = (await D.kv.get('results')).length, d = await D.open(), keys = ['results', 'launchTest'], kept = []; for (const k of keys) kept.push([k, await D.kv.get(k)]); localStorage.setItem('lab.keepWhileErasing', JSON.stringify(kept)); D.close(); await new Promise((res) => { const q = indexedDB.deleteDatabase('grossi-lab'); q.onsuccess = res; }); return n; }""")
        pg.reload(); ready(pg); q = pg.evaluate("async () => ({ n: LAB.state.results.length, other: await LAB.db.kv.get('launchTest'), aside: localStorage.getItem('lab.keepWhileErasing') })"); C.check('Closed half-way through an erase: the results list comes back at the next launch', q['n'] >= r and q['other'] == 7 and q['aside'] is None, [r, q])
        r = pg.evaluate("""async () => { const D = LAB.db; await LAB.steps.generate(10); const lim = D.TIMEOUT; D.TIMEOUT = 2000; const other = await new Promise((res) => { const q = indexedDB.open('grossi-lab'); q.onsuccess = () => res(q.result); }); setTimeout(() => other.close(), 3000); await D.eraseAll(); D.TIMEOUT = lim; return { back: D.spaceReturned, photos: await D.count('photos'), results: (await D.kv.get('results')).length }; }""")
        C.check('If something else holds the database open for a moment, the erase still completes and keeps the results', r['back'] is True and r['photos'] == 0 and r['results'] > 0, r)
        r = pg.evaluate("""async () => { const D = LAB.db; await LAB.steps.generate(10); const real = IDBFactory.prototype.deleteDatabase; IDBFactory.prototype.deleteDatabase = () => { throw new Error('refused'); }; try { await D.eraseAll(); } finally { IDBFactory.prototype.deleteDatabase = real; } return { back: D.spaceReturned, why: D.spaceWhy, photos: await D.count('photos'), results: (await D.kv.get('results')).length, aside: localStorage.getItem('lab.keepWhileErasing') }; }""")
        C.check('If the database cannot be deleted, everything is still erased and the lab says the space was not given back', r['back'] is False and r['photos'] == 0 and r['results'] > 0 and r['why'] == 'refused' and r['aside'] is None, r)
        pg.reload(); ready(pg); pg.evaluate('LAB.steps.generate(10)')

        C.group('Offline support and updates')
        until(pg, "navigator.serviceWorker.ready.then(() => true)", timeout=20000); time.sleep(1.0)
        cached = pg.evaluate("caches.keys().then(async ks => [ks, (await (await caches.open(ks[0])).keys()).length])")
        C.check('The lab keeps its own offline cache', len(cached[0]) == 1 and cached[0][0].startswith('grossi-lab-') and cached[1] == 24, cached)
        code = pg.evaluate("LAB.archive.fingerprint().then(f => f.code)"); ctx.set_offline(True); pg.reload(); ok = ready(pg)
        C.check('Opens with no connection, with its data', ok and pg.evaluate("LAB.archive.fingerprint().then(f => f.code)") == code); ctx.set_offline(False)
        for f in ('sw.js', 'js/util.js'): (site / f).write_text((site / f).read_text().replace("'4A.2.5'", "'4A.2.6'"))
        pg.reload(); ready(pg)
        try: pg.evaluate("LAB.steps.update()")
        except Exception: pass
        time.sleep(3); ready(pg); until(pg, "LAB.BUILD === '4A.2.6'", 20000)
        r = last(pg, 'T80'); C.check('After an app update the stored library is unchanged', pg.evaluate('LAB.BUILD') == '4A.2.6' and r and r['outcome'] == 'pass', r)
        outside = [u for u in reqs if not u.startswith(url) and not u.startswith('blob:') and not u.startswith('data:')]
        C.check('No request went to any other site', not outside, outside[:3])

        C.group('Results export')
        ex = pg.evaluate('LAB.results.export()'); txt = pg.evaluate('LAB.results.text()')
        C.check('Export has environment and every result', ex['tool'] == 'Grossi Lab' and len(ex['results']) == len(results(pg)) and 'userAgent' in ex['environment'])
        C.check('Export contains no file names of chosen pictures and no image data', 'sample.jpg' not in json.dumps(ex) and 'big.png' not in json.dumps(ex) and 'data:image' not in json.dumps(ex))
        C.check('Text version lists outcomes', '[PASS]' in txt and 'GROSSI LAB RESULTS' in txt)
        with pg.expect_download() as dl: pg.evaluate("LAB.steps['export-download']()")
        C.check('Results download as a JSON file', dl.value.suggested_filename.startswith('Grossi Lab results') and dl.value.suggested_filename.endswith('.json'))
        C.check('No script errors during the run', not errs, errs[:4])

        for mb in sizes:
            C.group('Library of about %d MB in desktop Chrome (not an iPhone result)' % mb)
            pg.evaluate("LAB.db.eraseAll()"); t = time.time(); pg.evaluate("LAB.steps.generate(%d)" % mb); gen = time.time() - t
            st = pg.evaluate('LAB.archive.status()'); C.check('Stored', st['bytes'] >= mb * MB * 0.98, st); code = pg.evaluate("LAB.archive.fingerprint().then(f => f.code)")
            for strategy in ('blob', 'opfs-worker', 'opfs-stream'):
                t = time.time(); ok = pg.evaluate("LAB.steps.prepare('%s', 0)" % strategy); r = last(pg, 'T20')
                C.check('Archive prepared and self-checked, method ' + strategy, ok, r['details']); C.note(strategy, 'build %s, self-check %s' % (r['details'].get('buildTime'), r['details'].get('selfCheckTime')))
            with pg.expect_download(timeout=600000) as dl: pg.evaluate("LAB.steps.download()")
            big = work / ('lib-%d.zip' % mb); dl.value.save_as(big)
            n = len([r for r in results(pg) if r['test'] == 'T22']); t = time.time(); pg.set_input_files('#verify-files', str(big)); until(pg, "LAB.state.results.filter(r => r.test === 'T22').length > %d" % n, timeout=900000)
            r = last(pg, 'T22'); C.check('Saved file (%.0f MB) verified' % (big.stat().st_size / MB), r['outcome'] == 'pass', r['details']); ver = time.time() - t
            pg.evaluate("LAB.steps.erase(true)"); n = len([r for r in results(pg) if r['test'] == 'T40' and 'codeOfRestoredLibrary' in r['details']]); t = time.time()
            pg.set_input_files('#restore-files', str(big)); until(pg, "LAB.state.results.filter(r => r.test === 'T40' && r.details.codeOfRestoredLibrary).length > %d" % n, timeout=1800000)
            C.check('Erased and restored: library identical', pg.evaluate("LAB.archive.fingerprint().then(f => f.code)") == code and pg.evaluate("LAB.archive.integrity(false).then(r => r.ok)"))
            C.note('Timings', 'store %.0f s, verify %.0f s, restore %.0f s, %d photographs' % (gen, ver, time.time() - t, st['photographs']))
            big.unlink()
        for mb in import_sizes:
            C.group('Photograph package of about %d MB in desktop Chrome (not an iPhone result)' % mb); pg.evaluate('LAB.db.eraseAll()'); pg.evaluate("mb => LAB.synthpkg.sized(mb).then(f => { LAB.state.pkgFile = f; })", mb)
            with pg.expect_download(timeout=600000) as dl: pg.evaluate("LAB.steps['pkg-download']()")
            big = work / 'pkg.zip'; dl.value.save_as(big); pg.evaluate('() => { LAB.state.pkgFile = null; }'); n = len([r for r in results(pg) if r['test'] == 'T91']); t = time.time(); pg.set_input_files('#pkg-file', str(big)); until(pg, "LAB.state.results.filter(r => r.test === 'T91').length > %d" % n, 900000); a = time.time() - t; r = last(pg, 'T91'); t = time.time(); ok = pg.evaluate("LAB.steps['pkg-import']()"); b2 = time.time() - t
            C.check('%.0f MB package with %s pictures read, previewed and imported' % (big.stat().st_size / MB, r['details'].get('entries')), ok and pg.evaluate("LAB.db.count('photos')") == r['details'].get('entries'), last(pg, 'T92')['details']); C.note('Timings', 'read and preview %.0f s, import %.0f s' % (a, b2)); big.unlink()
        b.close()
    if not keep: shutil.rmtree(work, ignore_errors=True)


BANDS = """async (dim) => { const c = document.createElement('canvas'); c.width = dim[0]; c.height = dim[1]; const g = c.getContext('2d');
  for (let x = 0; x < 8; x++) for (let y = 0; y < 8; y++) { g.fillStyle = 'rgb(' + (30 + x * 28) + ',' + (30 + y * 28) + ',200)'; g.fillRect(Math.floor(x * dim[0] / 8), Math.floor(y * dim[1] / 8), Math.ceil(dim[0] / 8), Math.ceil(dim[1] / 8)); }
  const h = document.createElement('div'); h.id = 'probe'; h.style.position = 'absolute'; h.style.left = '0'; h.style.top = '0'; h.style.zIndex = '99'; h.style.width = '390px'; document.body.prepend(h); LAB.frames.render(h, c.toDataURL('image/png'), dim[2], Object.assign({ mode: dim[3], position: [dim[4], dim[5]] }, dim[6]));
  await Promise.all([...h.querySelectorAll('img')].map((i) => i.decode())); }"""


def frames_match(pg, w, h, collection, mode, px, py, more=None):
    """Compare real pixels on the screen with the arithmetic used for the preview's figures and by the package checker."""
    import io
    from PIL import Image
    pg.evaluate('() => { const e = document.getElementById("probe"); if (e) e.remove(); scrollTo(0, 0); }'); pg.evaluate(BANDS, [w, h, collection, mode, px, py, more or {}]); worst = 0; turn = (more or {}).get('turn', 0)
    for where, sel in (('list', '.in-list'), ('detail', '.in-detail')):
        box = pg.evaluate("s => { const e = document.querySelector('#probe ' + s), r = e.getBoundingClientRect(); return [r.x + e.clientLeft, r.y + e.clientTop, e.clientWidth, e.clientHeight]; }", sel)
        want = pg.evaluate("a => LAB.frames.size(a[0], a[1])", [where, collection]); p = pg.evaluate("a => LAB.frames.place(a[0], a[1], a[2], a[3], Object.assign({ mode: a[4], position: [a[5], a[6]] }, a[7]))", [w, h, want[0], want[1], mode, px, py, more or {}])
        if [round(box[2]), round(box[3])] != want: return False, 'frame is %s, expected %s' % (box[2:], want)
        im = Image.open(io.BytesIO(pg.screenshot(clip=dict(x=box[0], y=box[1], width=box[2], height=box[3])))).convert('RGB'); k = im.width / box[2]
        for fx in range(8, want[0] - 8, 5):
            for fy in range(12, want[1] - 12, 5):
                ux, uy = (fx + 0.5 - p['x']) / p['width'], (fy + 0.5 - p['y']) / p['height']; r, g, b = im.getpixel((int((fx + 0.5) * k), int((fy + 0.5) * k)))
                if not (0 < ux < 1 and 0 < uy < 1):
                    if b > 150 and min(abs(ux), abs(ux - 1), abs(uy), abs(uy - 1)) * min(p['width'], p['height']) > 1.5: return False, 'picture drawn where the frame should be empty'
                    continue
                sw, sh = (p['height'], p['width']) if turn % 2 else (p['width'], p['height']); ux, uy = [(ux, uy), (uy, 1 - ux), (1 - ux, 1 - uy), (1 - uy, ux)][turn]; cx, cy = ux * 8, uy * 8
                if min(cx % 1, 1 - cx % 1) * sw / 8 < 1.5 or min(cy % 1, 1 - cy % 1) * sh / 8 < 1.5: continue      # too near a boundary between two squares to judge
                worst = max(worst, abs(r - (30 + int(cx) * 28)), abs(g - (30 + int(cy) * 28)))
    pg.evaluate('() => document.getElementById("probe").remove()'); return worst <= 6, 'largest colour difference %d' % worst


def adjust_checks(C, p, work, url):
    """The Adjust photo screen and the full-screen viewer, worked with simulated fingers, mouse and keys. Not an iPhone result."""
    C.group('Adjust photo, with simulated fingers, mouse and keys')
    ctx = p.chromium.launch_persistent_context(str(work / 'adjust'), executable_path=CHROME, args=['--no-sandbox'], viewport={'width': 402, 'height': 780}, has_touch=True, is_mobile=True, device_scale_factor=2); g = ctx.pages[0]; errs = []; g.on('pageerror', lambda e: errs.append(str(e))); g.goto(url); ready(g); cdp = ctx.new_cdp_session(g)
    near = lambda a, b, d=0.02: abs(a - b) <= d
    def touch(kind, pts): cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [{'x': x, 'y': y, 'id': i} for i, (x, y) in enumerate(pts)]})
    def move(a, b, n=12):
        touch('touchStart', a[:1]); len(a) > 1 and touch('touchStart', a)
        for k in range(1, n + 1): touch('touchMove', [(x + (u - x) * k / n, y + (v - y) * k / n) for (x, y), (u, v) in zip(a, b)])
        touch('touchEnd', []); g.wait_for_timeout(30)
    def tap2(x, y):
        for _ in range(2): touch('touchStart', [(x, y)]); touch('touchEnd', [])
        g.wait_for_timeout(60)
    S = lambda: g.evaluate('LAB.adjust.state()'); V = lambda: g.evaluate('LAB.adjust.viewState()'); show = lambda: g.evaluate("(({ mode, zoom, turn, position }) => ({ mode, zoom, turn, position }))(LAB.state.show)")
    under = "a => { const s = document.querySelector(a[0]), i = s.querySelector('img'), b = s.getBoundingClientRect(), d = LAB.adjust[a[1]](), p = LAB.frames.place(i.naturalWidth, i.naturalHeight, s.clientWidth, s.clientHeight, d); return [(a[2] - b.x - s.clientLeft - p.x) / p.width, (a[3] - b.y - s.clientTop - p.y) / p.height]; }"
    g.evaluate('LAB.steps.fit()'); g.evaluate("document.querySelector('[data-act=adjust]').scrollIntoView({ block: 'center' })"); before = show(); g.click('[data-act=adjust]'); g.wait_for_selector('#adjust[open]'); g.wait_for_timeout(80)
    b = g.evaluate("(() => { const r = document.querySelector('.adj-stage').getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()"); x, y = b[0] + b[2] / 2, b[1] + b[3] / 2
    C.check('The screen and every button fit on an iPhone without scrolling', g.evaluate("(() => { const d = document.getElementById('adjust'); return d.scrollHeight <= d.clientHeight + 1 && d.scrollWidth <= d.clientWidth && [...d.querySelectorAll('button')].every(b => { const r = b.getBoundingClientRect(); return r.height >= 44 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }); })()"))
    C.check('It starts as the photograph is shown now: the whole of it', S() == {'zoom': 0, 'turn': 0, 'position': [0.5, 0.5]}, S())
    move([(x - 15, y), (x + 15, y)], [(x - 75, y), (x + 75, y)]); z1 = S()['zoom']; C.check('Two fingers moving apart zoom in', z1 > 1, S())
    a = (x + 20, y - 40); w0 = g.evaluate(under, ['.adj-stage', 'state', *a]); move([a, (a[0] + 30, a[1])], [a, (a[0] + 60, a[1])]); w1 = g.evaluate(under, ['.adj-stage', 'state', *a]); C.check('The spot under a resting finger stays under it while zooming', near(w0[0], w1[0]) and near(w0[1], w1[1]), (w0, w1))
    w0 = g.evaluate(under, ['.adj-stage', 'state', x, y]); move([(x, y)], [(x + 30, y + 12)]); w1 = g.evaluate(under, ['.adj-stage', 'state', x + 30, y + 12]); C.check('One finger drags the photograph, and it follows exactly', near(w0[0], w1[0]) and near(w0[1], w1[1]), (w0, w1))
    move([(x, y)], [(x + 900, y + 900)]); C.check('Dragging too far stops at the edge of the photograph', S()['position'] == [0, 0], S())
    move([(x, y)], [(x - 50, y - 30)]); s0 = S(); g.click('[data-adj=right90]'); s1 = S(); C.check('Turning keeps the same part of the photograph in view', s1['turn'] == 1 and near(s1['position'][0], 1 - s0['position'][1]) and near(s1['position'][1], s0['position'][0]) and s1['zoom'] == s0['zoom'], (s0, s1)); g.click('[data-adj=left90]'); C.check('Turning the other way goes back', S()['turn'] == 0 and all(near(u, v, 1e-6) for u, v in zip(S()['position'], s0['position'])), S())
    g.screenshot(path=str(work / 'adjust.png')); small = g.evaluate("[...document.querySelectorAll('.adj-side .art')].map(e => { const i = e.querySelector('img').style; return [e.clientWidth, e.clientHeight, parseFloat(i.width) > e.clientWidth || parseFloat(i.height) > e.clientHeight]; })"); C.check('Live previews of the list and the detail screen, at their real sizes, change along', small == [[56, 116, True], [110, 176, True]], small)
    tap2(x, y); C.check('A double tap shows the whole photograph again', S()['zoom'] == 0, S()); tap2(x, y); C.check('A second double tap fills the frame', S()['zoom'] == 1, S())
    for n, k, t_ in (('in', 'zoom', lambda o, v: v > o), ('out', 'zoom', lambda o, v: v < o)): o = S()[k]; g.click('[data-adj=%s]' % n); C.check('Button: zoom ' + n, t_(o, S()[k]), (o, S()))
    g.click('[data-adj=in]'); g.click('[data-adj=in]'); o = S()['position']; g.click('[data-adj=left]'); C.check('Button: move', S()['position'] != o, S()); g.focus('.adj-stage'); o = S(); g.keyboard.press('ArrowUp'); g.keyboard.press('+'); g.keyboard.press('r'); C.check('The same with keys', S()['zoom'] > o['zoom'] and S()['turn'] == 1, S())
    g.evaluate("(() => { const z = document.getElementById('adj-zoom'); z.value = 300; z.dispatchEvent(new Event('input')); })()"); C.check('The zoom slider', S()['zoom'] == 3, S())
    g.click('[data-adj=cancel]'); C.check('Cancel changes nothing', show() == before and not g.evaluate("document.getElementById('adjust').open"), show())
    g.click('[data-act=adjust]'); g.wait_for_selector('#adjust[open]'); g.click('[data-adj=fill]'); move([(x - 15, y - 60), (x + 15, y - 60)], [(x - 50, y - 60), (x + 50, y - 60)]); want = S(); g.click('[data-adj=save]'); g.wait_for_timeout(200); got = show(); C.check('Save keeps exactly what was shown', near(got['zoom'], want['zoom'], 0.001) and got['mode'] == 'fill' and not g.evaluate("document.body.classList.contains('still')"), (want, got))
    g.evaluate("document.querySelector('.in-list').scrollIntoView({ block: 'center' })"); g.screenshot(path=str(work / 'frames.png')); g.click('.in-list'); g.wait_for_selector('#viewer[open]'); g.wait_for_timeout(60)
    C.check('A small picture zoomed in on a label opens as the whole photograph, as it was taken', V() == {'zoom': 0, 'turn': 0, 'position': [0.5, 0.5]} and g.evaluate("document.getElementById('viewer').dataset.whole") == 'yes', V()); g.screenshot(path=str(work / 'viewer.png'))
    move([(185, 380), (215, 380)], [(120, 380), (280, 380)]); C.check('Full screen: two fingers zoom in', V()['zoom'] > 0.5, V()); tap2(200, 380); C.check('Full screen: a double tap shows it all again', V()['zoom'] == 0, V()); g.click('[data-view=turn]'); C.check('Full screen: turning is possible', V()['turn'] == 1); g.click('[data-view=close]')
    C.check('Nothing done in full screen is kept', show() == got and not g.evaluate("document.getElementById('viewer').open"), show()); g.click('.in-detail'); g.wait_for_selector('#viewer[open]'); C.check('The next opening starts with the whole photograph again', V()['turn'] == 0 and V()['zoom'] == 0); g.keyboard.press('Escape'); g.wait_for_timeout(50); C.check('The page scrolls again after closing', not g.evaluate("document.body.classList.contains('still')"))
    C.check('No errors on the way', not errs, errs); ctx.close()
    ctx = p.chromium.launch_persistent_context(str(work / 'adjust-mac'), executable_path=CHROME, args=['--no-sandbox'], viewport={'width': 1280, 'height': 800}); g = ctx.pages[0]; g.goto(url); ready(g); g.evaluate('LAB.steps.fill()'); g.click('[data-act=adjust]'); g.wait_for_selector('#adjust[open]'); g.wait_for_timeout(80)
    b = g.evaluate("(() => { const r = document.querySelector('.adj-stage').getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()"); x, y = b[0] + b[2] / 2, b[1] + b[3] / 2; o = S(); g.mouse.move(x, y); g.mouse.down(); g.mouse.move(x - 40, y, steps=5); g.mouse.up(); C.check('Computer: dragging with the mouse', S()['position'][0] > o['position'][0], S())
    o = S(); g.evaluate("a => document.querySelector('.adj-stage').dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: -60, clientX: a[0], clientY: a[1], cancelable: true }))", [x, y]); C.check('Computer: pinching on the trackpad', S()['zoom'] > o['zoom'], S()); C.check('Computer: everything fits in the window', g.evaluate("(() => { const d = document.getElementById('adjust'); return d.scrollHeight <= d.clientHeight + 1; })()")); ctx.close()


def picture_checks(C, pg):
    """Colours, and nothing left in a finished picture. A wide-colour (Display P3) photograph is made here, with a known colour in it."""
    import base64, io, struct
    from PIL import Image, ImageCms
    C.group('Finished pictures: colours, and nothing else inside'); icc = bytearray(ImageCms.ImageCmsProfile(ImageCms.createProfile('sRGB')).tobytes()); s15 = lambda v: struct.pack('>i', round(v * 65536))
    for k in range(struct.unpack('>I', icc[128:132])[0]):
        sig, off = bytes(icc[132 + k * 12:136 + k * 12]), struct.unpack('>I', icc[136 + k * 12:140 + k * 12])[0]; v = {b'rXYZ': (.51512, .2412, -.00105), b'gXYZ': (.29198, .69225, .04189), b'bXYZ': (.1571, .06657, .78407)}.get(sig)
        if v: icc[off + 8:off + 20] = b''.join(map(s15, v))
    for name, colour in (('cigar wrapper', (122, 74, 44)), ('whisky', (190, 110, 40)), ('red label', (150, 40, 40)), ('grey', (128, 128, 128))):
        im = Image.new('RGB', (3000, 2250), colour); f = io.BytesIO(); ex = Image.Exif(); ex[271] = 'Maker'; ex[274] = 6; gps = ex.get_ifd(0x8825); gps[1] = 'N'; gps[2] = (43.0, 39.0, 0.0); im.save(f, 'JPEG', quality=95, icc_profile=bytes(icc), exif=ex, comment=b'a comment')
        want = ImageCms.profileToProfile(Image.new('RGB', (1, 1), colour), ImageCms.ImageCmsProfile(io.BytesIO(bytes(icc))), ImageCms.createProfile('sRGB'), renderingIntent=1).getpixel((0, 0))
        r = pg.evaluate("""async (s) => { const b = Uint8Array.from(atob(s), c => c.charCodeAt(0)), o = await LAB.imaging.process(new File([b], 'x.jpg', { type: 'image/jpeg' }), 'photo library'), u = new Uint8Array(await o.image.arrayBuffer()); let t = ''; for (let i = 0; i < u.length; i += 8192) t += String.fromCharCode(...u.subarray(i, i + 8192)); return { rep: o.report, out: btoa(t), dirty: await LAB.util.auditJpeg(new Blob([b])) }; }""", base64.b64encode(f.getvalue()).decode())
        o = Image.open(io.BytesIO(base64.b64decode(r['out']))); got = o.convert('RGB').getpixel((o.width // 2, o.height // 2)); rep = r['rep']
        C.check('%s: the colour is right after converting from wide colour (expected %s)' % (name, want), max(abs(x - y) for x, y in zip(got, want)) <= 3, got); C.check('%s: location, camera data and comment gone; standard colour profile; upright' % name, rep['input']['hasGps'] and rep['nothingButThePicture'] and rep['locationRemoved'] and ImageCms.getProfileDescription(ImageCms.ImageCmsProfile(io.BytesIO(o.info['icc_profile']))).strip() == 'sRGB built-in' and not o.getexif() and 'comment' not in o.info and o.size == (1536, 2048), (rep, o.size))
    C.check('The independent check does notice camera data, a comment and another colour profile', not r['dirty']['clean'] and len(r['dirty']['extra']) >= 3, r['dirty'])


def new_checks(C, p, work, url, pg, packages):
    """Identity rules, Fit or Fill, package import and two-device conflicts."""
    V = json.loads((ROOT / 'tests/identity-comparison-vectors.json').read_text())
    C.group('Identity comparison: the lab gives the agreed answer to every shared example')
    bad = pg.evaluate("""V => V.values.filter(x => LAB.identity.sameValue(x.field, x.a, x.b) !== x.same).concat(V.names.filter(x => { const r = LAB.identity.compareName(x.a, x.b); return (r === 'same' || r === 'spelling' ? r : 'different') !== x.expect; }), V.products.filter(x => LAB.identity.compare(x.collection, x.then, x.now).outcome !== x.outcome))""", V)
    C.check('All %d shared examples (sizes, vintages, volumes, batches, releases, names, whole products)' % sum(len(V[k]) for k in ('values', 'names', 'products')), not bad, bad[:3])
    C.check('6⅛ × 52 and 6⅛ x 52 are the same size', pg.evaluate("LAB.identity.sameValue('Size', '6⅛ × 52', '6⅛ x 52')")); C.check('Batch 1-23 and Batch 12-3 are different', not pg.evaluate("LAB.identity.sameValue('Batch Number', 'Batch 1-23', 'Batch 12-3')") and pg.evaluate("LAB.identity.compareName('Batch 1-23', 'Batch 12-3')") not in ('same', 'spelling'))

    C.group('Fit or Fill: what is on the screen is exactly what is calculated')
    fctx = p.chromium.launch_persistent_context(str(work / 'frames'), executable_path=CHROME, args=['--no-sandbox'], viewport={'width': 390, 'height': 844}); fp = fctx.pages[0]; fp.goto(url); ready(fp)      # its own browser: taking pictures slows the encoder for the rest of a session
    for w, h, col, name in ((2048, 1536, 'cigars', 'landscape group of cigars'), (1536, 2048, 'cigars', 'portrait cigar'), (1280, 2048, 'wine', 'bottle'), (2048, 1365, 'liquor', 'box')):
        for mode, px, py in (('fit', .5, .5), ('fill', .5, .5), ('fill', 0, 1), ('fit', .2, .9)):
            ok, d = frames_match(fp, w, h, col, mode, px, py); C.check('%s, %s at %g, %g: list and detail frames match pixel by pixel' % (name, mode, px, py), ok, d)
    for w, h, col, more, mode, px, py in ((2048, 1536, 'cigars', {'turn': 1}, 'fill', .5, .5), (2048, 1536, 'cigars', {'turn': 3}, 'fit', .5, .5), (2048, 1536, 'cigars', {'zoom': 3.2}, 'fill', .31, .2), (1280, 2048, 'wine', {'zoom': 2, 'turn': 2}, 'fill', .5, .8), (2048, 1536, 'liquor', {'zoom': .5, 'turn': 1}, 'fit', .2, .7), (1536, 2048, 'cigars', {'zoom': 5, 'turn': 3}, 'fill', 1, 0)):
        ok, d = frames_match(fp, w, h, col, mode, px, py, more); C.check('%d x %d in %s, %s %s: list and detail frames match pixel by pixel' % (w, h, col, mode, more), ok, d)
    fctx.close()
    adjust_checks(C, p, work, url); picture_checks(C, pg)
    C.check('Fit never cuts anything off, whatever the shape', pg.evaluate("[[4000,500],[500,4000],[2048,1536],[1280,2048],[1,1]].every(d => ['wine','liquor','cigars'].every(c => ['list','listSmall','detail','detailSmall'].every(w => LAB.frames.place(d[0], d[1], ...LAB.frames.size(w, c), { mode: 'fit', position: [0.3, 0.9] }).whole)))"))
    C.check('Zoom and turn can never leave the photograph outside its frame', pg.evaluate("""() => { for (let i = 0; i < 20000; i++) { const R = Math.random, iw = 200 + R() * 4000, ih = 200 + R() * 4000, [fw, fh] = LAB.frames.size(['list', 'detail'][i % 2], ['wine', 'cigars'][i % 3 % 2]), p = LAB.frames.place(iw, ih, fw, fh, { mode: 'fit', zoom: R() * 6, turn: i % 4, position: [R(), R()] }), e = 1e-6;
      for (const [x, w, f] of [[p.x, p.width, fw], [p.y, p.height, fh]]) if (w >= f ? x > e || x + w < f - e : x < -e || x + w > f + e) return false; } return true; }"""))
    C.check('Impossible zooms and positions are brought back into range', pg.evaluate("""() => { return LAB.versions.display({ mode: 'fill', zoom: 99, position: [3, -1] }).zoom === 6; }"""))
    C.check('A record without zoom or turn is written exactly as before, so older backups keep their fingerprints', pg.evaluate("JSON.stringify([LAB.versions.display({ mode: 'fill', position: [0.5, 0.4] }), LAB.versions.display({ mode: 'fit', position: [0.5, 0.5], zoom: 0, turn: 0 }), LAB.versions.display({ mode: 'fit', position: [0.123456, 2], zoom: 3, turn: 5 })])") == '[{"mode":"fill","position":[0.5,0.4]},{"mode":"fit","position":[0.5,0.5]},{"mode":"fill","position":[0.123,1],"zoom":3,"turn":1}]')

    pg.evaluate('LAB.db.eraseAll()')
    for step, group in (('display-check', 'Fit or Fill and position survive a new workbook, backup, erase, restore and a database upgrade'), ('import-checks', 'Photograph package import (the same checks the phone runs)'), ('conflict-checks', 'The same photograph changed on two devices (both played on one, as the phone runs it)')):
        C.group(group); n = len(results(pg)); ok = pg.evaluate("s => LAB.steps[s]()", step)
        for r in results(pg)[n:]:
            if r['outcome'] in ('pass', 'fail'): C.check(r['test'] + ' ' + r['title'], r['outcome'] == 'pass', r['details'])
        C.check('All of them together', ok)

    C.group('A new backup that is abandoned or fails takes nothing away from the earlier one')
    r = pg.evaluate("""async () => { const D = LAB.db, A = LAB.archive, D0 = async () => { const s = await A.status(); return [s.photographs - s.awaitingBackup, s.awaitingBackup, JSON.stringify(s.lastVerified)]; }, copy = async () => { const f = []; for (const x of A.prepared.files) f.push(new File([await x.arrayBuffer()], x.name)); return f; };
      await D.eraseAll(); await LAB.steps.generate(20, true); await A.prepare({}); const first = await copy(); await A.verify(first, { mark: true }); const full = await D0(); const one = (await D.all('photos')).find(r => r.state === 'attached'); await LAB.library.setDisplay(one.photoId, 'fill', [0.2, 0.3], { zoom: 2.5, turn: 1 }); const before = await D0();
      await A.prepare({}); const prepared = await D0(); const second = await copy(), b = new Uint8Array(await second[0].arrayBuffer()), cut = new File([b.slice(0, b.length * 0.6)], second[0].name); let bad; try { bad = await A.verify([cut], { mark: true }); } catch (e) { bad = { ok: false }; } const afterDamaged = await D0();
      const real = navigator.share; navigator.share = async () => { throw Object.assign(new Error('closed'), { name: 'AbortError' }); }; try { await LAB.steps.share(); } finally { if (real) navigator.share = real; else delete navigator.share; } const afterAbandoned = await D0(); A.prepared = null; await A.verify(first, { mark: true }); const stillGood = await D0(); await A.verify(second, { mark: true }); return { full, before, prepared, afterDamaged, afterAbandoned, stillGood, damagedAccepted: !!(bad && bad.ok), end: await D0() }; }""")
    C.check('Changing one photograph leaves every other one covered', r['full'][1] == 0 and r['before'][1] == 1 and r['before'][0] == r['full'][0] - 1, r)
    C.check('Preparing a new backup, abandoning it in the share sheet, or finding it damaged changes neither the coverage nor the last verified backup', r['prepared'] == r['before'] and r['afterDamaged'] == r['before'] and r['afterAbandoned'] == r['before'] and not r['damagedAccepted'], r)
    C.check('The earlier backup still verifies and covers the unchanged photographs; the new one, once verified, covers all', r['stillGood'][:2] == r['before'][:2] and r['end'][1] == 0, r)

    C.group('Database connections')
    ok = pg.evaluate("""async () => { LAB.db.close(); const c = await Promise.all([1, 2, 3, 4].map(() => LAB.db.open())); const r = await LAB.db.simulateUpgrade(); return c.every(x => x === c[0]) && r.to === r.from + 1; }""")
    C.check('Several parts opening the database at once share one connection, and a later upgrade is not blocked', ok)

    C.group('A browser that never answers')
    ok = pg.evaluate("""async () => { const real = HTMLCanvasElement.prototype.toBlob, U = LAB.util, lim = U.ENCODE_LIMIT, was = U.encodeFallbacks; U.encodeDirect = false; U.ENCODE_LIMIT = 150; HTMLCanvasElement.prototype.toBlob = function () {}; try { await LAB.db.eraseAll(); const f = await LAB.synthpkg.trial(null, 'lab-silent'), R = await LAB.importer.read(f), d = await LAB.importer.apply(R, await LAB.importer.plan(R)), i = await LAB.archive.integrity(true); return d.added === 19 && i.ok && U.encodeFallbacks > was; } finally { HTMLCanvasElement.prototype.toBlob = real; U.ENCODE_LIMIT = lim; U.encodeDirect = false; await LAB.db.eraseAll(); } }""")
    C.check('An import completes even when the image encoder never replies (another way of encoding is used)', ok)

    C.group('Package import through the real file picker, including a real interruption')
    count = lambda t: len([r for r in results(pg) if r['test'] == t])
    pg.select_option('#pkg-size', 'trial'); pg.evaluate("LAB.steps['pkg-make']()")
    with pg.expect_download() as dl: pg.evaluate("LAB.steps['pkg-download']()")
    pk = work / 'trial.zip'; dl.value.save_as(pk); n = count('T91'); pg.set_input_files('#pkg-file', str(pk)); until(pg, "LAB.state.results.filter(r => r.test === 'T91').length > %d" % n)
    C.check('Choosing a package shows the preview and changes nothing', pg.is_visible('#pkg-go') and 'To be added and shown' in pg.inner_text('#pkg-preview') and pg.evaluate("LAB.db.count('photos')") == 0)
    pg.click('#pkg-go'); until(pg, "LAB.state.results.some(r => r.test === 'T92' && r.title === 'Import')"); C.check('Confirming imports it', last(pg, 'T92')['outcome'] == 'pass' and pg.evaluate("LAB.db.count('photos')") == 19, last(pg, 'T92')['details'])
    pg.evaluate('LAB.db.eraseAll()'); pg.select_option('#pkg-size', '50'); pg.evaluate("LAB.steps['pkg-make']()")
    with pg.expect_download() as dl: pg.evaluate("LAB.steps['pkg-download']()")
    pk50 = work / 'p50.zip'; dl.value.save_as(pk50); n = count('T91'); pg.set_input_files('#pkg-file', str(pk50)); until(pg, "LAB.state.results.filter(r => r.test === 'T91').length > %d" % n, 120000); entries = last(pg, 'T91')['details']['entries']
    pg.evaluate("() => { LAB.steps['pkg-import'](); }"); until(pg, "LAB.db.count('photos').then(n => n >= 5)"); pg.reload(); ready(pg); part = pg.evaluate("LAB.db.count('photos')")
    C.check('The page was really closed part-way (%d of %d stored)' % (part, entries), 0 < part < entries); C.check('The next launch says an import was interrupted, and what was stored is intact', last(pg, 'T61') is not None and pg.evaluate('LAB.archive.integrity(true).then(r => r.ok)'))
    n = count('T91'); pg.set_input_files('#pkg-file', str(pk50)); until(pg, "LAB.state.results.filter(r => r.test === 'T91').length > %d" % n, 120000); pg.evaluate("LAB.steps['pkg-import']()"); c1 = pg.evaluate("LAB.archive.fingerprint().then(f => f.code)"); n1 = pg.evaluate("LAB.db.count('photos')")
    pg.evaluate('LAB.db.eraseAll()'); n = count('T91'); pg.set_input_files('#pkg-file', str(pk50)); until(pg, "LAB.state.results.filter(r => r.test === 'T91').length > %d" % n, 120000); pg.evaluate("LAB.steps['pkg-import']()")
    C.check('Importing the same package again finishes it, exactly as if it had never stopped', n1 == entries and c1 == pg.evaluate("LAB.archive.fingerprint().then(f => f.code)"), [n1, entries])
    pg.evaluate('LAB.db.eraseAll()')

    if packages and (packages / 'expected.json').exists():
        C.group('The lab and the Python checker give the same outcome for the same packages'); exp = json.loads((packages / 'expected.json').read_text()); wrong = []
        pg.evaluate("() => { const i = document.createElement('input'); i.type = 'file'; i.id = 'any'; document.body.append(i); }")
        for name, want in exp.items():
            pg.set_input_files('#any', str(packages / (name + '.zip')))
            got = pg.evaluate("""async () => { const R = await LAB.importer.read(document.getElementById('any').files[0]); if (R.fatal.length) return { refused: true, entries: [] }; const pl = await LAB.importer.plan(R), o = R.entries.map(() => 'not imported'); for (const a of pl.actions) o[a.n - 1] = a.do === 'attach' ? 'attach' : a.do; return { refused: false, entries: o }; }""")
            if got['refused'] != want['refused'] or [('unmatched' if x == 'skip-here' else x) for x in got['entries']] != want['entries']: wrong.append((name, [(i + 1, g, w) for i, (g, w) in enumerate(zip(got['entries'], want['entries'])) if g != w] or (got['refused'], want['refused'])))
        C.check('%d packages, sound and broken: refused, shown, held, unmatched or not imported alike' % len(exp), not wrong, wrong[:4])

    C.group('Two separate installations exchanging real backup files')
    other = p.chromium.launch_persistent_context(str(work / 'mac'), executable_path=CHROME, args=['--no-sandbox'], accept_downloads=True); mac = other.pages[0]; mac.on('dialog', lambda d: d.accept()); mac.goto(url); ready(mac)
    def save(page, name):
        page.evaluate("LAB.steps.prepare('blob', 0)")
        with page.expect_download() as dl: page.evaluate('LAB.steps.download()')
        f = work / name; dl.value.save_as(f); return str(f)
    def feed(page, control, f, test):
        n = len([r for r in results(page) if r['test'] == test]); page.set_input_files(control, f); until(page, "LAB.state.results.filter(r => r.test === '%s').length > %d" % (test, n), 120000); return last(page, test)
    code = lambda page: page.evaluate("LAB.archive.fingerprint().then(f => f.code)")
    pg.evaluate('LAB.steps.generate(8)'); feed(mac, '#restore-files', save(pg, 'phone1.zip'), 'T41'); C.check('The second installation starts with an identical library', code(mac) == code(pg))
    pid = pg.evaluate("LAB.db.all('photos').then(a => a.filter(r => r.state === 'attached')[0].photoId)"); pg.evaluate("id => LAB.library.setDisplay(id, 'fill', [0.1, 0.5])", pid); mac.evaluate("id => LAB.library.setDisplay(id, 'fill', [0.9, 0.5])", pid)
    ra, rb = (x.evaluate("id => LAB.db.get('photos', id).then(r => ({ rev: r.rev, hash: r.contentHash, v: r.versionId }))", pid) for x in (pg, mac)); C.check('Both now hold the same revision number and image, with different positions', ra['rev'] == rb['rev'] and ra['hash'] == rb['hash'] and ra['v'] != rb['v'], [ra, rb])
    f = save(pg, 'phone2.zip'); v = feed(mac, '#verify-files', f, 'T22'); C.check('Verifying the phone’s backup on the Mac does not mark the Mac’s version as backed up', v['details']['comparedWithThisDevice']['changedOnBoth'] == 1 and not mac.evaluate("id => LAB.db.get('photos', id).then(r => LAB.archive.covered(r))", pid), v['details'])
    feed(mac, '#restore-files', f, 'T41'); C.check('Restoring it lists the conflict, leaves the Mac’s version alone and shows both for a decision', mac.evaluate("id => LAB.db.get('photos', id).then(r => r.versionId)", pid) == rb['v'] and mac.locator('.conflict').count() == 1 and 'Fit or Fill, zoom, turn and position' in mac.inner_text('.conflict'))
    mac.click('.conflict [data-choice="other"]'); until(mac, "LAB.db.all('conflicts').then(c => c.every(x => x.status === 'decided'))"); C.check('Choosing the other version applies it', mac.evaluate("id => LAB.db.get('photos', id).then(r => r.display.position[0])", pid) == 0.1)
    only = mac.evaluate("id => LAB.db.all('photos').then(a => a.filter(r => r.state === 'attached' && r.photoId !== id)[0].photoId)", pid); mac.evaluate("id => LAB.library.setDisplay(id, 'fill', [0.25, 0.75])", only)
    f = save(mac, 'mac2.zip'); r = feed(pg, '#restore-files', f, 'T41'); C.check('A photograph changed only on the Mac is brought over, after asking', pg.evaluate("id => LAB.db.get('photos', id).then(r => r.display.position[1])", only) == 0.75 and code(pg) == code(mac)); C.check('The phone is not asked again', pg.evaluate("LAB.db.count('conflicts')") == 0 and not r['details'].get('changedOnBothKeptForReview'), r['details'])
    pg.evaluate("LAB.steps['change-one']()"); mac.evaluate("LAB.steps['change-one']()"); feed(mac, '#restore-files', save(pg, 'phone3.zip'), 'T41'); C.check('The button for the real two-device test produces one conflict to decide', mac.evaluate("LAB.db.all('conflicts').then(c => c.filter(x => x.status === 'open').length)") == 1)
    other.close(); pg.evaluate('LAB.db.eraseAll()')


def webkit_run(C):
    from selenium import webdriver
    from selenium.webdriver.webkitgtk.options import Options
    from selenium.webdriver.webkitgtk.service import Service
    with Server(ROOT) as url:
        o = Options(); o.add_argument('--automation')
        d = webdriver.WebKitGTK(options=o, service=Service('/usr/bin/WebKitWebDriver')); d.set_script_timeout(600)
        try:
            C.group('WebKit engine on a computer (the engine family Safari uses; not an iPhone result)')
            d.get(url); end = time.time() + 20
            while time.time() < end and not d.execute_script('return !!(window.LAB && LAB.ready)'): time.sleep(0.2)
            C.check('The lab starts', d.execute_script('return !!(window.LAB && LAB.ready)')); C.note('Browser', d.execute_script('return navigator.userAgent'))
            def run(js, limit):
                d.execute_script("window.__r = undefined; (" + js + ").then(v => window.__r = { v: v }, e => window.__r = { e: String((e && e.message) || e) });"); end = time.time() + limit
                while time.time() < end:
                    r = d.execute_script('return window.__r')
                    if r is not None: return r.get('v') if 'v' in r else {'error': r['e']}
                    time.sleep(0.5)
                return {'error': 'no answer within %d s' % limit}
            ok = run('LAB.steps.quick()', 240); rows = d.execute_script('return LAB.state.results')
            q = [r for r in rows if r['test'] == 'Q99']; C.check('Quick automatic checks all pass', ok is True, q[-1]['details'] if q else ok)
            if q: C.note('Quick checks', q[-1]['title'])
            for r in rows:
                if r['test'] in ('T10', 'T20', 'T23', 'T25', 'T30', 'T31', 'T32', 'T40', 'T42', 'T43', 'T44'):
                    if r['outcome'] == 'info': C.note(r['test'] + ' ' + r['title'], r['details'])
                    else: C.check(r['test'] + ' ' + r['title'], r['outcome'] == 'pass', r['details'])
            for step in ('display-check', 'import-checks', 'conflict-checks'):
                d.execute_script('LAB.__n = LAB.state.results.length'); run('LAB.db.eraseAll()', 60); ok = run("LAB.steps['%s']()" % step, 300); C.check('%s: all pass' % step, ok is True, ok)
                for r in d.execute_script('return LAB.state.results.slice(LAB.__n)'):
                    if r['outcome'] in ('pass', 'fail'): C.check(r['test'] + ' ' + r['title'], r['outcome'] == 'pass', r['details'])
            V = json.loads((ROOT / 'tests/identity-comparison-vectors.json').read_text()); bad = d.execute_script("const V = arguments[0]; return V.values.filter(x => LAB.identity.sameValue(x.field, x.a, x.b) !== x.same).concat(V.names.filter(x => { const r = LAB.identity.compareName(x.a, x.b); return (r === 'same' || r === 'spelling' ? r : 'different') !== x.expect; }), V.products.filter(x => LAB.identity.compare(x.collection, x.then, x.now).outcome !== x.outcome))", V); C.check('Identity comparison: every shared example gives the agreed answer', not bad, bad[:3])
            C.note('How image files are kept in this browser', d.execute_script('return LAB.db.storeAs + (LAB.db.fellBack ? " — files refused: " + LAB.db.fellBack : "")'))
            e = run('(' + EXIF_JPEG + ')()', 60)
            C.check('Camera data and location removed from a processed picture', e.get('inputHasGps') and e.get('report', {}).get('locationRemoved'), e)
            rp = run('(' + BIG_PNG + ')([4000, 3000])', 120)
            C.check('12-megapixel picture reduced to 2,048 pixels', rp.get('decoded') and max(rp.get('outputWidth', 0), rp.get('outputHeight', 0)) == 2048, rp)
        finally: d.quit()


if __name__ == '__main__':
    ap = argparse.ArgumentParser(); ap.add_argument('--sizes', default='100'); ap.add_argument('--webkit', action='store_true'); ap.add_argument('--keep', action='store_true'); ap.add_argument('--json'); ap.add_argument('--packages', help='folder of test packages written by the checker tests'); ap.add_argument('--import-sizes', default=''); a = ap.parse_args()
    C = Checks()
    if a.webkit: webkit_run(C)
    else: chrome_run(C, [int(x) for x in a.sizes.split(',') if x.strip()], a.keep, pathlib.Path(a.packages) if a.packages else None, [int(x) for x in a.import_sizes.split(',') if x.strip()])
    ok = C.summary()
    if a.json: pathlib.Path(a.json).write_text(json.dumps(C.rows, indent=1))
    sys.exit(0 if ok else 1)
