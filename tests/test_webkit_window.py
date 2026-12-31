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
print('\n%d of %d checks passed' % (sum(rows), len(rows))); sys.exit(0 if all(rows) else 1)
