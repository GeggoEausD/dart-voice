const assert = require('assert');
const P = require('../www/js/parser.js');
const C = require('../www/js/checkout.js');
const { Game } = require('../www/js/engine.js');
const lbl = s => { const r = P.parse(s); return r.total !== null ? 'TOTAL ' + r.total : r.darts.map(P.dartLabel).join(' '); };
const cases = {
  'Triple 20, Doppel 16, Single 5': 'T20 D16 S5', 'T20 T20 Bull': 'T20 T20 Bull', 'hundertachtzig': 'TOTAL 180',
  'hundert vierzig': 'TOTAL 140', 'einhunderteinundvierzig': 'TOTAL 141', 'Tripel neunzehn daneben Doppel acht': 'T19 Miss D8',
  'Single Bull': '25', 'Bullseye': 'Bull', 'zwanzig zwanzig fünf': 'S20 S20 S5', 'drei daneben': 'Miss Miss Miss',
  'kein Score': 'TOTAL 0', 'sechsundzwanzig Punkte': 'TOTAL 26', 'ein Triple 20': 'T20',
};
for (const [k, v] of Object.entries(cases)) assert.strictEqual(lbl(k), v, k);
assert.ok(!P.parse('179').ok); assert.ok(!P.parse('triple 25').ok);
assert.deepStrictEqual(P.parse('rückgängig').commands, ['undo']);
assert.deepStrictEqual(C.suggest(170, 'double'), ['T20', 'T20', 'Bull']);
assert.strictEqual(C.suggest(169, 'double'), null);
assert.strictEqual(C.suggest(1, 'double'), null);
// Double In: Darts vor dem Doppel zählen nicht
let g = new Game({ start: 301, inMode: 'double' }, ['A']);
g.dart(3, 20); g.dart(2, 10); g.dart(3, 20); assert.strictEqual(g.state.players[0].score, 221);
// Double Out: Rest 1 = Bust, Finish nur mit Doppel
g = new Game({ start: 301, outMode: 'double' }, ['A']); g.total(180); g.total(80); // 41
g.dart(1, 20); g.dart(1, 20); assert.strictEqual(g.player.score, 41); // Rest 1 -> bust
g.dart(1, 1); g.dart(2, 20); assert.ok(g.state.finished);
// Master Out mit Triple
g = new Game({ start: 301, outMode: 'master' }, ['A']); g.total(180); g.total(61); g.dart(3, 20); assert.ok(g.state.finished);
// Single Out
g = new Game({ start: 301, outMode: 'single' }, ['A']); g.total(180); g.total(120); g.dart(1, 1); assert.ok(g.state.finished);
// Undo
g = new Game({ start: 501 }, ['A', 'B']); g.total(100); g.undo(); assert.strictEqual(g.player.score, 501);
console.log('Alle Tests bestanden');

// ---------- Cricket ----------
const { CricketGame } = require('../www/js/cricket.js');
let c = new CricketGame({}, ['A', 'B']);
c.dart(3, 20); c.dart(2, 20); c.dart(1, 5);          // A: 20 zu + 40 Punkte, S5 zählt nicht
assert.strictEqual(c.state.players[0].marks[20], 3);
assert.strictEqual(c.state.players[0].points, 40);
assert.strictEqual(c.state.players[0].lastVisit.marks, 5);
c.dart(3, 20); c.next();                              // B schließt 20
c.dart(3, 20);                                        // A: 20 bei allen zu -> keine Punkte
assert.strictEqual(c.state.players[0].points, 40);
// Cut Throat: Punkte gehen an den Gegner
c = new CricketGame({ variant: 'cutthroat' }, ['A', 'B']);
c.dart(3, 19); c.dart(1, 19);
assert.strictEqual(c.state.players[1].points, 19);
assert.strictEqual(c.state.players[0].points, 0);
// Sieg: alles zu (Bull zuletzt)
c = new CricketGame({}, ['A']);
for (const t of [20, 19, 18, 17, 16, 15]) c.dart(3, t);
c.dart(2, 25); assert.ok(!c.state.finished); c.dart(1, 25); assert.ok(c.state.finished);

