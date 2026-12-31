/* Identity comparison rules, version 2: is this still the same product?
   The same rules exist in the package checker (grossi_import_check.py). Both are held to one shared list of examples
   (tests/identity-comparison-vectors.json); a change to either must keep every example passing in both.

   Text is never compared after deleting what separates its parts. It is broken into words and numbers first, so
   "Batch 1-23" (1, 23) and "Batch 12-3" (12, 3) stay different, and "6⅛" is read as 6 1/8 and never as 618. */
(function (root) {
  'use strict';
  const N = {}; if (root.LAB) root.LAB.identity = N; if (typeof module !== 'undefined') module.exports = N;
  N.RULES_VERSION = 2;
  N.FIELDS = {
    wine: ['Producer', 'Wine', 'Vintage', 'Bottle Size mL'],
    liquor: ['Brand', 'Product', 'Size mL', 'Age Statement', 'Release or Edition', 'Distillation Year', 'Bottling Year', 'Batch Number', 'Cask Number', 'Collector Set', 'Bottles per Set'],
    cigars: ['Brand', 'Cigar', 'Vitola', 'Size', 'Length in', 'Ring Gauge', 'Wrapper'],
  };
  N.NAME_FIELDS = 2;
  N.DESIGNATIONS = new Set(`riserva reserva reserve gran grande grand classico superiore cru premier vieilles vignes cuvee brut sec secco demi rose rosado rosato blanc blanco
bianco white rouge rosso red tinto noir nero black gris grigio dry sweet dolce extra late harvest vendange tardive icewine eiswein cask strength barrel proof single small batch
bottled bond double triple sherry port sauternes rum bourbon peated unpeated limited edition le special release distillers private selection natural maduro connecticut habano
oscuro claro colorado sumatra corojo criollo cameroon broadleaf edicion limitada anejados anejo reposado xo vsop vs corona coronas robusto robustos toro toros torpedo belicoso
churchill lancero lonsdale panatela petit petite gordo gigante perfecto figurado salomon gold silver platinum blue green`.split(/\s+/));
  const ROMAN = /^(?=[ivxlcdm])m{0,3}(cm|cd|d?c{0,3})(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$/;
  const APOSTROPHES = "'\u2019\u2018\u02bc\u02bb\u0060\u00b4\u2032", DASHES = '\u2010\u2011\u2012\u2013\u2014\u2015\u2212';
  const LETTERS = { '\u00df': 'ss', '\u00e6': 'ae', '\u0153': 'oe', '\u00f8': 'o', '\u0142': 'l', '\u0111': 'd', '\u00f0': 'd', '\u00fe': 'th', '\u0131': 'i' };
  const SYMBOLS = { '\u00d7': ' x ', '\u2715': ' x ', '\u2716': ' x ', '&': ' and ', '\uff06': ' and ', '#': ' no ', '\u2116': ' no ', '+': ' plus ', '%': ' percent ',
    '\u2044': '/', '\u2215': '/', '\u2033': '"', '\u201d': '"', '\u201c': '"', '\u00a0': ' ', '\u202f': ' ', '\u2009': ' ' };
  const PLACEHOLDERS = new Set(['unknown', 'not recorded', 'not specified', 'not known', 'unspecified', 'tbd', 'to be confirmed']);
  const UNIT_WORDS = new Set(['year', 'percent', 'ml', 'cl', 'l', 'proof', 'abv']);
  const SAME_WORD = { litre: 'l', litres: 'l', liter: 'l', liters: 'l', ltr: 'l', yr: 'year', yrs: 'year', years: 'year' };
  N.KIND = { 'Vintage': 'year', 'Distillation Year': 'year', 'Bottle Size mL': 'volume', 'Size mL': 'volume', 'Age Statement': 'age', 'Size': 'dimensions', 'Length in': 'inches',
    'Ring Gauge': 'ring', 'Batch Number': 'batch', 'Cask Number': 'cask', 'Collector Set': 'flag', 'Bottles per Set': 'count' };
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const digit = (ch) => ch >= '0' && ch <= '9' && ch.length === 1;
  const letter = (ch) => !digit(ch) && /^[\p{L}\p{N}]$/u.test(ch);

  N.plain = (v) => (v == null ? '' : v === true ? 'yes' : v === false ? 'no' : String(v).trim());

  /** Lower case, accents removed, typographic forms made uniform. Nothing that separates two numbers is ever dropped. */
  N.prepare = (v) => {
    const src = Array.from(N.plain(v).normalize('NFC')), out = []; let prev = '', prevKind = '';
    src.forEach((ch, i) => {
      const nxt = src[i + 1] || ''; let kind = digit(ch) ? 'digit' : '';
      if (APOSTROPHES.includes(ch)) out.push(prev && digit(prev) && nxt && digit(nxt) ? ' ' : '');
      else if (DASHES.includes(ch)) out.push('-');
      else if (has(SYMBOLS, ch)) out.push(SYMBOLS[ch]);
      else if (ch === '\u00b0') out.push(prev === 'n' || prev === 'N' ? 'o' : ' ');
      else if (has(LETTERS, ch.toLowerCase())) out.push(LETTERS[ch.toLowerCase()]);
      else {
        let d = ch.normalize('NFKD');
        if (!digit(ch) && d && digit(d[0])) {                          /* ⅛ ½ ³ ₁₆: keep apart from an ordinary digit beside it */
          kind = 'small';
          if (d.includes('\u2044')) d = ' ' + d.replace(/\u2044/g, '/') + ' '; else if (prevKind === 'digit') d = ' ' + d;
          out.push(d);
        } else { if (kind === 'digit' && prevKind === 'small') out.push(' '); out.push(d.replace(/\p{Mn}/gu, '').toLowerCase()); }
      }
      prev = ch; prevKind = kind;
    });
    return out.join('').replace(/\s+/g, ' ').trim();
  };

  /** [[text, gap]] where gap says whether anything separated this part from the one before it. */
  N.tokens = (v) => {
    const s = Array.from(N.prepare(v)), n = s.length, out = []; let i = 0, gap = false, slash = false;
    const lastIsNumber = () => out.length && digit(out[out.length - 1][0][0]);
    while (i < n) {
      const ch = s[i];
      if (digit(ch)) {
        let j = i; while (j < n && digit(s[j])) j++; let t = s.slice(i, j).join('');
        if (t.length <= 3 && t[0] !== '0') while (j + 3 < n && s[j] === ',' && digit(s[j + 1]) && digit(s[j + 2]) && digit(s[j + 3]) && !(j + 4 < n && digit(s[j + 4]))) { t += s.slice(j + 1, j + 4).join(''); j += 4; }
        while (j + 1 < n && s[j] === '.' && digit(s[j + 1])) { let k = j + 1; while (k < n && digit(s[k])) k++; t += s.slice(j, k).join(''); j = k; }
        if (slash && lastIsNumber()) out.push(['/', true]);
        out.push([t, gap]); i = j; gap = slash = false;
      } else if (letter(ch)) { let j = i; while (j < n && letter(s[j])) j++; out.push([s.slice(i, j).join(''), gap]); i = j; gap = slash = false; }
      else { gap = true; slash = slash || ch === '/'; i++; }
    }
    const fixed = [];
    out.forEach(([t, g], k) => {
      const p = fixed[fixed.length - 1], after = !!p && digit(p[0][0]), before = k + 1 < out.length && digit(out[k + 1][0][0]);
      if (after && t === 'yo') { fixed.push(['year', g], ['old', true]); return; }
      if (after && has(SAME_WORD, t)) t = SAME_WORD[t];
      if (before && (t === 'number' || t === 'nr' || t === 'nbr')) t = 'no';
      if (after && UNIT_WORDS.has(t) && p[0].split('.').length === 2) p[0] = p[0].replace(/0+$/, '').replace(/\.$/, '');   /* 46.0% is 46%, but Batch 1.10 is not Batch 1.1 */
      fixed.push([t, g]);
    });
    return fixed;
  };

  const distance = (a, b) => { a = Array.from(a); b = Array.from(b); let prev = b.map((_, i) => i).concat(b.length);
    a.forEach((ca, i) => { const cur = [i + 1]; b.forEach((cb, j) => cur.push(Math.min(prev[j + 1] + 1, cur[j] + 1, prev[j] + (ca !== cb ? 1 : 0)))); prev = cur; }); return prev[prev.length - 1]; };
  const isNumber = (t) => digit(t[0]) || t === '/' || ROMAN.test(t);

  /** Neighbouring words joined (BrightFinch = Bright Finch); numbers always kept apart; with the gaps beside numbers. */
  const shape = (toks) => {
    const parts = [], gaps = [], guarded = [];
    for (const [t, g] of toks) {
      const word = !digit(t[0]) && t !== '/'; if (word && (N.DESIGNATIONS.has(t) || ROMAN.test(t))) guarded.push(t);
      if (parts.length && word && parts[parts.length - 1][0]) parts[parts.length - 1][1] += t;
      else { if (parts.length) gaps.push(!!g); parts.push([word, t]); }
    }
    return { parts: parts.map((p) => p[1]), gaps, guarded };
  };
  const eq = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  N.sameText = (a, b) => {
    const A = shape(N.tokens(a)), B = shape(N.tokens(b)); if (!eq(A.parts, B.parts) || !eq(A.guarded, B.guarded)) return false;
    return A.gaps.every((x, i) => x <= B.gaps[i]) || A.gaps.every((x, i) => x >= B.gaps[i]);          /* A12 = A-12, but 1A-2 is not 1-A2 */
  };
  N.isBlank = (v) => { const t = N.tokens(v).map((x) => x[0]); return !t.length || PLACEHOLDERS.has(t.join(' ')); };

  /** 'same', 'spelling' or a sentence saying why the two names may be different products. */
  N.compareName = (then, now) => {
    if (N.sameText(then, now)) return 'same';
    const ta = N.tokens(then), tb = N.tokens(now), a = ta.map((x) => x[0]), b = tb.map((x) => x[0]);
    if (eq(a, b) || eq(shape(ta).parts, shape(tb).parts)) return 'numbers, words or designations are grouped differently';
    if (a.length !== b.length) return 'a word or number was added or removed';
    for (let i = 0; i < a.length; i++) { const x = a[i], y = b[i]; if (x === y) continue;
      if (isNumber(x) || isNumber(y)) return 'a number changed (' + x + ', ' + y + ')';
      if (N.DESIGNATIONS.has(x) || N.DESIGNATIONS.has(y)) return 'a designation changed (' + x + ', ' + y + ')';
      const lx = Array.from(x), ly = Array.from(y), short = Math.max(lx.length, ly.length) < 8;   /* in a short word one letter may be missing or extra, never swapped for another */
      if (Math.min(lx.length, ly.length) < 5 || lx[0] !== ly[0] || distance(x, y) > (short ? 1 : 2) || (short && lx.length === ly.length)) return 'a word is different (' + x + ', ' + y + ')'; }
    return 'spelling';
  };

  /* ---- exact fractions, so 6 1/8, 6⅛ and 6.125 are one number and nothing is rounded */
  const gcd = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };
  const frac = (p, q) => { p = BigInt(p); q = BigInt(q); const g = gcd(p, q) || 1n; return [p / g, q / g]; };
  const dec = (s) => { const [w, f] = s.split('.'); return frac((w || '0') + (f || ''), 10n ** BigInt((f || '').length)); };
  const str = (f) => (f[1] === 1n ? String(f[0]) : f[0] + '/' + f[1]), times = (f, p, q) => frac(f[0] * BigInt(p), f[1] * BigInt(q || 1));
  const exact = (s) => {
    s = s.trim(); let m;
    if ((m = /^([0-9]+)[ -]+([0-9]+)\/([0-9]+)$/.exec(s))) { const w = BigInt(m[1]), p = BigInt(m[2]), q = BigInt(m[3]); return p > 0n && p < q ? frac(w * q + p, q) : null; }
    if ((m = /^([0-9]+)\/([0-9]+)$/.exec(s))) return BigInt(m[2]) ? frac(m[1], m[2]) : null;
    if (/^[1-9][0-9]{0,2}(,[0-9]{3})+(\.[0-9]+)?$/.test(s)) return dec(s.replace(/,/g, ''));
    if (/^[0-9]+,[0-9]+$/.test(s)) return dec(s.replace(',', '.'));
    return /^([0-9]+(\.[0-9]+)?|\.[0-9]+)$/.test(s) ? dec(s) : null;
  };
  const inches = (s) => { const m = /^(.*?)\s*(mm|cm|"|inches|inch|in)?\.?$/.exec(s), v = m && exact(m[1]); return !v ? null : m[2] === 'mm' ? times(v, 5, 127) : m[2] === 'cm' ? times(v, 50, 127) : v; };
  const ring = (s) => exact(s.replace(/\s*(ring gauge|ring|rg|gauge)\.?$/, '').replace(/^(ring gauge|ring|rg)\s*/, ''));

  /** The value as something that can be compared exactly, or null when it is not written in a form this field uses. */
  N.readValue = (kind, v) => {
    const s = N.prepare(v); let m, n;
    if (kind === 'year') { const t = N.tokens(v).map((x) => x[0]).join(''); return /^[0-9]{4}$/.test(t) ? 'year:' + t : t === 'nv' || t === 'nonvintage' ? 'year:nv' : null; }
    if (kind === 'volume') { m = /^(.*?)\s*(ml|millilitres?|milliliters?|cl|centilitres?|centiliters?|l|litres?|liters?|ltr)?\.?$/.exec(s); n = m && exact(m[1]); const u = ((m && m[2]) || 'ml')[0]; return n ? 'ml:' + str(times(n, u === 'm' ? 1 : u === 'c' ? 10 : 1000)) : null; }
    if (kind === 'inches') { n = inches(s); return n ? 'in:' + str(n) : null; }
    if (kind === 'ring') { n = ring(s); return n ? 'ring:' + str(n) : null; }
    if (kind === 'dimensions') { m = /^(.+?)\s*(?:x|\*| by )\s*(.+)$/.exec(s); if (!m) return null; const a = inches(m[1]), b = ring(m[2]); return a && b ? 'size:' + str(a) + ' x ' + str(b) : null; }
    if (kind === 'count') { n = exact(s); return n ? 'n:' + str(n) : null; }
    if (kind === 'flag') return ['yes', 'y', 'true', '1'].includes(s) ? 'flag:yes' : ['', 'no', 'n', 'false', '0'].includes(s) || N.isBlank(v) ? 'flag:no' : null;
    if (kind === 'age') { let t = N.tokens(v).map((x) => x[0]); const j = t.join(' '); if (j === 'nas' || j === 'no age statement') return 'age:none'; if (t[0] === 'aged' || t[0] === 'age') t = t.slice(1);
      return t.length && /^[0-9]+(\.[0-9]+)?$/.test(t[0]) && ['', 'year', 'year old'].includes(t.slice(1).join(' ')) ? 'age:' + str(dec(t[0])) : null; }
    return null;
  };
  /** In the Batch Number field, "Batch 12", "No. 12" and "12" say the same thing. Only the field's own label is dropped. */
  const stripLabel = (kind, v) => { const s = N.prepare(v), own = kind === 'batch' ? 'batch' : 'cask|barrel'; return s.replace(new RegExp('^(?:(?:' + own + ')(?![a-z]))?[ .:]*(?:(?:number|no)(?![a-z]))?[ .:]*(?=[^ ])'), '') || s; };
  N.sameValue = (field, a, b) => {
    const kind = N.KIND[field]; if (kind === 'batch' || kind === 'cask') return N.sameText(stripLabel(kind, a), stripLabel(kind, b));
    const x = N.readValue(kind, a), y = N.readValue(kind, b); return x !== null && y !== null ? x === y : N.sameText(a, b);
  };
  /** Compares the identity recorded with a photograph with the workbook's row: { outcome: 'attach' | 'withheld', changed, why }. */
  N.compare = (collection, then, now, thenName, nowName) => {
    let outcome = 'attach'; const why = [], P = N.plain, A = thenName || 'the package', B = nowName || 'the workbook'; then = then || {}; now = now || {};
    N.FIELDS[collection].forEach((f, n) => {
      const a = then[f], b = now[f], both = '("' + P(a) + '" in ' + A + ', "' + P(b) + '" in ' + B + ')';
      if (n < N.NAME_FIELDS) { const r = N.compareName(a, b); if (r === 'spelling') why.push(f + ': spelling differs ' + both); else if (r !== 'same') { outcome = 'withheld'; why.push(f + ': ' + r + ' ' + both); } return; }
      if (N.sameValue(f, a, b)) return;
      if (N.KIND[f] !== 'flag' && N.isBlank(a)) why.push(f + ': not recorded in ' + A + ', "' + P(b) + '" in ' + B + ' (treated as a completed record)');
      else if (N.KIND[f] !== 'flag' && N.isBlank(b)) { outcome = 'withheld'; why.push(f + ': "' + P(a) + '" in ' + A + ', not recorded in ' + B); }
      else { outcome = 'withheld'; why.push(f + ': "' + P(a) + '" in ' + A + ', "' + P(b) + '" in ' + B); }
    });
    return { outcome, why };
  };
  N.exact = (collection, a, b) => N.FIELDS[collection].every((f, n) => (n < N.NAME_FIELDS ? N.compareName((a || {})[f], (b || {})[f]) === 'same' : N.sameValue(f, (a || {})[f], (b || {})[f])));
})(typeof window !== 'undefined' ? window : globalThis);
