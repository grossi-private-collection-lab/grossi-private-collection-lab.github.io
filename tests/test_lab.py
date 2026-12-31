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
    def __init__(self, folder, port): self.folder, self.port = folder, port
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


def chrome_run(C, sizes, keep):
    from playwright.sync_api import sync_playwright
    work = pathlib.Path(tempfile.mkdtemp(prefix='lab-test-')); site = work / 'site'; shutil.copytree(ROOT, site, ignore=shutil.ignore_patterns('tests', '__pycache__', '.git'))
    with Server(site, 8821) as url, sync_playwright() as p:
        # a real profile on disk, so the browser offers real storage space (a private window offers very little)
        ctx = p.chromium.launch_persistent_context(str(work / 'profile'), executable_path=CHROME, args=['--no-sandbox'], viewport={'width': 390, 'height': 844}, accept_downloads=True); b = ctx
        pg = ctx.pages[0] if ctx.pages else ctx.new_page(); errs = []; reqs = []
        pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
        pg.on('request', lambda r: reqs.append(r.url)); pg.on('dialog', lambda d: d.accept())

        C.group('The lab opens and is clearly separate from the real app')
        pg.goto(url); C.check('The lab starts', ready(pg))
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
        C.check('Order, primary flag, state, revision and identity snapshot are in the index', all(k in ix['photos'][0] for k in ('order', 'primary', 'state', 'rev', 'identityAtCapture', 'photoId', 'edit')))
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

        C.group('Offline support and updates')
        until(pg, "navigator.serviceWorker.ready.then(() => true)", timeout=20000); time.sleep(1.0)
        cached = pg.evaluate("caches.keys().then(async ks => [ks, (await (await caches.open(ks[0])).keys()).length])")
        C.check('The lab keeps its own offline cache', len(cached[0]) == 1 and cached[0][0].startswith('grossi-lab-') and cached[1] == 17, cached)
        code = pg.evaluate("LAB.archive.fingerprint().then(f => f.code)"); ctx.set_offline(True); pg.reload(); ok = ready(pg)
        C.check('Opens with no connection, with its data', ok and pg.evaluate("LAB.archive.fingerprint().then(f => f.code)") == code); ctx.set_offline(False)
        for f in ('sw.js', 'js/util.js'): (site / f).write_text((site / f).read_text().replace("'4A.1.0'", "'4A.1.1'"))
        pg.reload(); ready(pg)
        try: pg.evaluate("LAB.steps.update()")
        except Exception: pass
        time.sleep(3); ready(pg); until(pg, "LAB.BUILD === '4A.1.1'", 20000)
        r = last(pg, 'T80'); C.check('After an app update the stored library is unchanged', pg.evaluate('LAB.BUILD') == '4A.1.1' and r and r['outcome'] == 'pass', r)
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
        b.close()
    if not keep: shutil.rmtree(work, ignore_errors=True)


def webkit_run(C):
    from selenium import webdriver
    from selenium.webdriver.webkitgtk.options import Options
    from selenium.webdriver.webkitgtk.service import Service
    with Server(ROOT, 8822) as url:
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
            C.note('How image files are kept in this browser', d.execute_script('return LAB.db.storeAs + (LAB.db.fellBack ? " — files refused: " + LAB.db.fellBack : "")'))
            e = run('(' + EXIF_JPEG + ')()', 60)
            C.check('Camera data and location removed from a processed picture', e.get('inputHasGps') and e.get('report', {}).get('locationRemoved'), e)
            rp = run('(' + BIG_PNG + ')([4000, 3000])', 120)
            C.check('12-megapixel picture reduced to 2,048 pixels', rp.get('decoded') and max(rp.get('outputWidth', 0), rp.get('outputHeight', 0)) == 2048, rp)
        finally: d.quit()


if __name__ == '__main__':
    ap = argparse.ArgumentParser(); ap.add_argument('--sizes', default='100'); ap.add_argument('--webkit', action='store_true'); ap.add_argument('--keep', action='store_true'); ap.add_argument('--json'); a = ap.parse_args()
    C = Checks()
    if a.webkit: webkit_run(C)
    else: chrome_run(C, [int(x) for x in a.sizes.split(',') if x.strip()], a.keep)
    ok = C.summary()
    if a.json: pathlib.Path(a.json).write_text(json.dumps(C.rows, indent=1))
    sys.exit(0 if ok else 1)