// ---------- Computergegner ----------
const AI = require('../www/js/ai.js');
const at = (m, n) => { const a = AI.aimPoint(m, n); return AI.hitAt(a.x, a.y); };
assert.deepStrictEqual(at(3, 20), { mult: 3, num: 20 });
assert.deepStrictEqual(at(2, 16), { mult: 2, num: 16 });
assert.deepStrictEqual(at(2, 25), { mult: 2, num: 25 });
assert.deepStrictEqual(AI.hitAt(0, 200), { mult: 1, num: 0 });
// Computer beendet ein X01-Leg und ein Cricket-Leg
let seed = 42; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
let gx = new Game({ start: 501 }, [{ name: 'KI', ai: { level: 4 } }]);
for (let i = 0; i < 300 && !gx.state.finished; i++) { const t = AI.nextThrow(gx, rnd).hit; gx.dart(t.mult, t.num); }
assert.ok(gx.state.finished, 'KI beendet X01');
let gc = new CricketGame({}, [{ name: 'KI', ai: { level: 4 } }, { name: 'KI2', ai: { level: 2 } }]);
for (let i = 0; i < 600 && !gc.state.finished; i++) { const t = AI.nextThrow(gc, rnd).hit; gc.dart(t.mult, t.num); }
assert.ok(gc.state.finished, 'KI beendet Cricket');
// Checkout-Taktik: bei 40 auf D20
gx = new Game({ start: 301 }, [{ name: 'KI', ai: { level: 5 } }]); gx.total(180); gx.total(81);
assert.deepStrictEqual(AI.chooseTarget(gx), { mult: 2, num: 20 });
console.log('Cricket- und KI-Tests bestanden');

// ---------- Caller ----------
const Caller = require('../www/js/caller.js');
const ann = (ev, ctx) => Caller.announce(ev, Object.assign({ lang: 'de', players: 2, cricket: false, callRest: true }, ctx));
let a = ann([{ type: 'visit', score: 180 }, { type: 'turn', name: 'B', remaining: 40, finishable: true }]);
assert.ok(a[1].pitch > a[0].pitch && a[1].pitch > 1.2, '180 wird betont');
assert.ok(/du brauchst 40|noch 40/.test(a[2].text));
a = ann([{ type: 'visit', checkout: true, score: 0 }, { type: 'leg', name: 'A', legNo: 2, finish: 121 }, { type: 'turn', name: 'B', remaining: 501 }]);
assert.ok(a.some(p => /zweite Leg geht an A/.test(p.text)) && a.some(p => /121/.test(p.text)));
a = ann([{ type: 'leg', name: 'A', legNo: 1, finish: 40 }, { type: 'match', name: 'A' }], { lang: 'en' });
assert.ok(a.some(p => /and the match/.test(p.text)) && !a.some(p => /first leg/.test(p.text)));
console.log('Caller-Tests bestanden');

