/*
 * Statistik: fasst beendete Matches zusammen und wertet den Verlauf pro Spieler aus.
 * Reine Funktionen – Speichern übernimmt die App (localStorage).
 */
(function (root) {
  'use strict';

  const r1 = x => Math.round(x * 10) / 10;
  const r2 = x => Math.round(x * 100) / 100;

  function localIso(d) {
    const z = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()) + 'T' + z(d.getHours()) + ':' + z(d.getMinutes());
  }

  function modeLabel(cfg) {
    const fmt = (cfg.setsToWin || 1) > 1
      ? 'First to ' + cfg.setsToWin + ' Sets (je ' + cfg.legsToWin + ' Legs)'
      : 'First to ' + cfg.legsToWin + (cfg.legsToWin === 1 ? ' Leg' : ' Legs');
    if (cfg.type === 'cricket') return 'Cricket' + (cfg.variant === 'cutthroat' ? ' Cut Throat' : '') + ' · ' + fmt;
    const io = { single: 'S', double: 'D', master: 'M' };
    return cfg.start + ' ' + io[cfg.inMode] + 'I/' + io[cfg.outMode] + 'O · ' + fmt;
  }

  /** Kennzahlen eines Spielers in einem (laufenden oder beendeten) Spiel. */
  function playerStats(type, p) {
    const base = { name: p.name, ai: p.ai ? p.ai.level : 0, sets: p.sets || 0, legsTotal: p.legsTotal || 0, darts: p.totalDarts, bestLeg: p.bestLeg || 0 };
    if (type === 'cricket') {
      return Object.assign(base, {
        marks: p.totalMarks, mpr: p.totalDarts ? r2(p.totalMarks / p.totalDarts * 3) : 0,
        n5: p.n5 || 0, n7: p.n7 || 0, n9: p.n9 || 0,
      });
    }
    return Object.assign(base, {
      points: p.totalPoints,
      avg: p.totalDarts ? r1(p.totalPoints / p.totalDarts * 3) : 0,
      first9: p.first9Darts ? r1(p.first9Points / p.first9Darts * 3) : 0,
      f9Points: p.first9Points || 0, f9Darts: p.first9Darts || 0,
      checkouts: p.checkouts || 0, dartsAtDouble: p.dartsAtDouble || 0,
      checkoutPct: p.dartsAtDouble ? r1(p.checkouts / p.dartsAtDouble * 100) : 0,
      n180: p.n180, n140: p.n140, n100: p.n100, n60: p.n60 || 0, highFinish: p.highFinish,
    });
  }

  /** Datensatz für den Verlauf aus einem beendeten Spiel. */
  function matchRecord(game, now) {
    const s = game.state, cfg = s.config;
    return {
      id: (now || new Date()).getTime().toString(36) + Math.random().toString(36).slice(2, 6),
      date: localIso(now || new Date()),
      type: cfg.type || 'x01',
      mode: modeLabel(cfg),
      config: cfg,
      winner: s.winner,
      players: s.players.map((p, i) => Object.assign(playerStats(cfg.type, p), { won: i === s.winner })),
    };
  }

  /** Auswertung pro Spielername über alle gespeicherten Matches eines Typs. */
  function aggregate(history, type) {
    const by = {};
    for (const m of history) {
      if ((m.type || 'x01') !== type) continue;
      for (const p of m.players) {
        const key = p.name + (p.ai ? ' #ai' + p.ai : '');
        const a = by[key] || (by[key] = {
          name: p.name, ai: p.ai, matches: 0, wins: 0, legs: 0, darts: 0, points: 0, marks: 0,
          f9p: 0, f9d: 0, checkouts: 0, atDouble: 0, n180: 0, n140: 0, n100: 0, n60: 0, n5: 0, n7: 0, n9: 0,
          highFinish: 0, bestLeg: 0, bestAvg: 0, trend: [],
        });
        a.matches++; if (p.won) a.wins++;
        a.legs += p.legsTotal; a.darts += p.darts;
        if (p.bestLeg) a.bestLeg = a.bestLeg ? Math.min(a.bestLeg, p.bestLeg) : p.bestLeg;
        if (type === 'cricket') {
          a.marks += p.marks; a.n5 += p.n5; a.n7 += p.n7; a.n9 += p.n9;
          a.bestAvg = Math.max(a.bestAvg, p.mpr); a.trend.push(p.mpr);
        } else {
          a.points += p.points;
          a.f9p += p.f9Points || 0; a.f9d += p.f9Darts || 0;
          a.checkouts += p.checkouts; a.atDouble += p.dartsAtDouble;
          a.n180 += p.n180; a.n140 += p.n140; a.n100 += p.n100; a.n60 += p.n60;
          a.highFinish = Math.max(a.highFinish, p.highFinish);
          a.bestAvg = Math.max(a.bestAvg, p.avg); a.trend.push(p.avg);
        }
      }
    }
    return Object.values(by).map(a => {
      const out = {
        name: a.name, ai: a.ai, matches: a.matches, wins: a.wins,
        winPct: a.matches ? Math.round(a.wins / a.matches * 100) : 0,
        legs: a.legs, darts: a.darts, bestLeg: a.bestLeg, trend: a.trend.slice(-20),
      };
      if (type === 'cricket') {
        return Object.assign(out, { mpr: a.darts ? r2(a.marks / a.darts * 3) : 0, bestMpr: a.bestAvg, n5: a.n5, n7: a.n7, n9: a.n9 });
      }
      return Object.assign(out, {
        avg: a.darts ? r1(a.points / a.darts * 3) : 0, bestAvg: a.bestAvg,
        first9: a.f9d ? r1(a.f9p / a.f9d * 3) : 0,
        checkoutPct: a.atDouble ? r1(a.checkouts / a.atDouble * 100) : 0,
        checkouts: a.checkouts, atDouble: a.atDouble,
        n180: a.n180, n140: a.n140, n100: a.n100, n60: a.n60, highFinish: a.highFinish,
      });
    }).sort((x, y) => (x.ai - y.ai) || (y.matches - x.matches));
  }

  const api = { matchRecord, playerStats, aggregate, modeLabel, localIso };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DartStats = api;
})(typeof window !== 'undefined' ? window : globalThis);
