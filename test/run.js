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
