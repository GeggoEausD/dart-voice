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
