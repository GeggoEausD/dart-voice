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
        config: Object.assign({ type: 'x01', start: 501, inMode: 'single', outMode: 'double', legsToWin: 1, setsToWin: 1 }, config),
        players: names.map(pl => ({
          name: typeof pl === 'string' ? pl : pl.name, ai: (pl && pl.ai) || null, score: 0, isIn: false,
          legs: 0, sets: 0, legsTotal: 0,
          totalPoints: 0, totalDarts: 0, legDarts: 0, legVisits: 0,
          first9Points: 0, first9Darts: 0, dartsAtDouble: 0, checkouts: 0,
          n180: 0, n140: 0, n100: 0, n60: 0, highFinish: 0, bestLeg: 0,
          lastVisit: null,
        })),
        current: 0, legStarter: 0, legNo: 1, setNo: 1, legsPlayed: 0, finished: false, winner: null,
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
        p.legVisits = 0;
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
      if (p.isIn && !opened && this.isDoubleChance(p.score)) d.atDouble = true;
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

    /** Steht der Spieler auf einem Rest, den er mit einem Dart beenden kann? */
    isDoubleChance(rest) {
      const out = this.state.config.outMode;
      if (out === 'single') return false;
      if (rest === 50 || (rest <= 40 && rest % 2 === 0 && rest >= 2)) return true;
      return out === 'master' && rest <= 60 && rest % 3 === 0;
    }

    /**
     * Welche Rückfragen braucht eine Summen-Eingabe für die Doppelquote?
     * Liefert { checkout: [mögliche Dart-Anzahlen] | null, doubles: maxDarts | 0 }.
     */
    totalInfoNeeded(score) {
      const p = this.player, cfg = this.state.config;
      if (cfg.outMode === 'single' || !p.isIn) return { checkout: null, doubles: 0 };
      const start = p.score, rest = start - score;
      if (rest === 0 && Checkout.canFinish(score, cfg.outMode, 3)) {
        const opts = [1, 2, 3].filter(k => Checkout.suggest(score, cfg.outMode, k));
        return { checkout: opts, doubles: 3 };
      }
      // Nachfragen nur, wenn realistisch aufs Doppel geworfen wurde: Rest vor der Aufnahme ≤ 50
      if (start <= 50 && Checkout.canFinish(start, cfg.outMode, 3)) return { checkout: null, doubles: 3 };
      return { checkout: null, doubles: 0 };
    }

    /**
     * Gesamtpunktzahl einer Aufnahme (3 Darts).
     * info: { checkoutDarts, doubleDarts } – optional, für Statistik.
     */
    total(score, info) {
      info = info || {};
      const s = this.state;
      if (s.finished) return [{ type: 'error', msg: 'Spiel ist beendet' }];
      if (s.visit.darts.length) return [{ type: 'error', msg: 'Aufnahme läuft bereits mit Einzeldarts' }];
      if (score < 0 || score > 180) return [{ type: 'error', msg: 'Ungültige Punktzahl' }];
      this._snapshot();
      const p = this.player, cfg = s.config;
      if (!p.isIn && score > 0) p.isIn = true; // Angesagte Punkte zählen ab dem Eröffnungs-Dart
      const rest = p.score - score;
      if (isBustRemainder(cfg.outMode, rest)) return this._endVisit({ bust: true, total: score, info });
      if (rest === 0) {
        if (!Checkout.canFinish(score, cfg.outMode, 3)) {
          return this._endVisit({ bust: true, total: score, reason: 'Mit ' + MODE_NAMES[cfg.outMode] + ' Out kein gültiges Finish' });
        }
        p.score = 0;
        return this._endVisit({ checkout: true, total: score, info });
      }
      p.score = rest;
      return this._endVisit({ total: score, info });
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
      let score, dartsUsed, atDouble;
      const info = opts.info || {};
      if (opts.total !== undefined) {
        score = opts.total;
        dartsUsed = opts.checkout ? (info.checkoutDarts || (Checkout.suggest(score, cfg.outMode, 3) || [1, 2, 3]).length) : 3;
        atDouble = info.doubleDarts !== undefined ? info.doubleDarts : (opts.checkout ? 1 : 0);
      } else {
        score = v.startScore - p.score;
        dartsUsed = opts.checkout ? v.darts.length : 3;
        atDouble = v.darts.filter(d => d.atDouble).length;
      }
      if (opts.checkout) atDouble = Math.max(1, Math.min(atDouble, dartsUsed));
      if (opts.bust) {
        p.score = v.startScore;
        score = 0;
        dartsUsed = 3;
      }
      p.totalDarts += dartsUsed;
      p.legDarts += dartsUsed;
      p.totalPoints += score;
      p.dartsAtDouble += atDouble;
      if (p.legVisits < 3) { p.first9Points += score; p.first9Darts += dartsUsed; }
      p.legVisits++;
      if (score === 180) p.n180++;
      else if (score >= 140) p.n140++;
      else if (score >= 100) p.n100++;
      else if (score >= 60) p.n60++;
      p.lastVisit = { score, bust: !!opts.bust, darts: v.darts.slice(), total: opts.total };

      const events = [{
        type: 'visit', player: s.current, name: p.name, score, bust: !!opts.bust,
        reason: opts.reason || null, remaining: p.score, checkout: !!opts.checkout,
      }];

      if (opts.checkout) {
        p.checkouts++;
        p.highFinish = Math.max(p.highFinish, v.startScore);
        p.bestLeg = p.bestLeg ? Math.min(p.bestLeg, p.legDarts) : p.legDarts;
        events.push({ type: 'leg', legNo: s.legNo, setNo: s.setNo, player: s.current, name: p.name, darts: p.legDarts, finish: v.startScore });
        if (winLeg(s, p, events)) return events;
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

  /**
   * Leg gewonnen: Legs/Sets zählen. Liefert true, wenn das Match vorbei ist.
   * Format: Wer zuerst legsToWin Legs hat, gewinnt das Set; wer zuerst setsToWin Sets hat, das Match.
   */
  function winLeg(s, p, events) {
    const cfg = s.config, idx = s.players.indexOf(p);
    p.legs++; p.legsTotal = (p.legsTotal || 0) + 1;
    s.legsPlayed = (s.legsPlayed || 0) + 1;
    if (p.legs >= cfg.legsToWin) {
      p.sets = (p.sets || 0) + 1;
      const setsToWin = cfg.setsToWin || 1;
      if (setsToWin > 1) events.push({ type: 'set', setNo: s.setNo, player: idx, name: p.name });
      if (p.sets >= setsToWin) {
        s.finished = true; s.winner = idx;
        events.push({ type: 'match', player: idx, name: p.name });
        return true;
      }
      s.players.forEach(o => { o.legs = 0; });
      s.setNo = (s.setNo || 1) + 1;
      s.legNo = 1;
    } else {
      s.legNo++;
    }
    s.legStarter = (s.legStarter + 1) % s.players.length;
    return false;
  }

  const api = { Game, MODE_NAMES, winLeg };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DartEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
