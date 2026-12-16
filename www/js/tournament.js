/*
 * Online-Turniere: K.-o.-Baum, Liga (Jeder gegen jeden), Tabelle, Spiel-Wiederaufbau aus dem Eingabeprotokoll.
 * Reine Logik ohne Netzwerk – alles wird aus { order, results } abgeleitet.
 */
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const Engine = isNode ? require('./engine.js') : root.DartEngine;
  const Cricket = isNode ? require('./cricket.js') : root.DartCricket;

  const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  function makeCode(rand) {
    rand = rand || Math.random;
    let c = '';
    for (let i = 0; i < 6; i++) c += CODE_CHARS[Math.floor(rand() * CODE_CHARS.length)];
    return c;
  }
  function normCode(s) { return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6); }
  function validCode(c) { return /^[A-HJ-NP-Z2-9]{6}$/.test(c); }

  function shuffle(arr, rand) {
    rand = rand || Math.random;
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  /** Setzlisten-Positionen: 1 gegen N, 2 auf der anderen Hälfte … (Freilose gehen an die oberen Setzplätze). */
  function seedPositions(N) {
    let s = [1, 2];
    while (s.length < N) {
      const n = s.length * 2 + 1, next = [];
      s.forEach(x => next.push(x, n - x));
      s = next;
    }
    return s;
  }

  function roundName(k, total) {
    const left = total - k;
    if (left === 0) return 'Finale';
    if (left === 1) return 'Halbfinale';
    if (left === 2) return 'Viertelfinale';
    if (left === 3) return 'Achtelfinale';
    return 'Runde ' + (k + 1);
  }

  /** Spielstatus aus Teilnehmern und Ergebnis. a/b: uid, null = Freilos, undefined = steht noch nicht fest. */
  function mkMatch(id, round, a, b, results) {
    const m = { id, round, a, b, status: 'ready', winner: undefined, result: null };
    const r = results && results[id];
    if (a === undefined || b === undefined) m.status = 'waiting';
    else if (a === null && b === null) { m.status = 'bye'; m.winner = null; }
    else if (a === null) { m.status = 'bye'; m.winner = b; }
    else if (b === null) { m.status = 'bye'; m.winner = a; }
    else if (r) { m.status = 'done'; m.result = r; m.winner = r.w === 1 ? b : a; }
    return m;
  }

  function koBracket(order, results) {
    const n = order.length;
    let N = 2;
    while (N < n) N *= 2;
    const total = Math.log2(N);
    const pos = seedPositions(N);
    const rounds = [];
    let prev = [];
    for (let i = 0; i < N / 2; i++) {
      const a = pos[2 * i] <= n ? order[pos[2 * i] - 1] : null;
      const b = pos[2 * i + 1] <= n ? order[pos[2 * i + 1] - 1] : null;
      prev.push(mkMatch('r1m' + (i + 1), 0, a, b, results));
    }
    rounds.push({ name: roundName(0, total - 1), matches: prev });
    for (let k = 1; k < total; k++) {
      const cur = [];
      for (let i = 0; i < prev.length / 2; i++) {
        cur.push(mkMatch('r' + (k + 1) + 'm' + (i + 1), k, prev[2 * i].winner, prev[2 * i + 1].winner, results));
      }
      rounds.push({ name: roundName(k, total - 1), matches: cur });
      prev = cur;
    }
    const final = prev[0];
    return { rounds, champion: final.winner === undefined ? undefined : final.winner };
  }

  /** Jeder gegen jeden (Kreismethode); Heim/Gast wechselt je Runde. */
  function leagueSchedule(order, results) {
    const list = order.slice();
    if (list.length % 2) list.push(null);
    const n = list.length, rounds = [];
    let arr = list.slice();
    for (let r = 0; r < n - 1; r++) {
      const matches = [];
      for (let i = 0; i < n / 2; i++) {
        let a = arr[i], b = arr[n - 1 - i];
        if (a === null || b === null) continue;
        if ((r + i) % 2) [a, b] = [b, a];
        matches.push(mkMatch('L' + (r + 1) + '-' + (matches.length + 1), r, a, b, results));
      }
      rounds.push({ name: 'Spieltag ' + (r + 1), matches });
      arr = [arr[0], arr[n - 1]].concat(arr.slice(1, n - 1));
    }
    return rounds;
  }

  function standings(order, rounds) {
    const row = {};
    order.forEach(u => { row[u] = { uid: u, played: 0, won: 0, lost: 0, legsFor: 0, legsAgainst: 0, points: 0, avgSum: 0, avgN: 0 }; });
    rounds.forEach(rd => rd.matches.forEach(m => {
      if (m.status !== 'done') return;
      const r = m.result, A = row[m.a], B = row[m.b];
      if (!A || !B) return;
      A.played++; B.played++;
      const la = (r.legs && r.legs[0]) || 0, lb = (r.legs && r.legs[1]) || 0;
      A.legsFor += la; A.legsAgainst += lb; B.legsFor += lb; B.legsAgainst += la;
      if (r.w === 0) { A.won++; B.lost++; A.points += 2; } else { B.won++; A.lost++; B.points += 2; }
      if (r.avg) {
        if (r.avg[0] > 0) { A.avgSum += r.avg[0]; A.avgN++; }
        if (r.avg[1] > 0) { B.avgSum += r.avg[1]; B.avgN++; }
      }
    }));
    return Object.values(row).map(x => Object.assign(x, { diff: x.legsFor - x.legsAgainst, avg: x.avgN ? x.avgSum / x.avgN : 0 }))
      .sort((x, y) => y.points - x.points || y.diff - x.diff || y.legsFor - x.legsFor || y.avg - x.avg);
  }

  /** Alles, was die Oberfläche über ein laufendes Turnier wissen muss. */
  function view(t) {
    const order = t.order || [];
    const results = t.results || {};
    let rounds, champion, table = null;
    if (t.format === 'league') {
      rounds = leagueSchedule(order, results);
      table = standings(order, rounds);
      const all = [].concat(...rounds.map(r => r.matches));
      champion = all.length && all.every(m => m.status === 'done') ? table[0].uid : undefined;
    } else {
      const b = koBracket(order, results);
      rounds = b.rounds; champion = b.champion;
    }
    const matches = [].concat(...rounds.map(r => r.matches.map(m => Object.assign(m, { roundName: r.name }))));
    return { rounds, matches, table, champion: champion === null ? undefined : champion };
  }

  function nextMatchFor(v, uid) {
    return v.matches.find(m => m.status === 'ready' && (m.a === uid || m.b === uid)) || null;
  }
  function findMatch(v, id) { return v.matches.find(m => m.id === id) || null; }

  // ---------- Online-Spiel: Zustand aus dem Protokoll ----------
  function makeGame(config, players) {
    return config.type === 'cricket' ? new Cricket.CricketGame(config, players) : new Engine.Game(config, players);
  }
  function applyAction(g, a) {
    if (a.t === 'dart') return g.dart(a.m, a.n);
    if (a.t === 'total') return g.total(a.s, a.i || {});
    if (a.t === 'next') return g.next();
    if (a.t === 'bust') return g.bust();
    return [{ type: 'error', msg: 'Unbekannte Eingabe' }];
  }
  function replay(config, players, log) {
    const g = makeGame(config, players);
    (log || []).forEach(a => applyAction(g, a));
    return g;
  }
  /** Kurzergebnis für das Turnier aus einem beendeten Spiel. */
  function resultFromGame(g) {
    const s = g.state;
    const cricket = s.config.type === 'cricket';
    return {
      w: s.winner === 1 ? 1 : 0,
      legs: s.players.map(p => p.legsTotal || 0),
      sets: s.players.map(p => p.sets || 0),
      avg: s.players.map(p => Math.round(g.average(p) * (cricket ? 100 : 10)) / (cricket ? 100 : 10)),
    };
  }
  /** Zwischenstand eines laufenden Spiels (für die Turnierübersicht). */
  function liveScore(g) {
    const s = g.state;
    return {
      legs: s.players.map(p => ((s.config.setsToWin || 1) > 1 ? p.sets : p.legs)),
      rest: s.players.map(p => (s.config.type === 'cricket' ? p.points : p.score)),
      current: s.current, finished: s.finished,
    };
  }

  const api = {
    makeCode, normCode, validCode, shuffle, seedPositions, koBracket, leagueSchedule, standings, view,
    nextMatchFor, findMatch, applyAction, replay, resultFromGame, liveScore,
  };
  if (isNode) module.exports = api; else root.DartTournament = api;
})(typeof window !== 'undefined' ? window : this);
