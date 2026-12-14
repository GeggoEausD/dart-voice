/*
 * Spiel-Engine für X01 (301 / 501 / 701) mit Single/Double/Master In & Out.
 */
(function (root) {
  'use strict';
  const Checkout = (typeof module !== 'undefined' && module.exports) ? require('./checkout.js') : root.DartCheckout;

  const MODE_NAMES = { single: 'Single', double: 'Double', master: 'Master' };

  function opens(mode, mult, num) {
    if (num === 0) return false;
    if (mode === 'single') return true;
    if (mode === 'double') return mult === 2;
    return mult >= 2; // master
  }
  function validFinishDart(mode, mult) {
    if (mode === 'single') return true;
    if (mode === 'double') return mult === 2;
    return mult >= 2;
  }
  function isBustRemainder(mode, rest) {
    if (rest < 0) return true;
    if (rest === 1 && mode !== 'single') return true;
    return false;
  }

  class Game {
    constructor(config, names) {
      this.state = {
        config: Object.assign({ type: 'x01', start: 501, inMode: 'single', outMode: 'double', legsToWin: 1 }, config),
        players: names.map(pl => ({
          name: typeof pl === 'string' ? pl : pl.name, ai: (pl && pl.ai) || null, score: 0, isIn: false, legs: 0,
          totalPoints: 0, totalDarts: 0, legDarts: 0, n180: 0, n140: 0, n100: 0, highFinish: 0,
          lastVisit: null,
        })),
        current: 0, legStarter: 0, legNo: 1, finished: false, winner: null,
        visit: null,
      };
      this.history = [];
      this._resetLeg();
    }

    static fromJSON(obj) {
      const g = Object.create(Game.prototype);
      g.state = obj.state; g.history = obj.history || [];
      return g;
    }
    toJSON() { return { state: this.state, history: this.history.slice(-60) }; }

    get type() { return 'x01'; }
    get config() { return this.state.config; }
    get player() { return this.state.players[this.state.current]; }

    _resetLeg() {
      const s = this.state;
      s.players.forEach(p => {
        p.score = s.config.start;
        p.isIn = s.config.inMode === 'single';
        p.legDarts = 0;
        p.lastVisit = null;
      });
      s.current = s.legStarter;
      this._newVisit();
    }
    _newVisit() {
      const p = this.player;
      this.state.visit = { startScore: p.score, startIn: p.isIn, darts: [] };
    }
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

    /** Ein einzelner Dart. mult 1..3, num 0..20 oder 25. */
    dart(mult, num) {
      const s = this.state;
      if (s.finished) return [{ type: 'error', msg: 'Spiel ist beendet' }];
      this._snapshot();
      const p = this.player, v = s.visit, cfg = s.config;
      let value = mult * num;
      let opened = false;
      if (!p.isIn) {
        if (opens(cfg.inMode, mult, num)) { p.isIn = true; opened = true; }
        else value = 0;
      }
      const d = { mult, num, value, counted: p.isIn };
      v.darts.push(d);
      const rest = p.score - value;
      const events = [{ type: 'dart', dart: d, opened }];

      if (isBustRemainder(cfg.outMode, rest) || (rest === 0 && !validFinishDart(cfg.outMode, mult))) {
        return events.concat(this._endVisit({ bust: true }));
      }
      p.score = rest;
      if (rest === 0) return events.concat(this._endVisit({ checkout: true }));
      if (v.darts.length >= 3) return events.concat(this._endVisit({}));
      return events;
    }

    /** Gesamtpunktzahl einer Aufnahme (3 Darts). */
    total(score) {
      const s = this.state;
      if (s.finished) return [{ type: 'error', msg: 'Spiel ist beendet' }];
      if (s.visit.darts.length) return [{ type: 'error', msg: 'Aufnahme läuft bereits mit Einzeldarts' }];
      if (score < 0 || score > 180) return [{ type: 'error', msg: 'Ungültige Punktzahl' }];
      this._snapshot();
      const p = this.player, cfg = s.config;
      if (!p.isIn && score > 0) p.isIn = true; // Angesagte Punkte zählen ab dem Eröffnungs-Dart
      const rest = p.score - score;
      if (isBustRemainder(cfg.outMode, rest)) return this._endVisit({ bust: true, total: score });
      if (rest === 0) {
        if (!Checkout.canFinish(score, cfg.outMode, 3)) {
          return this._endVisit({ bust: true, total: score, reason: 'Mit ' + MODE_NAMES[cfg.outMode] + ' Out kein gültiges Finish' });
        }
        p.score = 0;
        return this._endVisit({ checkout: true, total: score });
      }
      p.score = rest;
      return this._endVisit({ total: score });
    }

    /** Aufnahme vorzeitig beenden (z. B. "weiter"). */
    next() {
      if (this.state.finished) return [];
      this._snapshot();
      return this._endVisit({});
    }

    /** Aufnahme als überworfen werten. */
    bust() {
      if (this.state.finished) return [];
      this._snapshot();
      return this._endVisit({ bust: true });
    }

    _endVisit(opts) {
      const s = this.state, p = this.player, v = s.visit, cfg = s.config;
      let score, dartsUsed;
      if (opts.total !== undefined) {
        score = opts.total;
        dartsUsed = opts.checkout ? (Checkout.suggest(score, cfg.outMode, 3) || [1, 2, 3]).length : 3;
      } else {
        score = v.startScore - p.score;
        dartsUsed = opts.checkout ? v.darts.length : 3;
      }
      if (opts.bust) {
        p.score = v.startScore;
        score = 0;
        dartsUsed = 3;
      }
      p.totalDarts += dartsUsed;
      p.legDarts += dartsUsed;
      p.totalPoints += score;
      if (score === 180) p.n180++;
      else if (score >= 140) p.n140++;
      else if (score >= 100) p.n100++;
      p.lastVisit = { score, bust: !!opts.bust, darts: v.darts.slice(), total: opts.total };

      const events = [{
        type: 'visit', player: s.current, name: p.name, score, bust: !!opts.bust,
        reason: opts.reason || null, remaining: p.score, checkout: !!opts.checkout,
      }];

      if (opts.checkout) {
        p.legs++;
        p.highFinish = Math.max(p.highFinish, v.startScore);
        const legEvent = { type: 'leg', legNo: s.legNo, player: s.current, name: p.name, darts: p.legDarts, finish: v.startScore };
        events.push(legEvent);
        if (p.legs >= cfg.legsToWin) {
          s.finished = true; s.winner = s.current;
          events.push({ type: 'match', player: s.current, name: p.name });
          return events;
        }
        s.legNo++;
        s.legStarter = (s.legStarter + 1) % s.players.length;
        this._resetLeg();
        events.push({ type: 'turn', player: s.current, name: this.player.name, remaining: this.player.score, newLeg: true });
        return events;
      }
      s.current = (s.current + 1) % s.players.length;
      this._newVisit();
      events.push({ type: 'turn', player: s.current, name: this.player.name, remaining: this.player.score });
      return events;
    }

    average(p) { return p.totalDarts ? (p.totalPoints / p.totalDarts) * 3 : 0; }

    checkoutHint() {
      const p = this.player, v = this.state.visit;
      if (!p.isIn) return null;
      const left = 3 - v.darts.length;
      return Checkout.suggest(p.score, this.config.outMode, left);
    }
  }

  const api = { Game, MODE_NAMES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DartEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
