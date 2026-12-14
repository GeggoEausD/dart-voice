/*
 * Checkout-Vorschläge für Single / Double / Master Out.
 */
(function (root) {
  'use strict';

  function label(m, n) {
    if (n === 25) return m === 2 ? 'Bull' : '25';
    return (m === 3 ? 'T' : m === 2 ? 'D' : 'S') + n;
  }

  // Aufbau-Darts mit Präferenz-Rang (kleiner = besser)
  const SETUP = [];
  [20, 19, 18, 17].forEach((n, i) => SETUP.push({ m: 3, n, v: 3 * n, r: i }));
  for (let n = 20; n >= 1; n--) SETUP.push({ m: 1, n, v: n, r: 4 + (20 - n) });
  for (let n = 16; n >= 1; n--) SETUP.push({ m: 3, n, v: 3 * n, r: 30 + (16 - n) });
  SETUP.push({ m: 1, n: 25, v: 25, r: 50 });
  SETUP.push({ m: 2, n: 25, v: 50, r: 52 });
  for (let n = 20; n >= 1; n--) SETUP.push({ m: 2, n, v: 2 * n, r: 60 + (20 - n) });

  const DOUBLE_PREF = [20, 16, 8, 18, 12, 10, 4, 2, 14, 6, 9, 5, 3, 1, 7, 11, 13, 15, 17, 19];

  function finishers(outMode) {
    const f = [];
    DOUBLE_PREF.forEach((n, i) => f.push({ m: 2, n, v: 2 * n, r: i }));
    f.push({ m: 2, n: 25, v: 50, r: 25 });
    if (outMode === 'master' || outMode === 'single') {
      for (let n = 20; n >= 1; n--) f.push({ m: 3, n, v: 3 * n, r: 30 + (20 - n) });
    }
    if (outMode === 'single') {
      for (let n = 20; n >= 1; n--) f.push({ m: 1, n, v: n, r: 5 + (20 - n) });
      f.push({ m: 1, n: 25, v: 25, r: 28 });
    }
    return f;
  }

  const cache = {};

  /** Liefert z. B. ['T20','T20','Bull'] oder null, wenn kein Finish möglich. */
  function suggest(remaining, outMode, darts) {
    darts = darts || 3;
    if (remaining <= 0 || remaining > 180) return null;
    const key = remaining + '|' + outMode + '|' + darts;
    if (key in cache) return cache[key];
    const fin = finishers(outMode);
    let best = null, bestScore = Infinity;
    // 1 Dart
    for (const f of fin) if (f.v === remaining && f.r < bestScore) { best = [f]; bestScore = f.r; }
    if (!best && darts >= 2) {
      for (const f of fin) for (const s of SETUP) {
        if (s.v + f.v !== remaining) continue;
        const sc = f.r * 3 + s.r;
        if (sc < bestScore) { bestScore = sc; best = [s, f]; }
      }
    }
    if (!best && darts >= 3) {
      for (const f of fin) for (const s1 of SETUP) {
        const rest = remaining - f.v - s1.v;
        if (rest <= 0) continue;
        for (const s2 of SETUP) {
          if (s2.v !== rest) continue;
          const sc = f.r * 3 + s1.r + s2.r;
          if (sc < bestScore) { bestScore = sc; best = [s1, s2, f]; }
        }
      }
    }
    const result = best ? best.map(d => label(d.m, d.n)) : null;
    cache[key] = result;
    return result;
  }

  function canFinish(remaining, outMode, darts) {
    return suggest(remaining, outMode, darts || 3) !== null;
  }

  const api = { suggest, canFinish };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DartCheckout = api;
})(typeof window !== 'undefined' ? window : globalThis);