// ---------- Sets, First 9, Doppelquote ----------
{
  const g = new Game({ start: 101, legsToWin: 2, setsToWin: 2 }, ['A', 'B']);
  const leg = winner => { // Spieler "winner" checkt 101 mit T20 S1 D20 aus
    while (g.state.current !== winner) g.total(0);
    g.dart(3, 20); g.dart(1, 1); g.dart(2, 20);
  };
  leg(0); assert.strictEqual(g.state.players[0].legs, 1);
  leg(0); assert.strictEqual(g.state.players[0].sets, 1); assert.strictEqual(g.state.players[0].legs, 0); assert.strictEqual(g.state.setNo, 2);
  leg(1); leg(0); leg(0);
  assert.ok(g.state.finished); assert.strictEqual(g.state.winner, 0);
  const A = g.state.players[0];
  assert.strictEqual(A.legsTotal, 4); assert.strictEqual(A.bestLeg, 3); assert.strictEqual(A.checkouts, 4);
  assert.strictEqual(A.dartsAtDouble, 4); // jeweils nur der letzte Dart war auf Rest 40
}
{
  const g = new Game({ start: 501 }, ['A']);
  g.total(100); g.total(60); g.total(41); g.total(26);
  assert.strictEqual(g.state.players[0].first9Points, 201);
  assert.strictEqual(g.state.players[0].first9Darts, 9);
  // Summen-Eingabe: Rückfragen
  const h = new Game({ start: 301 }, ['A']); h.total(180); h.total(81); // Rest 40
  assert.deepStrictEqual(h.totalInfoNeeded(40), { checkout: [1, 2, 3], doubles: 3 });
  assert.deepStrictEqual(h.totalInfoNeeded(0), { checkout: null, doubles: 3 });
  h.total(0, { doubleDarts: 3 }); h.total(40, { checkoutDarts: 2, doubleDarts: 2 });
  const p = h.state.players[0];
  assert.strictEqual(p.dartsAtDouble, 5); assert.strictEqual(p.checkouts, 1); assert.strictEqual(p.legDarts, 11);
  const k = new Game({ start: 501 }, ['A']);
  assert.deepStrictEqual(k.totalInfoNeeded(100), { checkout: null, doubles: 0 });
}
console.log('Sets/Statistik-Tests bestanden');

// ---------- Statistik-Auswertung ----------
const Stats = require('../www/js/stats.js');
{
  const g1 = new Game({ start: 101 }, ['A', { name: 'KI', ai: { level: 3 } }]);
  g1.total(60); g1.total(0); g1.total(41, { checkoutDarts: 2, doubleDarts: 1 });
  const g2 = new Game({ start: 101 }, ['A', { name: 'KI', ai: { level: 3 } }]);
  g2.total(0, {}); g2.dart(3, 20); g2.dart(1, 1); g2.dart(2, 20);
  const hist = [Stats.matchRecord(g1, new Date(2026, 11, 1, 20, 5)), Stats.matchRecord(g2)];
  assert.strictEqual(hist[0].date, '2026-12-01T20:05');
  assert.strictEqual(hist[0].mode, '101 SI/DO · First to 1 Leg');
  const agg = Stats.aggregate(hist, 'x01');
  const A = agg.find(x => x.name === 'A');
  assert.strictEqual(A.matches, 2); assert.strictEqual(A.wins, 1);
  assert.strictEqual(A.checkoutPct, 100);
  assert.strictEqual(agg[0].name, 'A'); // Menschen zuerst
}
console.log('Statistik-Auswertung bestanden');
{
  const g = new Game({ start: 301 }, ['A']); g.total(180);            // Rest 121
  assert.deepStrictEqual(g.totalInfoNeeded(81), { checkout: null, doubles: 0 });
  g.total(81); g.total(0, { doubleDarts: 3 }); g.total(20, { doubleDarts: 3 });  // Rest 40 -> 20
  assert.deepStrictEqual(g.totalInfoNeeded(30), { checkout: null, doubles: 3 }); // Bust auf Rest 20
}
console.log('Doppel-Abfrage-Regel bestanden');

