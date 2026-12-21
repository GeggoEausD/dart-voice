(function () {
  'use strict';
  const { Game, MODE_NAMES } = window.DartEngine;
  const { CricketGame } = window.DartCricket;
  const AI = window.DartAI;
  const P = window.DartParser;
  const Caller = window.DartCaller;
  const Stats = window.DartStats;
  const Checkout = window.DartCheckout;
  const T = window.DartTournament;
  const Net = window.DartNet;
  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));

  const LS_SETTINGS = 'dartvoice.settings';
  const LS_GAME = 'dartvoice.game';
  const LS_HISTORY = 'dartvoice.history';
  const QUICK_SCORES = [26, 41, 45, 60, 81, 85, 95, 100, 140, 180];

  const defaults = {
    players: [{ name: 'Spieler 1', ai: null }, { name: 'Computer (Vereinsspieler)', ai: { level: 3 } }],
    type: 'x01', start: 501, inMode: 'single', outMode: 'double', variant: 'standard',
    legsToWin: 3, setsToWin: 1, handsFree: true, tts: true, callRest: true,
    callerLang: 'de', voice_de: '', voice_en: '', expressive: true,
    inputMode: 'total', askDoubles: true,
  };
  let settings = Object.assign({}, defaults, load(LS_SETTINGS));
  settings.players = settings.players.map(p => (typeof p === 'string' ? { name: p, ai: null } : p));

  let game = null;
  let mult = 1;
  let totalBuf = '';
  let aiTimer = null;
  let inputMode = settings.inputMode;
  let pendingAsk = null;
  let statsType = 'x01';
  let statsPlayer = null;
  let online = null; // laufendes Online-Match (Turnier)
  let voiceErr = false;

  function load(k) { try { return JSON.parse(localStorage.getItem(k)) || null; } catch (e) { return null; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* voll */ } }
  function saveSettings() { save(LS_SETTINGS, settings); }
  function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  const history = () => load(LS_HISTORY) || [];

  const L = () => Caller.T[settings.callerLang] || Caller.T.de;
  const isCricket = () => game && game.type === 'cricket';
  const aiTurn = () => game && !game.state.finished && !!game.player.ai;
  const hasHuman = () => game && game.state.players.some(p => !p.ai);
  const myTurn = () => !online || (online.me >= 0 && game.state.current === online.me && !game.state.finished);
  const notMyTurnMsg = () => (online && online.me < 0 ? 'Du schaust nur zu' : game.player.name + ' ist am Zug');

  function makeGame(config, players) {
    return config.type === 'cricket' ? new CricketGame(config, players) : new Game(config, players);
  }
  function gameFromJSON(obj) {
    return obj.state.config.type === 'cricket' ? CricketGame.fromJSON(obj) : Game.fromJSON(obj);
  }

  // ================= Navigation =================
  function show(id) {
    $$('.screen').forEach(s => s.classList.toggle('active', s.id === id));
    document.body.classList.toggle('no-tabs', ['setup', 'game', 'tcreate', 'tview'].includes(id));
    $$('.tabbar button').forEach(b => b.classList.toggle('active', b.dataset.tab === id));
    window.scrollTo(0, 0);
    if (id === 'home') renderHome();
    if (id === 'setup') renderSetup();
    if (id === 'stats') renderStats();
    if (id === 'settings') renderSettings();
    window.DartOnline.onShow(id);
  }

  // ================= Voice =================
  const voice = new window.DartVoice.Voice({
    lang: 'de-DE',
    onResult: handleSpeech,
    onPartial: t => setTranscript('„' + esc(t) + '“', ''),
    onState: setMicState,
    onError: msg => { voiceErr = true; setTranscript(esc(msg), 'err'); toast(msg); },
  });

  /** Wann ist eine Spracheingabe vollständig? Bestimmt, wie lange nach dem Sprechen gewartet wird. */
  voice.judge = text => {
    if (pendingAsk) {
      const n = askNumber(text);
      return n !== null && pendingAsk.values.includes(n) ? { delay: 250 } : { delay: 900 };
    }
    if (!P.tokenize(text).length) return { ignore: true };          // nur Füllwörter
    const r = P.parse(text);
    if (!r.ok) return { delay: 1000 };
    if (r.commands.length && !r.darts.length && r.total === null) return { delay: 250 };
    if (r.total !== null) {
      const n = P.normalize(text);
      return { delay: /hundert$/.test(n) || /(^| )(100|1|ein|eins)$/.test(n) ? 900 : 450 };      // „hundert…“ geht evtl. weiter
    }
    if (r.darts.length >= 3 || r.commands.length) return { delay: 300 };
    return { delay: 800 };                                          // evtl. folgen weitere Darts
  };

  function setMicState(st) {
    const m = $('#micBtn');
    m.classList.toggle('starting', st === 'starting');
    m.classList.toggle('listening', st === 'listening');
    m.classList.toggle('speaking', st === 'speaking');
    $('#handsFreeBtn').classList.toggle('on', settings.handsFree);
    if (st === 'listening' && voiceErr) { voiceErr = false; setTranscript('Ich höre zu …', ''); }
    else if (st === 'listening' && !$('#transcript').classList.contains('ok') && !$('#transcript').classList.contains('err')) {
      setTranscript('Ich höre zu …', '');
    }
  }
  function setTranscript(html, cls) {
    const t = $('#transcript');
    t.innerHTML = html;
    t.className = 'transcript ' + (cls || '');
  }

  function applyVoiceSettings() {
    voice.ttsEnabled = settings.tts;
    voice.expressive = settings.expressive;
    voice.voiceLang = settings.callerLang === 'en' ? 'en-GB' : 'de-DE';
    voice.voiceId = settings['voice_' + settings.callerLang] || null;
  }

  async function handleSpeech(alts) {
    if (!game || !$('#game').classList.contains('active')) return;
    // Offene Rückfrage (Darts aufs Doppel / Checkout-Darts) per Sprache beantworten
    if (pendingAsk) {
      for (const a of alts) {
        const n = askNumber(a);
        if (n !== null && pendingAsk.values.includes(n)) { answerAsk(n); return; }
      }
      if (alts.some(a => P.parse(a).commands.includes('undo'))) { answerAsk(null); return; }
      setTranscript('„' + esc(alts[0]) + '“ – bitte eine Zahl sagen', 'err');
      return;
    }
    const r = P.parseAlternatives(alts);
    const heard = '„' + esc(r.text || alts[0]) + '“';
    if (!r.ok) {
      setTranscript(heard + ' – ' + esc(r.error), 'err');
      vibrate(80);
      if (r.error && !/Nicht verstanden|Nichts erkannt/.test(r.error)) await voice.say(r.error);
      return;
    }
    const cmds = r.commands;
    if (cmds.includes('undo') && !r.darts.length && r.total === null) {
      const ev = undo();
      if (ev.some(e => e.type === 'error')) { setTranscript(heard + ' – ' + esc(ev[0].msg), 'err'); return; }
      setTranscript(heard + ' → <b>Rückgängig</b>', 'ok');
      render(); persist();
      const p = game.player;
      await voice.say(L().undo(p.name, isCricket() ? null : p.score));
      scheduleAI();
      return;
    }
    if (aiTurn()) { setTranscript(heard + ' – der Computer ist am Zug', 'err'); return; }
    if (!myTurn()) { setTranscript(heard + ' – ' + esc(notMyTurnMsg()), 'err'); return; }

    let darts = r.darts, total = r.total;
    if (isCricket() && total !== null) {
      if ((total >= 15 && total <= 20) || total === 25) darts = [{ mult: 1, num: total }];
      else if (total === 50) darts = [{ mult: 2, num: 25 }];
      else if (total === 0) darts = [{ mult: 1, num: 0 }, { mult: 1, num: 0 }, { mult: 1, num: 0 }];
      else { setTranscript(heard + ' – im Cricket bitte die Darts einzeln ansagen', 'err'); await voice.say('Bitte die Darts einzeln ansagen'); return; }
      total = null;
    }

    if (total !== null) {
      setTranscript(heard + ' → <b>' + total + ' Punkte</b>', 'ok');
      submitTotal(total); // nicht abwarten: eine Rückfrage wird per Sprache beantwortet
      return;
    }
    let events = [];
    let label = '';
    if (darts.length) {
      const startPlayer = game.state.current, startLeg = game.state.legsPlayed;
      const done = [];
      for (const d of darts) {
        events = events.concat(act({ t: 'dart', m: d.mult, n: d.num }));
        done.push(P.dartLabel(d));
        if (game.state.current !== startPlayer || game.state.legsPlayed !== startLeg || game.state.finished) break;
      }
      label = done.join(' · ');
    }
    const ended = events.some(e => e.type === 'visit');
    if (cmds.includes('bust') && !ended && !isCricket()) { events = events.concat(act({ t: 'bust' })); label += (label ? ' · ' : '') + 'Überworfen'; }
    else if ((cmds.includes('next') || cmds.includes('bust')) && !ended) { events = events.concat(act({ t: 'next' })); label += (label ? ' · ' : '') + 'Weiter'; }
    const err = events.find(e => e.type === 'error');
    setTranscript(heard + (err ? ' – ' + esc(err.msg) : ' → <b>' + esc(label) + '</b>'), err ? 'err' : 'ok');
    await afterAction(events);
  }

  function askNumber(text) {
    const n = P.normalize(text);
    if (/^(null|keiner|keine|kein|nichts|none|zero|no)\b/.test(n)) return 0;
    if (/^(ein|einen|einer|einmal|one)\b/.test(n)) return 1;
    const t = P.tokenize(text).find(x => x.t === 'num' || x.t === 'miss');
    if (!t) return null;
    return t.t === 'miss' ? 0 : t.v;
  }

  // ================= Rückfragen (Doppelquote) =================
  function ask(title, text, options, speak) {
    return new Promise(resolve => {
      pendingAsk = { resolve, values: options.filter(o => !o.disabled).map(o => o.value) };
      $('#askTitle').textContent = title;
      $('#askText').textContent = text;
      $('#askOpts').innerHTML = options.map(o => '<button data-v="' + o.value + '"' + (o.disabled ? ' disabled' : '') + '>' + o.label + '</button>').join('');
      $('#askOpts').style.gridTemplateColumns = 'repeat(' + options.length + ', minmax(0, 1fr))';
      openOverlay('ask');
      if (speak && voice.listening) voice.say(speak);
    });
  }
  function answerAsk(v) {
    if (!pendingAsk) return;
    const r = pendingAsk.resolve;
    pendingAsk = null;
    $('#ask').classList.remove('open');
    r(v);
  }

  async function submitTotal(score) {
    if (!game || aiTurn()) return;
    if (!myTurn()) { toast(notMyTurnMsg()); return; }
    if (score > 180 || P.IMPOSSIBLE_TOTALS.has(score)) { toast(score + ' ist nicht möglich'); return; }
    if (game.state.visit.darts.length) { toast('Aufnahme läuft bereits mit Einzel-Darts'); return; }
    const info = {};
    if (settings.askDoubles) {
      const need = game.totalInfoNeeded(score);
      const de = settings.callerLang !== 'en';
      if (need.checkout) {
        let k = need.checkout[0];
        if (need.checkout.length > 1) {
          k = await ask('Checkout ' + score + '!', 'Wie viele Darts hast du für den Checkout gebraucht?',
            [1, 2, 3].map(v => ({ value: v, label: v, disabled: !need.checkout.includes(v) })), de ? 'Wie viele Darts?' : 'How many darts?');
          if (k === null) return;
        }
        info.checkoutDarts = k;
        if (k > 1) {
          const d = await ask('Darts aufs Doppel', 'Wie viele Darts hast du aufs Doppel geworfen?',
            [1, 2, 3].map(v => ({ value: v, label: v, disabled: v > k })), de ? 'Darts aufs Doppel?' : 'Darts at double?');
          if (d === null) return;
          info.doubleDarts = d;
        } else info.doubleDarts = 1;
      } else if (need.doubles) {
        const d = await ask('Darts aufs Doppel', 'Wie viele Darts hast du in dieser Aufnahme aufs Doppel geworfen?',
          [0, 1, 2, 3].map(v => ({ value: v, label: v })), de ? 'Darts aufs Doppel?' : 'Darts at double?');
        if (d === null) return;
        info.doubleDarts = d;
      }
    }
    if (!game || aiTurn() || !myTurn()) return;
    await afterAction(act({ t: 'total', s: score, i: info }));
  }

  /** Rückgängig – gegen den Computer bis zum letzten eigenen Wurf. */
  function undo() {
    if (online) return undoOnline();
    clearTimeout(aiTimer); aiTimer = null;
    if (game.state.finished && game.state.savedId) removeHistory(game.state.savedId);
    const ev = game.undo();
    if (ev.some(e => e.type === 'error')) return ev;
    if (hasHuman()) while (game.player.ai && game.canUndo()) game.undo();
    closeOverlays();
    return ev;
  }


  // ================= Online-Match (Turnier) =================
  /** Jede Eingabe läuft hierüber: lokal anwenden und im Online-Match ins gemeinsame Protokoll schreiben. */
  function act(a) {
    if (!myTurn()) return [{ type: 'error', msg: notMyTurnMsg() }];
    const ev = T.applyAction(game, a);
    if (online && !ev.some(e => e.type === 'error')) pushAction(a);
    return ev;
  }
  const normLog = raw => (!raw ? [] : Array.isArray(raw) ? raw.filter(Boolean) : Object.keys(raw).sort((x, y) => x - y).map(k => raw[k]));

  function pushAction(a) {
    const o = online;
    a.k = Math.random().toString(36).slice(2, 10);
    a.by = o.uid;
    if (a.i && !Object.keys(a.i).length) delete a.i;
    const expected = o.log.length;
    o.log.push(a);
    Net.backend.transaction(o.path + '/log', cur => {
      if (cur == null) return expected === 0 ? [a] : null;
      const arr = normLog(cur);
      if (arr.length !== expected) return undefined;
      return arr.concat([a]);
    }).then(r => {
      if (!r.committed && online === o) { toast('Eingabe kollidiert – Stand wird neu geladen'); resync(); }
    }).catch(e => { if (online === o) { toast(Net.errorText(e)); resync(); } });
  }
  function resync() {
    const o = online;
    if (o) Net.backend.get(o.path + '/log').then(l => { if (online === o) onLog(l, true); }).catch(() => {});
  }
  function canUndoOnline() {
    const last = online.log[online.log.length - 1];
    return online.me >= 0 && !game.state.finished && !!last && last.by === online.uid;
  }
  function undoOnline() {
    const o = online;
    if (o.me < 0) return [{ type: 'error', msg: 'Du schaust nur zu' }];
    if (game.state.finished) return [{ type: 'error', msg: 'Das Match ist beendet' }];
    if (!canUndoOnline()) return [{ type: 'error', msg: 'Nur deine eigene letzte Eingabe kann zurückgenommen werden' }];
    if (pendingAsk) answerAsk(null);
    const last = o.log.pop();
    game = T.replay(o.config, o.names, o.log);
    Net.backend.transaction(o.path + '/log', cur => {
      const arr = normLog(cur);
      if (!arr.length || arr[arr.length - 1].k !== last.k) return undefined;
      return arr.slice(0, -1);
    }).then(r => { if (!r.committed && online === o) resync(); }).catch(() => resync());
    closeOverlays();
    return [{ type: 'undo' }];
  }

  function onLog(raw, force) {
    const o = online;
    if (!o) return;
    const log = normLog(raw);
    const mine = o.log;
    const prefix = mine.length <= log.length && mine.every((a, i) => log[i] && log[i].k === a.k);
    if (!o.loaded || force || !prefix) {
      const first = !o.loaded;
      const wasUndo = !first && log.length < mine.length && log.every((a, i) => a.k === mine[i].k);
      o.log = log.slice();
      o.loaded = true;
      if (pendingAsk && !first) answerAsk(null);
      game = T.replay(o.config, o.names, o.log);
      render();
      const p = game.player;
      if (game.state.finished) {
        if (o.me >= 0) reportResult();
        if (first || !$('#result').classList.contains('open')) showResult(Stats.matchRecord(game), 'end');
      } else if (first) {
        voice.say(log.length ? [{ text: p.name + (isCricket() ? '' : ', ' + p.score) + '.' }] : L().gameOn(p.name, true));
      } else if (wasUndo) {
        toast('Korrigiert');
        voice.say(L().undo(p.name, isCricket() ? null : p.score));
      }
      return;
    }
    const fresh = log.slice(mine.length);
    if (!fresh.length) return;
    let ev = [];
    fresh.forEach(a => { ev = ev.concat(T.applyAction(game, a)); o.log.push(a); });
    const thrower = fresh[0].by !== o.uid;
    if (thrower) {
      const f = fresh[fresh.length - 1];
      setTranscript(esc(o.names[o.uids.indexOf(f.by)] || '') + ': <b>' + (f.t === 'total' ? f.s + ' Punkte' : f.t === 'dart' ? P.dartLabel({ mult: f.m, num: f.n }) : f.t === 'bust' ? 'Überworfen' : 'Weiter') + '</b>', 'ok');
    }
    afterAction(ev);
  }

  function reportResult() {
    const o = online;
    if (!o || o.me < 0 || !game.state.finished) return;
    const res = Object.assign(T.resultFromGame(game), { by: o.uid });
    Net.backend.transaction('t/' + o.code + '/results/' + o.mid, cur => (cur ? undefined : res)).catch(e => toast(Net.errorText(e)));
  }

  function playMatch(o) {
    stopOnline();
    clearTimeout(aiTimer); aiTimer = null;
    if (pendingAsk) answerAsk(null);
    const b = Net.backend;
    online = {
      code: o.code, mid: o.mid, path: 't/' + o.code + '/games/' + o.mid, config: o.config, names: o.names, uids: o.uids,
      me: o.me, uid: b.uid, round: o.title.split(' · ').pop(), log: [], loaded: false, here: {}, subs: [],
    };
    game = T.replay(o.config, o.names, []);
    applyVoiceSettings();
    inputMode = isCricket() ? 'darts' : settings.inputMode;
    totalBuf = ''; $('#totalDisplay').textContent = '0';
    show('game');
    closeOverlays();
    render();
    window.DartVoice.keepAwake(true);
    setTranscript(o.me < 0 ? 'Live: ' + esc(o.names.join(' gegen ')) : 'Online-Match gegen ' + esc(o.names[1 - o.me]) + '. Sag oder tippe deinen Score, wenn du dran bist.', '');
    const on = online;
    on.subs.push(b.on(on.path + '/log', v => { if (online === on) onLog(v); }));
    on.subs.push(b.on(on.path + '/here', v => { if (online === on) { on.here = v || {}; render(); } }));
    on.subs.push(b.on('t/' + o.code + '/results/' + o.mid, v => {
      if (online !== on || !v || !v.manual || !game || game.state.finished) return;
      toast(v.manual ? 'Das Match wurde vom Host gewertet' : 'Das Match ist beendet', 'big');
      leaveGame();
    }));
    if (o.me >= 0) {
      on.subs.push(b.presence(on.path + '/here/' + on.uid));
      if (settings.handsFree && voice.supported && !voice.listening) voice.run(true);
    }
  }
  function stopOnline() {
    if (!online) return;
    online.subs.forEach(f => { try { f(); } catch (e) { /* egal */ } });
    online = null;
  }

  // ================= Computergegner =================
  function scheduleAI() {
    if (!aiTurn() || aiTimer || pendingAsk) return;
    aiTimer = setTimeout(aiStep, game.state.visit.darts.length ? 750 : 1100);
  }
  async function aiStep() {
    if (!aiTurn()) { aiTimer = null; return; }
    while (voice.speaking) await new Promise(r => setTimeout(r, 150));
    if (!aiTurn() || !$('#game').classList.contains('active')) { aiTimer = null; return; }
    const thrower = game.player.name;
    const { target, hit } = AI.nextThrow(game);
    const ev = game.dart(hit.mult, hit.num);
    setTranscript(esc(thrower) + ' zielt auf ' + P.dartLabel(target) + ' → <b>' + P.dartLabel(hit) + '</b>', 'ok');
    aiTimer = null;
    await afterAction(ev);
  }

  // ================= Nach jeder Eingabe =================
  async function afterAction(events) {
    for (const e of events) {
      if (e.type === 'error') { toast(e.msg); vibrate(80); }
      if (e.type === 'visit') {
        if (e.cricket) { if (!e.checkout && e.marks >= 5) toast(e.marks + ' Marks', 'big'); }
        else if (e.bust) { toast('Überworfen' + (e.reason ? ' – ' + e.reason : ''), 'bust'); vibrate([60, 60, 60]); }
        else if (!e.checkout && e.score >= 100) toast(String(e.score), 'big');
      }
      if (e.type === 'set' && !events.some(x => x.type === 'match')) toast('Set für ' + e.name + '!', 'big');
      else if (e.type === 'leg' && !events.some(x => x.type === 'match' || x.type === 'set')) toast('Game Shot! Leg für ' + e.name, 'big');
      if (e.type === 'turn' && !isCricket()) {
        const p = game.state.players[e.player];
        e.ai = !!p.ai;
        e.finishable = p.isIn && Checkout.canFinish(e.remaining, game.config.outMode, 3);
      }
    }
    if (events.some(e => e.type === 'match')) finishMatch();
    render();
    persist();
    const parts = Caller.announce(events, {
      lang: settings.callerLang, players: game.state.players.length, cricket: isCricket(), callRest: settings.callRest,
    });
    if (parts.length) await voice.say(parts);
    scheduleAI();
  }

  function finishMatch() {
    const rec = Stats.matchRecord(game);
    if (online) rec.mode += ' · Online';
    if (!online || online.me >= 0) {
      const h = history();
      h.unshift(rec);
      save(LS_HISTORY, h.slice(0, 300));
      game.state.savedId = rec.id;
    }
    if (online) reportResult();
    showResult(rec, 'end');
  }
  function removeHistory(id) { save(LS_HISTORY, history().filter(m => m.id !== id)); }

  // ================= Spiel-Rendering =================
  function render() {
    if (!game) return;
    const s = game.state, cfg = s.config;
    const fmt = (cfg.setsToWin || 1) > 1 ? 'Set ' + s.setNo + ' · Leg ' + s.legNo : 'Leg ' + s.legNo;
    $('#gameTitle').innerHTML = isCricket()
      ? '<b>Cricket</b> · ' + (cfg.variant === 'cutthroat' ? 'Cut Throat' : 'Standard') + '<br>' + fmt
      : '<b>' + cfg.start + '</b> · ' + MODE_NAMES[cfg.inMode] + ' In · ' + MODE_NAMES[cfg.outMode] + ' Out<br>' + fmt;
    if (online) $('#gameTitle').innerHTML = $('#gameTitle').innerHTML.replace('<br>', '<br><span class="online-tag">Online</span> ' + esc(online.round) + ' · ');
    if (isCricket()) renderCricketBoard(); else renderX01Board();

    const v = s.visit;
    const showSlots = isCricket() || inputMode === 'darts' || v.darts.length || aiTurn();
    $('#slots').classList.toggle('hidden', !showSlots);
    $('#slots').innerHTML = [0, 1, 2].map(i => {
      const d = v.darts[i];
      if (!d) return '<div class="slot">' + (i + 1) + '</div>';
      const cls = d.mult === 3 ? ' t' : d.mult === 2 ? ' d' : '';
      return '<div class="slot filled' + cls + (d.counted ? '' : ' nocount') + '">' + P.dartLabel(d) + '</div>';
    }).join('');

    const p = game.player;
    let info = '';
    if (s.finished) info = 'Spiel beendet';
    else if (isCricket()) {
      const open = game.targets.filter(t => p.marks[t] < 3).map(t => (t === 25 ? 'Bull' : t));
      info = (p.ai ? esc(p.name) + ' wirft … · ' : '') + (v.darts.length ? 'Aufnahme: ' + v.marks + ' Marks · ' : '') + (open.length ? 'Offen: ' + open.join(' ') : 'Alle Zahlen zu – Punkte holen!');
    } else if (!p.isIn) info = (p.ai ? esc(p.name) + ' wirft … · ' : '') + 'Noch nicht eröffnet – ' + MODE_NAMES[cfg.inMode] + ' In nötig';
    else if (p.ai) info = esc(p.name) + ' wirft …';
    else if (v.darts.length) info = 'Aufnahme: ' + (v.startScore - p.score);
    if (online && !s.finished && !myTurn()) {
      const opp = online.uids[s.current];
      const away = online.me >= 0 && !(online.here && online.here[opp]);
      info = (online.me < 0 ? '<span class="live-tag">Live</span> ' + esc(p.name) + ' wirft …' : 'Warte auf ' + esc(p.name) + ' …' + (away ? ' (noch nicht im Spiel)' : '')) +
        (v.darts.length && !isCricket() ? ' · Aufnahme: ' + (v.startScore - p.score) : '');
    }
    $('#visitInfo').innerHTML = info;

    $('#undoBtn').disabled = online ? !canUndoOnline() : !game.canUndo();
    $('#mTts').textContent = 'Sprachausgabe: ' + (voice.ttsEnabled ? 'an' : 'aus');
    $('#mBust').classList.toggle('hidden', isCricket());
    const mode = isCricket() ? 'darts' : inputMode;
    $('#inputSeg').style.visibility = isCricket() ? 'hidden' : '';
    $$('#inputSeg button').forEach(b => b.classList.toggle('active', b.dataset.input === mode));
    $('#padTotal').classList.toggle('hidden', mode !== 'total');
    $('#padDarts').classList.toggle('hidden', mode !== 'darts');
    $('.pad').classList.toggle('locked', aiTurn() || s.finished || !myTurn());
    document.body.classList.toggle('cricket-mode', isCricket());
    $('#handsFreeBtn').classList.toggle('on', settings.handsFree);
  }

  function aiBadge(p) { return p.ai ? '<span class="bot">KI ' + p.ai.level + '</span>' : ''; }
  function cardName(p) { return '<span class="nm">' + esc(p.ai ? p.name.replace(/\s*\(.*\)\s*$/, '') : p.name) + '</span>'; }

  function setsLegs(p) {
    const cfg = game.config;
    return (cfg.setsToWin || 1) > 1 ? 'S <b>' + (p.sets || 0) + '</b> · L <b>' + p.legs + '</b>' : 'Legs <b>' + p.legs + '</b>';
  }

  function renderX01Board() {
    const s = game.state, cfg = s.config;
    const n = s.players.length;
    const board = $('#board');
    board.className = 'board' + (n > 2 ? ' compact' : '');
    board.style.setProperty('--cols', n === 1 ? 1 : n <= 4 ? 2 : 3);
    board.innerHTML = s.players.map((p, i) => {
      const active = i === s.current && !s.finished;
      const lv = p.lastVisit;
      const last = lv ? (lv.bust ? '<b class="bust">Bust</b>' : '<b>' + lv.score + '</b>') : '<b>–</b>';
      let co = '';
      if (p.isIn && p.score <= 170) {
        const left = active ? 3 - s.visit.darts.length : 3;
        const route = Checkout.suggest(p.score, cfg.outMode, left);
        co = route ? route.join(' · ') : '';
      }
      return '<div class="pcard' + (active ? ' active' : '') + (p.isIn ? '' : ' notin') + '">' +
        '<div class="top-row"><span class="name">' + (i === s.legStarter ? '<i class="starter" title="Hat angeworfen"></i>' : '') + aiBadge(p) + cardName(p) + '</span><span class="sl">' + setsLegs(p) + '</span></div>' +
        '<div class="score">' + p.score + '</div>' +
        '<div class="co">' + co + '</div>' +
        '<div class="meta"><span><b>' + game.average(p).toFixed(1) + '</b>Ø</span><span><b>' + p.legDarts + '</b>Darts</span><span>' + last + 'Letzte</span></div>' +
        '</div>';
    }).join('');
  }

  const MARK = ['', '<span class="mk m1">/</span>', '<span class="mk m2">✕</span>', '<span class="mk m3">⊗</span>'];
  function renderCricketBoard() {
    const s = game.state;
    const board = $('#board');
    board.className = 'board cricket';
    const head = '<tr><th></th>' + s.players.map((p, i) =>
      '<th class="' + (i === s.current && !s.finished ? 'active' : '') + '"><div class="cn">' + aiBadge(p) + ' ' + cardName(p) + '</div>' +
      '<div class="cp">' + p.points + '</div><div class="cl">' + setsLegs(p).replace(/<\/?b>/g, '') + ' · MPR ' + game.average(p).toFixed(2) + '</div></th>').join('') + '</tr>';
    const rows = game.targets.map(t => {
      const dead = game.closedByAll(t);
      return '<tr class="' + (dead ? 'dead' : '') + '"><th>' + (t === 25 ? 'Bull' : t) + '</th>' +
        s.players.map((p, i) => '<td class="' + (i === s.current && !s.finished ? 'active' : '') + '">' + MARK[Math.min(3, p.marks[t])] + '</td>').join('') + '</tr>';
    }).join('');
    board.innerHTML = '<table class="cboard">' + head + rows + '</table>';
  }

  function persist() { if (game && !online) save(LS_GAME, game.toJSON()); }

  // ================= Ergebnis / Match-Statistik =================
  const ROWS_X01 = [
    ['Sets', p => p.sets, 'max', c => (c.setsToWin || 1) > 1],
    ['Legs', p => p.legsTotal, 'max'],
    ['3-Dart-Average', p => p.avg.toFixed(1), 'max'],
    ['First 9 Ø', p => p.first9.toFixed(1), 'max'],
    ['Checkout-Quote', p => (p.dartsAtDouble ? p.checkoutPct.toFixed(1) + ' %' : '–'), 'max', null, p => p.checkoutPct],
    ['Checkouts', p => p.checkouts + '/' + p.dartsAtDouble, null],
    ['180', p => p.n180, 'max'],
    ['140+', p => p.n140, 'max'],
    ['100+', p => p.n100, 'max'],
    ['60+', p => p.n60, 'max'],
    ['High Finish', p => p.highFinish || '–', 'max', null, p => p.highFinish],
    ['Bestes Leg', p => (p.bestLeg ? p.bestLeg + ' D' : '–'), 'min', null, p => p.bestLeg],
    ['Darts', p => p.darts, null],
  ];
  const ROWS_CR = [
    ['Sets', p => p.sets, 'max', c => (c.setsToWin || 1) > 1],
    ['Legs', p => p.legsTotal, 'max'],
    ['MPR', p => p.mpr.toFixed(2), 'max'],
    ['Marks', p => p.marks, 'max'],
    ['5+ Marks', p => p.n5, 'max'],
    ['7+ Marks', p => p.n7, 'max'],
    ['9 Marks', p => p.n9, 'max'],
    ['Bestes Leg', p => (p.bestLeg ? p.bestLeg + ' D' : '–'), 'min', null, p => p.bestLeg],
    ['Darts', p => p.darts, null],
  ];

  function statTable(rec) {
    const rows = rec.type === 'cricket' ? ROWS_CR : ROWS_X01;
    const head = '<tr><td></td>' + rec.players.map(p => '<th class="' + (p.won ? 'win' : '') + '">' + (p.won ? '🏆 ' : '') + esc(p.name) + '</th>').join('') + '</tr>';
    const body = rows.filter(r => !r[3] || r[3](rec.config)).map(r => {
      const raw = rec.players.map(p => (r[4] ? r[4](p) : parseFloat(r[1](p))) || 0);
      const valid = raw.filter(x => x > 0);
      const best = !r[2] || rec.players.length < 2 || !valid.length ? null : (r[2] === 'min' ? Math.min(...valid) : Math.max(...valid));
      return '<tr><td class="lbl" colspan="' + rec.players.length + '">' + r[0] + '</td></tr><tr>' +
        rec.players.map((p, i) => '<td class="' + (best !== null && raw[i] === best ? 'best' : '') + '">' + r[1](p) + '</td>').join('') + '</tr>';
    }).join('');
    return head.replace('<td></td>', '') + body;
  }

  function showResult(rec, mode) {
    const w = rec.players[rec.winner];
    $('#resTrophy').classList.toggle('hidden', mode === 'live');
    $('#resTitle').textContent = mode === 'live' ? 'Statistik (läuft)' : (w ? w.name + ' gewinnt!' : 'Match-Statistik');
    const d = rec.date.split('T');
    $('#resMode').textContent = rec.mode + (mode === 'history' ? ' · ' + d[0].split('-').reverse().join('.') + ' ' + d[1] : '');
    $('#resTable').innerHTML = statTable(rec);
    $('#resButtons').classList.toggle('hidden', mode !== 'end');
    $('#rematchBtn').classList.toggle('hidden', !!online);
    $('#winUndoBtn').classList.toggle('hidden', !!online);
    $('#homeBtn').textContent = online ? 'Zum Turnier' : 'Zur Startseite';
    $('#resClose').classList.toggle('hidden', mode === 'end');
    openOverlay('result');
  }

  // ================= Start-Seite =================
  function renderHome() {
    const saved = load(LS_GAME);
    const can = saved && saved.state && !saved.state.finished;
    $('#resumeCard').classList.toggle('hidden', !can);
    if (can) {
      const s = saved.state;
      $('#resumeInfo').textContent = Stats.modeLabel(s.config) + ' · ' + s.players.map(p => p.name).join(' vs. ');
    }
    const cfg = currentConfig();
    $('#quickLabel').textContent = Stats.modeLabel(cfg) + ' · ' + settings.players.map(p => p.name).join(' vs. ');
  }

  // ================= Setup =================
  function levelOptions(sel) {
    let h = '<option value="0"' + (!sel ? ' selected' : '') + '>Mensch</option>';
    Object.keys(AI.LEVELS).forEach(k => {
      const Lv = AI.LEVELS[k];
      h += '<option value="' + k + '"' + (sel === +k ? ' selected' : '') + '>Computer: ' + Lv.name + ' (Ø ' + Lv.avg.replace('≈ ', '') + ')</option>';
    });
    return h;
  }
  function currentConfig() {
    return settings.type === 'cricket'
      ? { type: 'cricket', variant: settings.variant, legsToWin: settings.legsToWin, setsToWin: settings.setsToWin }
      : { type: 'x01', start: settings.start, inMode: settings.inMode, outMode: settings.outMode, legsToWin: settings.legsToWin, setsToWin: settings.setsToWin };
  }

  function renderSegs() {
    $$('.seg[data-key]').forEach(seg => {
      const key = seg.dataset.key;
      seg.querySelectorAll('button').forEach(b => b.classList.toggle('active', String(settings[key]) === b.dataset.v));
    });
  }

  function renderSetup() {
    const cricket = settings.type === 'cricket';
    $('#setupTitle').textContent = cricket ? 'Cricket' : 'X01';
    $('#playerList').innerHTML = settings.players.map((p, i) =>
      '<div class="player-row"><span class="avatar' + (p.ai ? ' bot' : '') + '">' + (p.ai ? 'KI' : esc((p.name || '?').trim().charAt(0).toUpperCase() || '?')) + '</span>' +
      '<div class="pfields"><input value="' + esc(p.name) + '" data-i="' + i + '" maxlength="24" autocomplete="off" aria-label="Name Spieler ' + (i + 1) + '">' +
      '<select data-lvl="' + i + '" aria-label="Spielertyp ' + (i + 1) + '">' + levelOptions(p.ai ? p.ai.level : 0) + '</select></div>' +
      (settings.players.length > 1 ? '<button class="del" data-del="' + i + '" aria-label="Spieler entfernen">×</button>' : '') + '</div>').join('');
    $('#addPlayer').classList.toggle('hidden', settings.players.length >= 8);
    $('#addBot').classList.toggle('hidden', settings.players.length >= 8);
    renderSegs();
    $('#x01Opts').classList.toggle('hidden', cricket);
    $('#cricketOpts').classList.toggle('hidden', !cricket);
    $('#setsVal').textContent = settings.setsToWin;
    $('#legsVal').textContent = settings.legsToWin;
    $('#setsHint').textContent = settings.setsToWin === 1 ? 'Ohne Sets' : 'First to ' + settings.setsToWin + ' Sets';
    $('#legsHint').textContent = 'First to ' + settings.legsToWin + (settings.setsToWin > 1 ? ' pro Set' : '') + ' (Best of ' + (settings.legsToWin * 2 - 1) + ')';
    $('#modeHint').textContent =
      (settings.inMode === 'double' ? 'Punkte zählen erst ab dem ersten Doppel. ' : settings.inMode === 'master' ? 'Punkte zählen erst ab dem ersten Doppel oder Triple. ' : '') +
      (settings.outMode === 'double' ? 'Finish nur mit Doppel oder Bull.' : settings.outMode === 'master' ? 'Finish mit Doppel oder Triple.' : 'Finish mit jedem Dart.');
    $('#cricketHint').textContent = settings.variant === 'cutthroat'
      ? 'Punkte auf eigenen geschlossenen Zahlen bekommen die Gegner, die sie noch offen haben. Wer alles zu und die wenigsten Punkte hat, gewinnt.'
      : '15–20 und Bull je dreimal treffen. Danach bringen Treffer Punkte, solange ein Gegner die Zahl offen hat. Wer alles zu und mindestens gleich viele Punkte hat, gewinnt.';
  }

  function botName(level) { return 'Computer (' + AI.LEVELS[level].name + ')'; }
  const isAutoName = n => /^Computer( \(.*\))?$/.test(n) || /^Spieler \d+$/.test(n);

  function bindSetup() {
    $$('.tile[data-mode]').forEach(t => t.onclick = () => { settings.type = t.dataset.mode; saveSettings(); show('setup'); });
    $('#setupBack').onclick = () => show('home');
    $('#quickStart').onclick = startGame;
    $('#resumeCard').onclick = () => { const g = load(LS_GAME); if (g) { game = gameFromJSON(g); enterGame(true); } };
    $('#playerList').addEventListener('input', e => {
      if (e.target.dataset.i !== undefined) { settings.players[+e.target.dataset.i].name = e.target.value; saveSettings(); }
    });
    $('#playerList').addEventListener('change', e => {
      const i = e.target.dataset.lvl;
      if (i === undefined) return;
      const p = settings.players[+i], lvl = +e.target.value;
      p.ai = lvl ? { level: lvl } : null;
      if (isAutoName(p.name)) p.name = lvl ? botName(lvl) : 'Spieler ' + (+i + 1);
      saveSettings(); renderSetup();
    });
    $('#playerList').addEventListener('click', e => {
      const d = e.target.dataset.del;
      if (d !== undefined) { settings.players.splice(+d, 1); saveSettings(); renderSetup(); }
    });
    $('#addPlayer').onclick = () => { settings.players.push({ name: 'Spieler ' + (settings.players.length + 1), ai: null }); saveSettings(); renderSetup(); };
    $('#addBot').onclick = () => { settings.players.push({ name: botName(3), ai: { level: 3 } }); saveSettings(); renderSetup(); };
    $$('.seg[data-key]').forEach(seg => seg.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      const key = seg.dataset.key;
      settings[key] = key === 'start' ? +b.dataset.v : b.dataset.v;
      if (key === 'inputMode') inputMode = settings.inputMode;
      saveSettings(); renderSegs();
      if ($('#setup').classList.contains('active')) renderSetup();
      if (key === 'callerLang') { applyVoiceSettings(); renderVoices(); }
    }));
    $$('[data-step]').forEach(b => b.onclick = () => {
      const k = b.dataset.step === 'sets' ? 'setsToWin' : 'legsToWin';
      settings[k] = Math.max(1, Math.min(k === 'setsToWin' ? 7 : 11, settings[k] + +b.dataset.d));
      saveSettings(); renderSetup();
    });
    $('#startBtn').onclick = startGame;
  }

  function startGame() {
    if (!settings.players.length) return;
    const players = settings.players.map((p, i) => ({ name: (p.name || '').trim() || 'Spieler ' + (i + 1), ai: p.ai }));
    game = makeGame(currentConfig(), players);
    enterGame(false);
  }

  async function enterGame(resumed) {
    applyVoiceSettings();
    clearTimeout(aiTimer); aiTimer = null;
    inputMode = settings.inputMode;
    totalBuf = ''; $('#totalDisplay').textContent = '0';
    show('game');
    closeOverlays();
    render(); persist();
    window.DartVoice.keepAwake(true);
    const p = game.player;
    setTranscript(isCricket()
      ? 'Sag z. B. „Triple 20, Doppel 19, daneben“ oder „Bull“.'
      : 'Score eintippen oder sagen, z. B. „hundertvierzig“ oder „Triple 20, Doppel 16“.', '');
    if (settings.handsFree && voice.supported && !voice.listening && hasHuman()) voice.run(true);
    if (game.state.finished) { showResult(Stats.matchRecord(game), 'end'); return; }
    await voice.say(resumed ? [{ text: p.name + (isCricket() ? '' : ', ' + p.score) + '.' }] : L().gameOn(p.name, game.state.players.length > 1));
    scheduleAI();
  }

  function leaveGame() {
    clearTimeout(aiTimer); aiTimer = null;
    if (pendingAsk) answerAsk(null);
    if (voice.listening) { voice.handsFree = false; voice.stop(); }
    window.DartVoice.keepAwake(false);
    closeOverlays();
    if (online) { stopOnline(); game = null; window.DartOnline.back(); return; }
    show('home');
  }

  // ================= Statistik-Seite =================
  function renderStats() {
    $$('.seg[data-stats] button').forEach(b => b.classList.toggle('active', b.dataset.v === statsType));
    const h = history();
    const agg = Stats.aggregate(h, statsType);
    const key = a => a.name + '|' + a.ai;
    if (!agg.some(a => key(a) === statsPlayer)) statsPlayer = agg.length ? key(agg[0]) : null;
    $('#statPlayers').innerHTML = agg.map(a => '<button data-k="' + esc(key(a)) + '" class="' + (key(a) === statsPlayer ? 'active' : '') + '">' + (a.ai ? '🤖 ' : '') + esc(a.name) + '</button>').join('');
    const a = agg.find(x => key(x) === statsPlayer);
    let body = '';
    if (!a) body = '<div class="group"><div class="empty">Noch keine ' + (statsType === 'cricket' ? 'Cricket-' : 'X01-') + 'Spiele gespeichert.<br>Nach jedem beendeten Match erscheint hier deine Statistik.</div></div>';
    else if (statsType === 'cricket') {
      body = '<div class="kpis">' +
        kpi('MPR (Marks pro Runde)', a.mpr.toFixed(2), true, 'Bestes Match: ' + a.bestMpr.toFixed(2)) +
        kpi('Matches', a.matches) + kpi('Siege · ' + a.winPct + ' %', a.wins) + kpi('Legs', a.legs) +
        kpi('5+ Marks', a.n5) + kpi('7+ Marks', a.n7) + kpi('9 Marks', a.n9) +
        kpi('Bestes Leg', a.bestLeg ? a.bestLeg + ' D' : '–') + kpi('Darts', a.darts) + '</div>' + trend(a.trend, 'MPR', 2);
    } else {
      body = '<div class="kpis">' +
        kpi('3-Dart-Average', a.avg.toFixed(1), true, 'Bestes Match: ' + a.bestAvg.toFixed(1)) +
        kpi('First 9 Ø', a.first9.toFixed(1)) + kpi('Checkout-Quote', a.atDouble ? a.checkoutPct.toFixed(1) + ' %' : '–') + kpi('High Finish', a.highFinish || '–') +
        kpi('180er', a.n180) + kpi('140+', a.n140) + kpi('100+', a.n100) +
        kpi('Matches', a.matches) + kpi('Siege · ' + a.winPct + ' %', a.wins) + kpi('Bestes Leg', a.bestLeg ? a.bestLeg + ' D' : '–') +
        '</div>' + trend(a.trend, 'Average', 1);
    }
    $('#statBody').innerHTML = body;
    const list = h.filter(m => (m.type || 'x01') === statsType).slice(0, 40);
    $('#historyList').innerHTML = list.length ? list.map(m => {
      const d = m.date.split('T');
      const res = m.players.map(p => ((m.config.setsToWin || 1) > 1 ? p.sets : p.legsTotal)).join(' : ');
      return '<button class="hist" data-id="' + esc(m.id) + '"><span class="hist-l"><b>' + m.players.map(p => (p.won ? '🏆 ' : '') + esc(p.name)).join(' vs. ') + '</b>' +
        '<span>' + d[0].split('-').reverse().join('.') + ' ' + d[1] + ' · ' + esc(m.mode) + '</span></span><span class="res">' + res + '</span><span class="chev">›</span></button>';
    }).join('') : '<div class="empty">Noch keine Spiele.</div>';
    $('#clearHistory').classList.toggle('hidden', !h.length);
  }
  function kpi(label, val, main, sub) {
    return main ? '<div class="kpi main"><span>' + label + (sub ? '<br>' + sub : '') + '</span><b>' + val + '</b></div>'
      : '<div class="kpi"><b>' + val + '</b><span>' + label + '</span></div>';
  }
  function trend(values, label, digits) {
    if (values.length < 2) return '';
    const max = Math.max(...values, 1);
    return '<div class="trend"><div class="trend-h"><span>' + label + ' der letzten ' + values.length + ' Matches</span><span>zuletzt ' + values[values.length - 1].toFixed(digits) + '</span></div>' +
      '<div class="bars">' + values.map(v => '<i style="height:' + Math.max(2, v / max * 100).toFixed(1) + '%" title="' + v.toFixed(digits) + '"></i>').join('') + '</div></div>';
  }
  function bindStats() {
    $$('.seg[data-stats] button').forEach(b => b.onclick = () => { statsType = b.dataset.v; statsPlayer = null; renderStats(); });
    $('#statPlayers').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { statsPlayer = b.dataset.k; renderStats(); } });
    $('#historyList').addEventListener('click', e => {
      const b = e.target.closest('.hist'); if (!b) return;
      const m = history().find(x => x.id === b.dataset.id);
      if (m) showResult(m, 'history');
    });
    $('#clearHistory').onclick = () => { if (confirm('Gesamten Spielverlauf und alle Statistiken löschen?')) { save(LS_HISTORY, []); renderStats(); } };
  }

  // ================= Einstellungen =================
  function renderSettings() {
    renderSegs();
    $('#optAskDoubles').checked = settings.askDoubles;
    $('#optHandsFree').checked = settings.handsFree;
    $('#optTts').checked = settings.tts;
    $('#optCallRest').checked = settings.callRest;
    $('#optExpressive').checked = settings.expressive;
    renderVoices();
    $('#voiceSupport').textContent = voice.supported
      ? (voice.native ? 'Native Spracherkennung aktiv (Deutsch).' : 'Browser-Spracherkennung aktiv (Deutsch). Beste Ergebnisse mit Chrome (Android) oder Safari (iPhone).')
      : (/iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent) && 'ontouchend' in document
        ? 'Spracherkennung nicht verfügbar: Bitte in den iOS-Einstellungen die Diktierfunktion (Allgemein → Tastatur) einschalten und die Seite in Safari öffnen. Eingabe per Zahlenfeld geht immer.'
        : 'Dieser Browser unterstützt keine Spracherkennung – bitte die App oder Chrome/Safari nutzen. Eingabe per Zahlenfeld geht immer.');
  }

  async function renderVoices() {
    const lang = settings.callerLang;
    const sel = $('#voiceSel');
    const list = await voice.listVoices(lang);
    const cur = settings['voice_' + lang] || '';
    sel.innerHTML = '<option value="">Automatisch (beste Stimme)</option>' +
      list.map(v => '<option value="' + esc(v.id) + '"' + (v.id === cur ? ' selected' : '') + '>' + esc(v.name) + ' · ' + esc(v.lang) + '</option>').join('');
    if (cur && !list.some(v => v.id === cur)) sel.value = '';
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && 'ontouchend' in document);
    const good = list.some(v => /premium|erweitert|enhanced|neural|natural|google/i.test(v.name + ' ' + v.id));
    $('#voiceHint').textContent = !list.length ? 'Keine passende Stimme gefunden – es wird die Standardstimme verwendet.'
      : ios ? (good ? 'Tipp: Stimmen mit „Premium“ oder „Erweitert“ klingen am natürlichsten.'
        : 'Tipp: Unter Einstellungen → Bedienungshilfen → Gesprochene Inhalte → Stimmen → ' + (lang === 'en' ? 'Englisch' : 'Deutsch') + ' eine „Premium“- oder „Erweitert“-Stimme laden (z. B. ' + (lang === 'en' ? 'Serena, Daniel' : 'Anna, Helena') + '). Danach die App neu öffnen.')
      : (good ? 'Tipp: „Google“-, „Natural“- oder „Neural“-Stimmen klingen am natürlichsten.' : 'Tipp: In den Android-Einstellungen unter Sprachausgabe hochwertige Stimmen installieren.');
  }

  function bindSettings() {
    $('#optAskDoubles').onchange = e => { settings.askDoubles = e.target.checked; saveSettings(); };
    $('#optHandsFree').onchange = e => { settings.handsFree = e.target.checked; saveSettings(); };
    $('#optTts').onchange = e => { settings.tts = e.target.checked; saveSettings(); applyVoiceSettings(); };
    $('#optCallRest').onchange = e => { settings.callRest = e.target.checked; saveSettings(); };
    $('#optExpressive').onchange = e => { settings.expressive = e.target.checked; saveSettings(); applyVoiceSettings(); };
    $('#voiceSel').onchange = e => { settings['voice_' + settings.callerLang] = e.target.value; saveSettings(); applyVoiceSettings(); };
    $('#voiceTest').onclick = () => { applyVoiceSettings(); voice.ttsEnabled = true; voice.say(L().sample()); };
  }

  // ================= Eingabefelder im Spiel =================
  function blockedByAI() {
    if (aiTurn()) { toast('Der Computer ist am Zug'); return true; }
    if (!myTurn()) { toast(notMyTurnMsg()); return true; }
    return false;
  }

  function buildPad() {
    // Einzel-Darts
    const nums = [];
    for (let i = 1; i <= 20; i++) nums.push('<button data-num="' + i + '"' + (i >= 15 ? ' class="cr"' : '') + '>' + i + '</button>');
    nums.push('<button data-num="25" class="cr bull">Bull</button>');
    nums.push('<button data-num="0" class="miss">Miss</button>');
    $('#numGrid').innerHTML = nums.join('');
    $('#numGrid').addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b || !game || blockedByAI()) return;
      const num = +b.dataset.num;
      let m = num === 0 ? 1 : mult;
      if (num === 25 && m === 3) m = 2;
      const ev = act({ t: 'dart', m, n: num });
      setMult(1);
      setTranscript('Eingabe: <b>' + P.dartLabel({ mult: m, num }) + '</b>', 'ok');
      afterAction(ev);
    });
    $$('.mod').forEach(b => b.onclick = () => setMult(mult === +b.dataset.mult ? 1 : +b.dataset.mult));

    // Summe: Schnellwahl + Zahlenfeld
    $('#quickScores').innerHTML = QUICK_SCORES.map(v => '<button data-q="' + v + '">' + v + '</button>').join('');
    $('#quickScores').addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b || !game || blockedByAI()) return;
      totalBuf = ''; $('#totalDisplay').textContent = '0';
      setTranscript('Eingabe: <b>' + b.dataset.q + ' Punkte</b>', 'ok');
      submitTotal(+b.dataset.q);
    });
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'OK'];
    $('#totalKeys').innerHTML = keys.map(k => '<button data-k="' + k + '"' + (k === 'OK' ? ' class="ok"' : k === '⌫' ? ' class="back" aria-label="Löschen"' : '') + '>' + k + '</button>').join('');
    $('#totalKeys').addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b || !game) return;
      const k = b.dataset.k;
      if (k === '⌫') totalBuf = totalBuf.slice(0, -1);
      else if (k === 'OK') {
        if (blockedByAI()) return;
        const v = totalBuf === '' ? 0 : +totalBuf;
        totalBuf = '';
        $('#totalDisplay').textContent = '0';
        setTranscript('Eingabe: <b>' + v + ' Punkte</b>', 'ok');
        submitTotal(v);
        return;
      } else if (+(totalBuf + k) <= 180) totalBuf = (totalBuf + k).replace(/^0+(?=\d)/, '');
      else toast('Maximal 180');
      $('#totalDisplay').textContent = totalBuf || '0';
    });
    $$('#inputSeg button').forEach(b => b.onclick = () => { inputMode = b.dataset.input; render(); });
  }
  function setMult(m) { mult = m; $$('.mod').forEach(b => b.classList.toggle('active', +b.dataset.mult === m)); }

  // ================= Overlays & Sonstiges =================
  function openOverlay(id) { $('#' + id).classList.add('open'); }
  function closeOverlays() { $$('.overlay').forEach(o => { if (o.id !== 'ask') o.classList.remove('open'); }); }

  let toastTimer;
  function toast(msg, cls) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast show ' + (cls || '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.className = 'toast'; }, 1800);
  }
  function vibrate(p) { try { navigator.vibrate && navigator.vibrate(p); } catch (e) { /* egal */ } }

  function bindGame() {
    $('#micBtn').onclick = () => {
      if (!voice.supported) { toast('Spracherkennung nicht verfügbar'); return; }
      if (voice.listening) { voice.handsFree = false; voice.stop(); return; }
      voice.run(settings.handsFree);
    };
    $('#handsFreeBtn').onclick = () => {
      settings.handsFree = !settings.handsFree; saveSettings();
      if (voice.listening) { voice.handsFree = settings.handsFree; if (!settings.handsFree) voice.stop(); }
      else if (settings.handsFree && voice.supported) voice.run(true);
      $('#handsFreeBtn').classList.toggle('on', settings.handsFree);
      toast('Freihand-Modus ' + (settings.handsFree ? 'an' : 'aus'));
    };
    $('#undoBtn').onclick = () => { setTranscript('Rückgängig', 'ok'); afterAction(undo()); };
    $('#menuBtn').onclick = () => openOverlay('menu');
    $('#liveStatsBtn').onclick = () => { if (game) showResult(Stats.matchRecord(game), game.state.finished ? 'end' : 'live'); };
    $('#mBust').onclick = () => { closeOverlays(); if (!blockedByAI()) afterAction(act({ t: 'bust' })); };
    $('#mNext').onclick = () => { closeOverlays(); if (!blockedByAI()) afterAction(act({ t: 'next' })); };
    $('#mTts').onclick = () => { settings.tts = !voice.ttsEnabled; saveSettings(); applyVoiceSettings(); render(); };
    $('#mQuit').onclick = () => {
      if (confirm(online ? 'Match verlassen? Du kannst über das Turnier jederzeit weiterspielen.' : 'Spiel verlassen? Der Spielstand bleibt gespeichert und kann fortgesetzt werden.')) leaveGame();
    };
    $('#rematchBtn').onclick = () => {
      const s = game.state;
      game = makeGame(Object.assign({}, s.config), s.players.map(p => ({ name: p.name, ai: p.ai })));
      enterGame(false);
    };
    $('#homeBtn').onclick = () => { if (!online) { localStorage.removeItem(LS_GAME); game = null; } leaveGame(); };
    $('#winUndoBtn').onclick = () => { afterAction(undo()); };
    $('#askOpts').addEventListener('click', e => { const b = e.target.closest('button'); if (b && !b.disabled) answerAsk(+b.dataset.v); });
    $('#askCancel').onclick = () => answerAsk(null);
    $$('[data-open]').forEach(b => b.addEventListener('click', () => openOverlay(b.dataset.open)));
    $$('[data-close]').forEach(b => b.addEventListener('click', e => { e.target.closest('.overlay').classList.remove('open'); }));
    $$('.overlay').forEach(o => o.addEventListener('click', e => {
      if (e.target !== o || o.id === 'ask') return;
      if (o.id === 'result' && !$('#resButtons').classList.contains('hidden')) return;
      o.classList.remove('open');
    }));
    $$('.tabbar button').forEach(b => b.onclick = () => show(b.dataset.tab));
    // Hardware-Zurück-Taste (Android)
    const Cap = window.Capacitor;
    if (Cap && Cap.isNativePlatform && Cap.isNativePlatform() && Cap.registerPlugin) {
      try {
        Cap.registerPlugin('App').addListener('backButton', () => {
          if (pendingAsk) answerAsk(null);
          else if ($$('.overlay.open').length) closeOverlays();
          else if ($('#game').classList.contains('active')) openOverlay('menu');
          else if ($('#setup').classList.contains('active')) show('home');
          else if ($('#tview').classList.contains('active') || $('#tcreate').classList.contains('active')) show('online');
        });
      } catch (e) { /* App-Plugin optional */ }
    }
  }

  // Rückkehr in die App: Spracherkennung frisch starten (Safari beendet sie im Hintergrund oft still)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (voice.speaking) voice._abortSpeech();
    if (voice.listening) voice.restart();
  });

  // ================= Start =================
  window.DartOnline.init({ show, ask, toast, esc, playMatch });
  buildPad();
  bindSetup();
  bindStats();
  bindSettings();
  bindGame();
  applyVoiceSettings();
  show('home');
  if (window.speechSynthesis) window.speechSynthesis.getVoices();
})();
