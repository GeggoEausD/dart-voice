/*
 * Cricket: Zahlen 15–20 und Bull.
 * Single = 1 Mark, Double = 2, Triple = 3 (Bull: 25 = 1, 50 = 2).
 * Drei Marks schließen eine Zahl. Weitere Marks bringen Punkte, solange
 * mindestens ein Gegner die Zahl noch offen hat.
 *   standard:   Punkte bekommt der Werfer – gewonnen hat, wer alles zu hat
 *               und mindestens so viele Punkte wie jeder Gegner.
 *   cutthroat:  Punkte bekommen die Gegner, die die Zahl noch offen haben –
 *               gewonnen hat, wer alles zu hat und höchstens so viele Punkte
 *               wie jeder Gegner.
 */
(function (root) {
  'use strict';

  const TARGETS = [20, 19, 18, 17, 16, 15, 25];
  const winLeg = (typeof module !== 'undefined' && module.exports) ? require('./engine.js').winLeg : root.DartEngine.winLeg;

  function emptyMarks() { const m = {}; TARGETS.forEach(t => { m[t] = 0; }); return m; }

  class CricketGame {
    constructor(config, players) {
      this.state = {
        config: Object.assign({ type: 'cricket', variant: 'standard', legsToWin: 1, setsToWin: 1 }, config),
        players: players.map(pl => {
          const p = typeof pl === 'string' ? { name: pl } : pl;
          return {
            name: p.name, ai: p.ai || null,
            marks: emptyMarks(), points: 0, legs: 0, sets: 0, legsTotal: 0,
            totalMarks: 0, totalDarts: 0, legDarts: 0, lastVisit: null,
            n5: 0, n7: 0, n9: 0, bestLeg: 0,
          };
        }),
        current: 0, legStarter: 0, legNo: 1, setNo: 1, legsPlayed: 0, finished: false, winner: null, visit: null,
      };
      this.history = [];
      this._resetLeg();
    }

    static fromJSON(obj) {
      const g = Object.create(CricketGame.prototype);
      g.state = obj.state; g.history = obj.history || [];
      return g;
    }
    toJSON() { return { state: this.state, history: this.history.slice(-60) }; }

    get type() { return 'cricket'; }
    get config() { return this.state.config; }
    get player() { return this.state.players[this.state.current]; }
    get targets() { return TARGETS; }

    _resetLeg() {
      const s = this.state;
      s.players.forEach(p => { p.marks = emptyMarks(); p.points = 0; p.legDarts = 0; p.lastVisit = null; });
      s.current = s.legStarter;
      this._newVisit();
    }
    _newVisit() { this.state.visit = { darts: [], marks: 0, points: 0 }; }
    _snapshot() {
      this.history.push(JSON.stringify(this.state));
      if (this.history.length > 300) this.history.shift();
    }
    canUndo() { return this.history.length > 0; }
    undo() {
      if (!this.history.length) return [{ type: 'error', msg: 'Nichts zum Rückgängig machen' }];
      this.state = JSON.parse(this.history.pop());
      return [{ type: 'undo' }];
    }

    isOpenFor(p, n) { return p.marks[n] < 3; }
    closedByAll(n) { return this.state.players.every(p => p.marks[n] >= 3); }
    allClosed(p) { return TARGETS.every(t => p.marks[t] >= 3); }

    dart(mult, num) {
      const s = this.state;
      if (s.finished) return [{ type: 'error', msg: 'Spiel ist beendet' }];
      this._snapshot();
      const p = this.player, v = s.visit;
      const d = { mult, num, value: 0, counted: false, marks: 0 };
      if (TARGETS.includes(num) && num !== 0) {
        const hits = mult;
        const need = Math.max(0, 3 - p.marks[num]);
        const applied = Math.min(need, hits);
        p.marks[num] += applied;
        const extra = hits - applied;
        let scoredMarks = 0;
        if (extra > 0) {
          const pts = extra * num;
          const opp = s.players.filter(o => o !== p && this.isOpenFor(o, num));
          if (opp.length) {
            scoredMarks = extra;
            if (s.config.variant === 'cutthroat') opp.forEach(o => { o.points += pts; });
            else p.points += pts;
            d.value = pts;
          }
        }
        d.marks = applied + scoredMarks;
        d.counted = d.marks > 0;
      }
      v.darts.push(d);
      v.marks += d.marks;
      v.points += d.value;
      const events = [{ type: 'dart', dart: d }];
      if (this._hasWon(p)) return events.concat(this._endVisit({ checkout: true }));
      if (v.darts.length >= 3) return events.concat(this._endVisit({}));
      return events;
    }

    _hasWon(p) {
      if (!this.allClosed(p)) return false;
      const others = this.state.players.filter(o => o !== p);
      if (this.state.config.variant === 'cutthroat') return others.every(o => p.points <= o.points);
      return others.every(o => p.points >= o.points);
    }

    total() { return [{ type: 'error', msg: 'Im Cricket bitte die Darts einzeln ansagen' }]; }

    next() {
      if (this.state.finished) return [];
      this._snapshot();
      return this._endVisit({});
    }
    bust() { return this.next(); }

    _endVisit(opts) {
      const s = this.state, p = this.player, v = s.visit;
      const dartsUsed = opts.checkout ? v.darts.length : 3;
      p.totalDarts += dartsUsed;
      p.legDarts += dartsUsed;
      p.totalMarks += v.marks;
      if (v.marks >= 9) p.n9++; else if (v.marks >= 7) p.n7++; else if (v.marks >= 5) p.n5++;
      p.lastVisit = { marks: v.marks, points: v.points, darts: v.darts.slice() };
      const events = [{ type: 'visit', player: s.current, name: p.name, marks: v.marks, points: v.points, checkout: !!opts.checkout, cricket: true }];
      if (opts.checkout) {
        p.bestLeg = p.bestLeg ? Math.min(p.bestLeg, p.legDarts) : p.legDarts;
        events.push({ type: 'leg', legNo: s.legNo, setNo: s.setNo, player: s.current, name: p.name, darts: p.legDarts });
        if (winLeg(s, p, events)) return events;
        this._resetLeg();
        events.push({ type: 'turn', player: s.current, name: this.player.name, newLeg: true });
        return events;
      }
      s.current = (s.current + 1) % s.players.length;
      this._newVisit();
      events.push({ type: 'turn', player: s.current, name: this.player.name });
      return events;
    }

    /** Marks pro Runde (MPR) */
    average(p) { return p.totalDarts ? (p.totalMarks / p.totalDarts) * 3 : 0; }
    checkoutHint() { return null; }
  }

  const api = { CricketGame, TARGETS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DartCricket = api;
})(typeof window !== 'undefined' ? window : globalThis);