// ---------- Online-Turnier ----------
const T = require('../www/js/tournament.js');
{
  assert.deepStrictEqual(T.seedPositions(8), [1, 8, 4, 5, 2, 7, 3, 6]);
  assert.ok(T.validCode(T.makeCode())); assert.strictEqual(T.normCode(' ab-cd ef9 '), 'ABCDEF');
  // 5 Spieler -> 8er-Baum, 3 Freilose an die Setzplätze 1-3
  const order = ['u1', 'u2', 'u3', 'u4', 'u5'];
  let v = T.view({ format: 'ko', order, results: {} });
  assert.strictEqual(v.rounds.length, 3);
  assert.deepStrictEqual(v.rounds.map(r => r.name), ['Viertelfinale', 'Halbfinale', 'Finale']);
  const r1 = v.rounds[0].matches;
  assert.strictEqual(r1.filter(m => m.status === 'bye').length, 3);
  assert.strictEqual(r1.filter(m => m.status === 'ready').length, 1);  // 4 gegen 5
  assert.deepStrictEqual([r1[1].a, r1[1].b], ['u4', 'u5']);
  assert.strictEqual(v.rounds[1].matches[0].a, 'u1');                  // Freilos rückt vor
  assert.strictEqual(v.rounds[1].matches[0].status, 'waiting');
  assert.strictEqual(T.nextMatchFor(v, 'u2').id, 'r2m2');               // u2 gegen u3 im Halbfinale (beide per Freilos)
  const res = { r1m2: { w: 1, legs: [1, 3] } };
  v = T.view({ format: 'ko', order, results: res });
  assert.strictEqual(v.rounds[1].matches[0].b, 'u5');
  assert.strictEqual(v.rounds[1].matches[0].status, 'ready');
  Object.assign(res, { r2m1: { w: 0, legs: [3, 0] }, r2m2: { w: 1, legs: [2, 3] } });
  v = T.view({ format: 'ko', order, results: res });
  assert.deepStrictEqual([v.rounds[2].matches[0].a, v.rounds[2].matches[0].b], ['u1', 'u3']);
  assert.strictEqual(v.champion, undefined);
  res.r3m1 = { w: 1, legs: [1, 3] };
  assert.strictEqual(T.view({ format: 'ko', order, results: res }).champion, 'u3');
  // 2 Spieler: direkt Finale
  assert.deepStrictEqual(T.view({ format: 'ko', order: ['a', 'b'], results: {} }).rounds.map(r => r.name), ['Finale']);
}
{
  const order = ['a', 'b', 'c', 'd', 'e'];
  const rounds = T.leagueSchedule(order, {});
  const all = [].concat(...rounds.map(r => r.matches));
  assert.strictEqual(rounds.length, 5); assert.strictEqual(all.length, 10);
  const pairs = new Set(all.map(m => [m.a, m.b].sort().join('-')));
  assert.strictEqual(pairs.size, 10);                                     // jede Paarung genau einmal
  rounds.forEach(r => { const u = r.matches.flatMap(m => [m.a, m.b]); assert.strictEqual(new Set(u).size, u.length); });
  const results = {};
  all.forEach(m => { results[m.id] = { w: [m.a, m.b].indexOf([m.a, m.b].sort()[0]), legs: [m.a < m.b ? 2 : 1, m.a < m.b ? 1 : 2], avg: [50, 40] }; });
  const v = T.view({ format: 'league', order, results });
  assert.strictEqual(v.table[0].uid, 'a'); assert.strictEqual(v.table[0].points, 8);
  assert.strictEqual(v.table[4].uid, 'e'); assert.strictEqual(v.champion, 'a');
}
{
  // Spiel aus Protokoll wieder aufbauen – identisch zur direkten Eingabe
  const cfg = { type: 'x01', start: 101, inMode: 'single', outMode: 'double', legsToWin: 2, setsToWin: 1 };
  const log = [{ t: 'total', s: 60 }, { t: 'total', s: 45 }, { t: 'dart', m: 3, n: 7 }, { t: 'dart', m: 2, n: 10 }];
  const g = T.replay(cfg, ['A', 'B'], log);
  assert.strictEqual(g.state.players[0].legs, 1);
  assert.strictEqual(g.state.current, 1);                               // B wirft das zweite Leg an
  const live = T.liveScore(g);
  assert.deepStrictEqual(live.legs, [1, 0]); assert.deepStrictEqual(live.rest, [101, 101]);
  const g2 = T.replay(cfg, ['A', 'B'], log.concat([{ t: 'total', s: 100 }, { t: 'total', s: 60 }, { t: 'total', s: 1 }, { t: 'total', s: 41, i: { checkoutDarts: 3, doubleDarts: 1 } }]));
  assert.ok(g2.state.finished);
  const r = T.resultFromGame(g2);
  assert.strictEqual(r.w, 0); assert.deepStrictEqual(r.legs, [2, 0]);
}
console.log('Turnier-Tests bestanden');
