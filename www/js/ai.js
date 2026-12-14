/*
 * Computergegner.
 * Jeder Wurf wird auf einer maßstabsgetreuen Dartscheibe (Maße in mm) simuliert:
 * Der Computer zielt auf die Mitte des gewünschten Feldes, der Treffer streut
 * normalverteilt um diesen Punkt. Die Stärke bestimmt die Streuung.
 */
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const Checkout = isNode ? require('./checkout.js') : root.DartCheckout;

  // Reihenfolge im Uhrzeigersinn, 20 oben
  const ORDER = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
  const R = { bull: 6.35, outer: 15.9, tripleIn: 99, tripleOut: 107, doubleIn: 162, doubleOut: 170 };

  // Streuung (Standardabweichung je Achse, mm) – kalibriert auf den 3-Dart-Average
  const LEVELS = {
    1: { name: 'Anfänger', sigma: 32, avg: '≈ 25' },
    2: { name: 'Hobby', sigma: 20, avg: '≈ 40' },
    3: { name: 'Vereinsspieler', sigma: 14, avg: '≈ 55' },
    4: { name: 'Profi', sigma: 9.5, avg: '≈ 80' },
    5: { name: 'Weltklasse', sigma: 7, avg: '≈ 95' },
  };

  function gauss(rand) {
    let u = 0, v = 0;
    while (u === 0) u = rand();
    while (v === 0) v = rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  function aimPoint(mult, num) {
    if (num === 25) return { x: 0, y: 0 };
    const i = ORDER.indexOf(num);
    const ang = (90 - i * 18) * Math.PI / 180;
    const r = mult === 3 ? 103 : mult === 2 ? 166 : 135;
    return { x: r * Math.cos(ang), y: r * Math.sin(ang) };
  }

  function hitAt(x, y) {
    const r = Math.hypot(x, y);
    if (r <= R.bull) return { mult: 2, num: 25 };
    if (r <= R.outer) return { mult: 1, num: 25 };
    if (r > R.doubleOut) return { mult: 1, num: 0 };
    let deg = Math.atan2(y, x) * 180 / Math.PI; // 0 = rechts, gegen Uhrzeigersinn
    let fromTop = (90 - deg + 360 + 9) % 360;   // im Uhrzeigersinn ab 20, Segment zentriert
    const num = ORDER[Math.floor(fromTop / 18) % 20];
    const mult = r >= R.tripleIn && r <= R.tripleOut ? 3 : r >= R.doubleIn ? 2 : 1;
    return { mult, num };
  }

  function throwAt(target, level, rand) {
    rand = rand || Math.random;
    const sigma = (LEVELS[level] || LEVELS[3]).sigma;
    const a = aimPoint(target.mult, target.num);
    return hitAt(a.x + gauss(rand) * sigma, a.y + gauss(rand) * sigma);
  }

  function parseLabel(l) {
    if (l === 'Bull') return { mult: 2, num: 25 };
    if (l === '25') return { mult: 1, num: 25 };
    return { mult: l[0] === 'T' ? 3 : l[0] === 'D' ? 2 : 1, num: parseInt(l.slice(1), 10) };
  }

  // ---------- X01-Taktik ----------
  function chooseX01(game) {
    const p = game.player, cfg = game.config, v = game.state.visit;
    const left = 3 - v.darts.length;
    if (!p.isIn) return cfg.inMode === 'double' ? { mult: 2, num: 20 } : { mult: 3, num: 20 };
    const rest = p.score;
    let route = Checkout.suggest(rest, cfg.outMode, left) || Checkout.suggest(rest, cfg.outMode, 3);
    if (route) return parseLabel(route[0]);
    // Kein Finish möglich: punkten, aber nicht überwerfen
    if (rest > 60 + 1) return { mult: 3, num: rest - 60 >= 2 ? 20 : 19 };
    for (let n = 20; n >= 1; n--) {
      const r2 = rest - n;
      if (r2 >= 2 && (cfg.outMode === 'single' || r2 <= 40 && r2 % 2 === 0)) return { mult: 1, num: n };
    }
    return { mult: 1, num: 1 };
  }

  // ---------- Cricket-Taktik ----------
  function chooseCricket(game) {
    const s = game.state, p = game.player;
    const others = s.players.filter(o => o !== p);
    const cut = s.config.variant === 'cutthroat';
    const targets = game.targets;
    const aim = n => (n === 25 ? { mult: 2, num: 25 } : { mult: 3, num: n });
    const scorable = targets.filter(n => p.marks[n] >= 3 && others.some(o => o.marks[n] < 3));
    const behind = cut ? others.some(o => p.points > o.points) : others.some(o => o.points > p.points);
    // 1) Im Rückstand: auf eigene, beim Gegner offene Zahl punkten
    if (behind && scorable.length) return aim(scorable[0]);
    // 2) Höchste eigene offene Zahl schließen (bevorzugt solche, die ein Gegner schon zu hat)
    const open = targets.filter(n => p.marks[n] < 3);
    const danger = open.filter(n => others.some(o => o.marks[n] >= 3));
    if (danger.length) return aim(danger[0]);
    if (open.length) return aim(open[0]);
    if (scorable.length) return aim(scorable[0]);
    return aim(20);
  }

  function chooseTarget(game) {
    return game.type === 'cricket' ? chooseCricket(game) : chooseX01(game);
  }

  /** Nächster Wurf des Computers: { target, hit } */
  function nextThrow(game, rand) {
    const level = (game.player.ai && game.player.ai.level) || 3;
    const target = chooseTarget(game);
    return { target, hit: throwAt(target, level, rand) };
  }

  const api = { LEVELS, ORDER, nextThrow, throwAt, hitAt, aimPoint, chooseTarget };
  if (isNode) module.exports = api;
  else root.DartAI = api;
})(typeof window !== 'undefined' ? window : globalThis);
