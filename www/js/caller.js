/*
 * Caller: baut Ansagen im Stil eines Darts-Callers.
 * Jede Ansage besteht aus Teilen { text, rate, pitch, volume }, damit z. B.
 * eine 180 lauter, langsamer und höher gesprochen wird als ein „Kein Score“.
 * Sprachen: 'de' (Deutsch) und 'en' (englischer Caller-Stil).
 */
(function (root) {
  'use strict';

  const pick = list => list[Math.floor(Math.random() * list.length)];
  const part = (text, mood) => Object.assign({ text }, MOODS[mood || 'normal']);

  // Tempo / Tonhöhe / Lautstärke je Stimmung
  const MOODS = {
    calm: { rate: 0.98, pitch: 0.92, volume: 0.9 },
    normal: { rate: 1.0, pitch: 1.0, volume: 1.0 },
    up: { rate: 0.95, pitch: 1.1, volume: 1.0 },
    excited: { rate: 0.88, pitch: 1.2, volume: 1.0 },
    huge: { rate: 0.74, pitch: 1.32, volume: 1.0 },
    build: { rate: 0.86, pitch: 1.12, volume: 1.0 },
    low: { rate: 0.95, pitch: 0.86, volume: 0.95 },
  };

  const ORD_EN = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth', 'twenty-first'];
  const ORD_DE = ['erste', 'zweite', 'dritte', 'vierte', 'fünfte', 'sechste', 'siebte', 'achte', 'neunte', 'zehnte', 'elfte', 'zwölfte', 'dreizehnte', 'vierzehnte', 'fünfzehnte', 'sechzehnte', 'siebzehnte', 'achtzehnte', 'neunzehnte', 'zwanzigste', 'einundzwanzigste'];

  const T = {
    de: {
      s180: () => [part('Einhundert…', 'build'), part('achtzig!', 'huge')],
      score: s => {
        if (s >= 140) return [part(s + '!', 'excited')];
        if (s >= 100) return [part(s + '!', 'up')];
        if (s === 26) return [part(pick(['Sechsundzwanzig.', 'Sechsundzwanzig – der Klassiker.']), 'calm')];
        if (s < 20) return [part(String(s), 'calm')];
        return [part(String(s))];
      },
      noScore: () => [part(pick(['Kein Score.', 'Leider nichts.', 'Kein Score!']), 'low')],
      bust: () => [part(pick(['Überworfen!', 'Zu viel – überworfen.', 'Bust!']), 'low')],
      gameOn: (name, multi) => [part((multi ? name + ' beginnt. ' : '') + 'Game on!', 'up')],
      require: (name, n, multi) => [part((multi ? name + ', ' : '') + pick(['du brauchst ', 'du brauchst ', 'noch ']) + n + '.', 'normal')],
      rest: (name, n, multi) => [part((multi ? name + ', ' : '') + n + '.', 'normal')],
      next: name => [part(name + '.', 'normal')],
      legShot: (name, legNo, finish) => {
        const p = [part('Game Shot!', 'excited'), part('Das ' + (ORD_DE[legNo - 1] || legNo + '.') + ' Leg geht an ' + name + '.', 'up')];
        if (finish >= 100) p.push(part(pick(['Was für ein Finish – ' + finish + '!', finish + ' gecheckt!']), 'excited'));
        return p;
      },
      setShot: (name, setNo) => [part('Game Shot…', 'build'), part('and the Set!', 'huge'), part('Das ' + (ORD_DE[setNo - 1] || setNo + '.') + ' Set geht an ' + name + '.', 'up')],
      matchShot: (name, finish) => {
        const p = [part('Game Shot…', 'build'), part('and the Match!', 'huge'), part(name + ' gewinnt!', 'excited')];
        if (finish >= 100) p.push(part('Mit ' + finish + ' ausgecheckt!', 'up'));
        return p;
      },
      marks: (m, pts) => {
        if (m === 0) return [part(pick(['Keine Marks.', 'Nichts getroffen.']), 'low')];
        if (m === 9) return [part('Neun Marks!', 'huge'), part('Perfekte Runde!', 'excited')];
        const t = m + (m === 1 ? ' Mark' : ' Marks') + (pts ? ', ' + pts + ' Punkte' : '');
        return [part(t + (m >= 5 ? '!' : '.'), m >= 7 ? 'excited' : m >= 5 ? 'up' : 'normal')];
      },
      undo: (name, n) => [part('Korrigiert. ' + name + (n !== null ? ', ' + n : '') + '.', 'calm')],
      sample: () => [part('Einhundert…', 'build'), part('achtzig!', 'huge'), part('Spieler 2, du brauchst 32.', 'normal')],
    },
    en: {
      s180: () => [part('One hundred…', 'build'), part('and eighty!', 'huge')],
      score: s => {
        if (s >= 140) return [part(s + '!', 'excited')];
        if (s >= 100) return [part(s + '!', 'up')];
        if (s === 26) return [part(pick(['Twenty-six.', 'Bed and breakfast.']), 'calm')];
        if (s < 20) return [part(String(s), 'calm')];
        return [part(String(s))];
      },
      noScore: () => [part('No score.', 'low')],
      bust: () => [part(pick(['Bust!', 'No score – bust.']), 'low')],
      gameOn: (name, multi) => [part((multi ? name + ' to throw first. ' : '') + 'Game on!', 'up')],
      require: (name, n, multi) => [part((multi ? name + ', ' : '') + 'you require ' + n + '.', 'normal')],
      rest: (name, n, multi) => [part((multi ? name + ', ' : '') + n + ' left.', 'normal')],
      next: name => [part(name + '.', 'normal')],
      legShot: (name, legNo, finish) => {
        const p = [part('Game shot,', 'excited'), part('and the ' + (ORD_EN[legNo - 1] || legNo + 'th') + ' leg!', 'up'), part(name + '.', 'up')];
        if (finish >= 100) p.push(part('What a ' + finish + ' checkout!', 'excited'));
        return p;
      },
      setShot: (name, setNo) => [part('Game shot…', 'build'), part('and the ' + (ORD_EN[setNo - 1] || setNo + 'th') + ' set!', 'huge'), part(name + '.', 'up')],
      matchShot: (name, finish) => {
        const p = [part('Game shot…', 'build'), part('and the match!', 'huge'), part(name + ' wins!', 'excited')];
        if (finish >= 100) p.push(part('With a ' + finish + ' checkout!', 'up'));
        return p;
      },
      marks: (m, pts) => {
        if (m === 0) return [part('No marks.', 'low')];
        if (m === 9) return [part('Nine marks!', 'huge'), part('White horse!', 'excited')];
        const t = m + (m === 1 ? ' mark' : ' marks') + (pts ? ', ' + pts + ' points' : '');
        return [part(t + (m >= 5 ? '!' : '.'), m >= 7 ? 'excited' : m >= 5 ? 'up' : 'normal')];
      },
      undo: (name, n) => [part('Corrected. ' + name + (n !== null ? ', ' + n : '') + '.', 'calm')],
      sample: () => [part('One hundred…', 'build'), part('and eighty!', 'huge'), part('Player two, you require 32.', 'normal')],
    },
  };

  /** Liefert die Ansage-Teile für eine Liste von Spiel-Ereignissen. */
  function announce(events, ctx) {
    const L = T[ctx.lang] || T.de;
    const out = [];
    const isMatch = events.some(e => e.type === 'match');
    const isSet = events.some(e => e.type === 'set');
    for (const e of events) {
      if (e.type === 'visit') {
        if (e.cricket) { if (!e.checkout) out.push(...L.marks(e.marks, e.points)); }
        else if (e.bust) out.push(...L.bust());
        else if (!e.checkout) out.push(...(e.score === 180 ? L.s180() : e.score === 0 ? L.noScore() : L.score(e.score)));
      }
      if (e.type === 'leg' && !isMatch && !isSet) out.push(...L.legShot(e.name, e.legNo || 1, e.finish || 0));
      if (e.type === 'set' && !isMatch) out.push(...L.setShot(e.name, e.setNo || 1));
      if (e.type === 'match') {
        const leg = events.find(x => x.type === 'leg');
        out.push(...L.matchShot(e.name, (leg && leg.finish) || 0));
      }
      if (e.type === 'turn') {
        const multi = ctx.players > 1;
        if (ctx.cricket) { if (multi) out.push(...L.next(e.name)); }
        else if (ctx.callRest) {
          out.push(...(e.finishable && !e.ai ? L.require(e.name, e.remaining, multi) : L.rest(e.name, e.remaining, multi)));
        } else if (multi) out.push(...L.next(e.name));
      }
    }
    return out;
  }

  const api = { announce, T, MOODS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DartCaller = api;
})(typeof window !== 'undefined' ? window : globalThis);
