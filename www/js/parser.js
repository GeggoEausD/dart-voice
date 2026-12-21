/*
 * Sprach-Parser für Dart-Ergebnisse (Deutsch, mit englischen Begriffen).
 *
 * Versteht z. B.:
 *   "Triple 20, Doppel 16, Single 5"   -> drei einzelne Darts
 *   "T20 T20 Bull"                     -> drei einzelne Darts
 *   "hundertachtzig" / "180"           -> Gesamtpunktzahl der Aufnahme
 *   "daneben" / "Miss" / "null"        -> Fehlwurf
 *   "rückgängig", "weiter", "überworfen"
 */
(function (root) {
  'use strict';

  const MULT = {
    triple: 3, tripel: 3, trippel: 3, tripple: 3, treble: 3, triplet: 3, trible: 3, tribble: 3, tribel: 3, tripl: 3,
    dreifach: 3, dreifache: 3, dreifachen: 3, dreifacher: 3, t: 3, tr: 3,
    double: 2, doppel: 2, doppelt: 2, doppelte: 2, doppelten: 2, doppelter: 2,
    zweifach: 2, zweifache: 2, d: 2, dbl: 2, dobble: 2, doppler: 2,
    single: 1, singel: 1, einfach: 1, einfache: 1, einfacher: 1, einzel: 1, einzelne: 1, s: 1,
  };
  const BULL = new Set(['bull', 'bulls', 'bullseye', 'bullauge', 'bulle', 'bullen', 'bul', 'bully', 'bullseyes', 'pool', 'bohl']);
  const OUTER = new Set(['outer', 'aussen', 'halbes', 'halber', 'kleines', 'kleiner', 'gruen', 'gruenes']);
  const MISS = new Set(['daneben', 'miss', 'missed', 'vorbei', 'nichts', 'nix', 'kein', 'keiner', 'fehlwurf', 'fehler', 'niete', 'null', 'zero', 'no']);
  const CMDS = {
    undo: ['rueckgaengig', 'zurueck', 'korrektur', 'korrigieren', 'loeschen', 'undo', 'falsch', 'storno', 'stornieren'],
    next: ['weiter', 'naechster', 'naechste', 'fertig', 'bestaetigen', 'bestaetigt', 'ok', 'okay', 'passt', 'next', 'wechsel'],
    bust: ['ueberworfen', 'bust', 'busted', 'ueberwerfen', 'ueberwurf', 'kaputt', 'tot'],
  };
  const CMD_LOOKUP = {};
  Object.keys(CMDS).forEach(k => CMDS[k].forEach(w => { CMD_LOOKUP[w] = k; }));

  const UNITS = { ein: 1, eins: 1, zwei: 2, zwo: 2, drei: 3, vier: 4, fuenf: 5, funf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9 };
  const TEENS = {
    zehn: 10, elf: 11, zwoelf: 12, zwolf: 12, dreizehn: 13, vierzehn: 14, fuenfzehn: 15, funfzehn: 15,
    sechzehn: 16, siebzehn: 17, achtzehn: 18, neunzehn: 19,
  };
  const TENS = {
    zwanzig: 20, dreissig: 30, dreizig: 30, vierzig: 40, fuenfzig: 50, funfzig: 50,
    sechzig: 60, siebzig: 70, achtzig: 80, neunzig: 90,
  };
  // Englische Zahlwörter (manche Erkenner liefern "twenty")
  const EN = {
    one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
    eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
    eighteen: 18, nineteen: 19, twenty: 20,
  };

  function below100(w) {
    if (w === '') return 0;
    if (w in UNITS && w !== 'ein') return UNITS[w];
    if (w in TEENS) return TEENS[w];
    if (w in TENS) return TENS[w];
    if (w in EN) return EN[w];
    const m = /^(ein|zwei|drei|vier|fuenf|funf|sechs|sieben|acht|neun)und(.+)$/.exec(w);
    if (m && m[2] in TENS) return UNITS[m[1]] + TENS[m[2]];
    return null;
  }

  /** Wandelt ein (normalisiertes) Wort in eine Zahl um, sonst null. */
  function wordToNumber(w) {
    if (/^\d+$/.test(w)) return parseInt(w, 10);
    if (w === 'ein' || w === 'eine' || w === 'einen') return null; // Artikel
    const h = /^(ein)?hundert(?:und)?(.*)$/.exec(w);
    if (h) {
      const rest = h[2] === 'ein' || h[2] === 'eins' ? 1 : below100(h[2]);
      return rest === null ? null : 100 + rest;
    }
    return below100(w);
  }

  function normalize(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
      .replace(/['’`´]/g, '')
      .replace(/(\d)\s*[x×]\s*(\d)/g, '$1 x $2')
      .replace(/([a-z])(\d)/g, '$1 $2')
      .replace(/(\d)([a-z])/g, '$1 $2')
      .replace(/[^a-z0-9 ]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function tokenize(text) {
    const norm = normalize(text)
      .replace(/\b(drei|3|alle)( darts?| pfeile?)? (daneben|miss|vorbei)\b/g, 'daneben daneben daneben')
      .replace(/\b(zwei|zwo|2|beide)( darts?| pfeile?)? (daneben|miss|vorbei)\b/g, 'daneben daneben');
    const words = norm.split(' ').filter(Boolean);
    const out = [];
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (w in CMD_LOOKUP) { out.push({ t: 'cmd', v: CMD_LOOKUP[w] }); continue; }
      if (w in MULT) {
        // "s", "d", "t" nur als Multiplikator, wenn eine Zahl/Bull folgt
        if (w.length === 1) {
          const nx = words[i + 1];
          if (!nx || (wordToNumber(nx) === null && !BULL.has(nx))) continue;
        }
        out.push({ t: 'mult', v: MULT[w] }); continue;
      }
      if (BULL.has(w)) { out.push({ t: 'bull' }); continue; }
      if (w === 'bulls' || w === 'eye' || w === 'auge') continue;
      if (OUTER.has(w)) { out.push({ t: 'outer' }); continue; }
      if (w === 'null' || w === '0') {
        out.push({ t: 'miss' }); continue;
      }
      if (MISS.has(w)) { out.push({ t: 'miss' }); continue; }
      const n = wordToNumber(w);
      if (n !== null) { out.push({ t: 'num', v: n }); continue; }
      // alles andere (und, punkte, ich, habe, ...) ignorieren
    }
    // "hundert" + "achtzig" -> 180
    const merged = [];
    for (let i = 0; i < out.length; i++) {
      const a = out[i], b = out[i + 1];
      const prevMult = merged.length && merged[merged.length - 1].t === 'mult';
      if (a.t === 'num' && a.v === 100 && b && b.t === 'num' && b.v < 100 && !prevMult) {
        merged.push({ t: 'num', v: 100 + b.v }); i++; continue;
      }
      merged.push(a);
    }
    return merged;
  }

  const IMPOSSIBLE_TOTALS = new Set([163, 166, 169, 172, 173, 175, 176, 178, 179]);

  function validDart(mult, num) {
    if (num === 0) return true;
    if (num >= 1 && num <= 20) return mult >= 1 && mult <= 3;
    if (num === 25) return mult === 1 || mult === 2;
    return false;
  }

  function dartLabel(d) {
    if (d.num === 0) return 'Miss';
    if (d.num === 25) return d.mult === 2 ? 'Bull' : '25';
    return (d.mult === 3 ? 'T' : d.mult === 2 ? 'D' : 'S') + d.num;
  }

  /**
   * Parst einen erkannten Satz.
   * Rückgabe: { ok, darts:[{mult,num}], total:null|number, commands:[], error }
   */
  function parse(text) {
    const norm = normalize(text);
    if (/^(null|0|nichts|nix|kein score|keine punkte|null punkte|zero|no score)$/.test(norm)) {
      return { ok: true, darts: [], total: 0, commands: [], error: null, text };
    }
    const toks = tokenize(text);
    const res = { ok: false, darts: [], total: null, commands: [], error: null, text };
    if (!toks.length) { res.error = 'Nichts erkannt'; return res; }

    const hasDartWords = toks.some(t => t.t === 'mult' || t.t === 'bull' || t.t === 'miss');
    const nums = toks.filter(t => t.t === 'num');
    toks.filter(t => t.t === 'cmd').forEach(t => res.commands.push(t.v));

    if (!hasDartWords) {
      if (nums.length === 1) {
        const v = nums[0].v;
        if (v > 180) { res.error = v + ' Punkte sind nicht möglich'; return res; }
        if (IMPOSSIBLE_TOTALS.has(v)) { res.error = v + ' ist mit drei Darts nicht möglich'; return res; }
        res.total = v; res.ok = true; return res;
      }
      if (nums.length >= 2 && nums.length <= 3 && nums.every(n => n.v <= 20 || n.v === 25 || n.v === 50)) {
        nums.forEach(n => res.darts.push(n.v === 50 ? { mult: 2, num: 25 } : { mult: 1, num: n.v }));
        res.ok = true; return res;
      }
      if (nums.length > 3) { res.error = 'Zu viele Zahlen erkannt'; return res; }
      if (nums.length) { res.error = 'Nicht eindeutig'; return res; }
      res.ok = res.commands.length > 0;
      if (!res.ok) res.error = 'Nicht verstanden';
      return res;
    }

    // Einzelne Darts
    let pendingMult = null, outer = false;
    for (const tk of toks) {
      if (tk.t === 'mult') { pendingMult = tk.v; continue; }
      if (tk.t === 'outer') { outer = true; continue; }
      if (tk.t === 'miss') { res.darts.push({ mult: 1, num: 0 }); pendingMult = null; outer = false; continue; }
      if (tk.t === 'bull') {
        const m = pendingMult === 1 || outer ? 1 : 2;
        if (pendingMult === 3) { res.error = 'Triple Bull gibt es nicht'; return res; }
        res.darts.push({ mult: m, num: 25 });
        pendingMult = null; outer = false; continue;
      }
      if (tk.t === 'num') {
        let m = pendingMult || 1, n = tk.v;
        if (n === 50 && !pendingMult) { m = 2; n = 25; }
        if (!validDart(m, n)) {
          res.error = (pendingMult ? ['', 'Single', 'Doppel', 'Triple'][m] + ' ' : '') + tk.v + ' ist kein gültiger Wurf';
          return res;
        }
        res.darts.push({ mult: m, num: n });
        pendingMult = null; outer = false;
      }
    }
    if (res.darts.length > 3) { res.error = 'Mehr als drei Darts erkannt'; return res; }
    res.ok = res.darts.length > 0 || res.commands.length > 0;
    if (!res.ok) res.error = 'Nicht verstanden';
    return res;
  }

  /** Mehrere Alternativen des Spracherkenners: erste gültige nehmen. */
  function parseAlternatives(list) {
    let first = null;
    for (const s of list || []) {
      const r = parse(s);
      if (r.ok) return r;
      if (!first) first = r;
    }
    return first || { ok: false, darts: [], total: null, commands: [], error: 'Nichts erkannt', text: '' };
  }

  const api = { parse, parseAlternatives, tokenize, normalize, wordToNumber, dartLabel, validDart, IMPOSSIBLE_TOTALS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DartParser = api;
})(typeof window !== 'undefined' ? window : globalThis);
