(function () {
  'use strict';
  const { Game, MODE_NAMES } = window.DartEngine;
  const { CricketGame } = window.DartCricket;
  const AI = window.DartAI;
  const P = window.DartParser;
  const Caller = window.DartCaller;
  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));

  const LS_SETTINGS = 'dartvoice.settings';
  const LS_GAME = 'dartvoice.game';

  const defaults = {
    players: [{ name: 'Spieler 1', ai: null }, { name: 'Computer', ai: { level: 3 } }],
    type: 'x01', start: 501, inMode: 'single', outMode: 'double', variant: 'standard',
    legsToWin: 3, handsFree: true, tts: true, callRest: true,
    callerLang: 'de', voice_de: '', voice_en: '', expressive: true,
  };
  let settings = Object.assign({}, defaults, load(LS_SETTINGS));
  // ältere Einstellungen: Spieler waren nur Namen
  settings.players = settings.players.map(p => (typeof p === 'string' ? { name: p, ai: null } : p));

  let game = null;
  let mult = 1;
  let totalBuf = '';
  let aiTimer = null;

  function load(k) { try { return JSON.parse(localStorage.getItem(k)) || null; } catch (e) { return null; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* voll */ } }
  function saveSettings() { save(LS_SETTINGS, settings); }
  function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  const L = () => Caller.T[settings.callerLang] || Caller.T.de;
  const isCricket = () => game && game.type === 'cricket';
  const aiTurn = () => game && !game.state.finished && !!game.player.ai;
  const hasHuman = () => game && game.state.players.some(p => !p.ai);

  function makeGame(config, players) {
    return config.type === 'cricket' ? new CricketGame(config, players) : new Game(config, players);
  }
  function gameFromJSON(obj) {
    return obj.state.config.type === 'cricket' ? CricketGame.fromJSON(obj) : Game.fromJSON(obj);
  }

  // ================= Voice =================
  const voice = new window.DartVoice.Voice({
    lang: 'de-DE',
    onResult: handleSpeech,
    onPartial: t => setTranscript('„' + esc(t) + '“', ''),
    onState: setMicState,
    onError: msg => { setTranscript(esc(msg), 'err'); toast(msg); },
  });

  function setMicState(st) {
    const m = $('#micBtn');
    m.classList.toggle('listening', st === 'listening');
    m.classList.toggle('speaking', st === 'speaking');
    $('#handsFreeBtn').classList.toggle('on', voice.handsFree && voice.listening);
    if (st === 'listening' && !$('#transcript').classList.contains('ok') && !$('#transcript').classList.contains('err')) {
      setTranscript('Ich höre zu …', '');
    }
  }

  function setTranscript(html, cls) {
    const t = $('#transcript');
    t.innerHTML = html;
    t.className = 'transcript ' + (cls || '');
  }

  async function handleSpeech(alts) {
    if (!game) return;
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

    // Im Cricket ist eine einzelne Zahl ein Single-Dart ("zwanzig" = S20)
    let darts = r.darts, total = r.total;
    if (isCricket() && total !== null) {
      if ((total >= 15 && total <= 20) || total === 25) darts = [{ mult: 1, num: total }];
      else if (total === 50) darts = [{ mult: 2, num: 25 }];
      else if (total === 0) darts = [{ mult: 1, num: 0 }, { mult: 1, num: 0 }, { mult: 1, num: 0 }];
      else { setTranscript(heard + ' – im Cricket bitte die Darts einzeln ansagen', 'err'); await voice.say('Bitte die Darts einzeln ansagen'); return; }
      total = null;
    }

    let events = [];
    let label = '';
    if (total !== null) {
      events = events.concat(game.total(total)); label = total + ' Punkte';
    } else if (darts.length) {
      const startPlayer = game.state.current, startLeg = game.state.legNo;
      const done = [];
      for (const d of darts) {
        events = events.concat(game.dart(d.mult, d.num));
        done.push(P.dartLabel(d));
        if (game.state.current !== startPlayer || game.state.legNo !== startLeg || game.state.finished) break;
      }
      label = done.join(' · ');
    }
    const ended = events.some(e => e.type === 'visit');
    if (cmds.includes('bust') && !ended && !isCricket()) { events = events.concat(game.bust()); label += (label ? ' · ' : '') + 'Überworfen'; }
    else if ((cmds.includes('next') || cmds.includes('bust')) && !ended) { events = events.concat(game.next()); label += (label ? ' · ' : '') + 'Weiter'; }
    const err = events.find(e => e.type === 'error');
    setTranscript(heard + (err ? ' – ' + esc(err.msg) : ' → <b>' + esc(label) + '</b>'), err ? 'err' : 'ok');
    await afterAction(events);
  }

  /** Rückgängig – bei Spielen gegen den Computer bis zum letzten eigenen Wurf. */
  function undo() {
    clearTimeout(aiTimer); aiTimer = null;
    const ev = game.undo();
    if (ev.some(e => e.type === 'error')) return ev;
    if (hasHuman()) while (game.player.ai && game.canUndo()) game.undo();
    closeOverlays();
    return ev;
  }

  // ================= Computergegner =================
  function scheduleAI() {
    if (!aiTurn() || aiTimer) return;
    aiTimer = setTimeout(aiStep, game.state.visit.darts.length ? 750 : 1100);
  }

  async function aiStep() {
    if (!aiTurn()) { aiTimer = null; return; }
    while (voice.speaking) await new Promise(r => setTimeout(r, 150));
    if (!aiTurn()) { aiTimer = null; return; }
    const { target, hit } = AI.nextThrow(game);
    const ev = game.dart(hit.mult, hit.num);
    setTranscript('Computer zielt auf ' + P.dartLabel(target) + ' → <b>' + P.dartLabel(hit) + '</b>', 'ok');
    aiTimer = null;
    await afterAction(ev);
  }

  // ================= Ansagen =================
  async function afterAction(events) {
    render();
    persist();
    for (const e of events) {
      if (e.type === 'error') { toast(e.msg); vibrate(80); }
      if (e.type === 'visit') {
        if (e.cricket) { if (!e.checkout && e.marks >= 5) toast(e.marks + ' Marks', 'big'); }
        else if (e.bust) { toast('Überworfen' + (e.reason ? ' – ' + e.reason : ''), 'bust'); vibrate([60, 60, 60]); }
        else if (!e.checkout && e.score >= 100) toast(String(e.score), 'big');
      }
      if (e.type === 'leg' && !events.some(x => x.type === 'match')) toast('Game Shot! Leg für ' + e.name, 'big');
      if (e.type === 'match') showWinner();
      if (e.type === 'turn' && !isCricket()) {
        const p = game.state.players[e.player];
        e.ai = !!p.ai;
        e.finishable = p.isIn && window.DartCheckout.canFinish(e.remaining, game.config.outMode, 3);
      }
    }
    const parts = Caller.announce(events, {
      lang: settings.callerLang, players: game.state.players.length, cricket: isCricket(), callRest: settings.callRest,
    });
    if (parts.length) await voice.say(parts);
    scheduleAI();
  }

  // ================= Rendering =================
  function render() {
    if (!game) return;
    const s = game.state, cfg = s.config;
    const legInfo = 'Leg ' + s.legNo + (cfg.legsToWin > 1 ? ' · First to ' + cfg.legsToWin : '');
    $('#gameTitle').innerHTML = isCricket()
      ? '<b>Cricket</b> · ' + (cfg.variant === 'cutthroat' ? 'Cut Throat' : 'Standard') + '<br>' + legInfo
      : '<b>' + cfg.start + '</b> · ' + MODE_NAMES[cfg.inMode] + ' In · ' + MODE_NAMES[cfg.outMode] + ' Out<br>' + legInfo;
    if (isCricket()) renderCricketBoard(); else renderX01Board();

    const v = s.visit;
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
      info = (p.ai ? 'Computer wirft … · ' : '') + (v.darts.length ? 'Aufnahme: ' + v.marks + ' Marks · ' : '') + (open.length ? 'Offen: ' + open.join(' ') : 'Alle Zahlen zu – Punkte holen!');
    } else if (!p.isIn) info = (p.ai ? 'Computer wirft … · ' : '') + 'Noch nicht eröffnet – ' + MODE_NAMES[cfg.inMode] + ' In nötig';
    else {
      const co = game.checkoutHint();
      const sum = v.startScore - p.score;
      info = (p.ai ? 'Computer wirft … · ' : '') + (v.darts.length ? 'Aufnahme: ' + sum + ' · ' : '') +
        (co ? 'Checkout: <span class="co">' + co.join(' · ') + '</span>' : (p.score <= 170 && cfg.outMode !== 'single' ? 'Kein Finish möglich' : 'Rest ' + p.score));
    }
    $('#visitInfo').innerHTML = info;
    $('#undoBtn').disabled = !game.canUndo();
    $('#mTts').textContent = 'Sprachausgabe: ' + (voice.ttsEnabled ? 'an' : 'aus');
    $('#mBust').classList.toggle('hidden', isCricket());
    $('.tab[data-tab="total"]').classList.toggle('hidden', isCricket());
    if (isCricket() && !$('#padTotal').classList.contains('hidden')) switchTab('darts');
    $('.pad').classList.toggle('locked', aiTurn());
    document.body.classList.toggle('cricket-mode', isCricket());
  }

  function aiBadge(p) {
    return p.ai ? '<span class="bot" title="Computer">KI ' + p.ai.level + '</span>' : '';
  }

  function renderX01Board() {
    const s = game.state;
    const n = s.players.length;
    const board = $('#board');
    board.className = 'board' + (n > 2 ? ' compact' : '');
    board.style.setProperty('--cols', n === 1 ? 1 : n <= 4 ? 2 : 3);
    board.innerHTML = s.players.map((p, i) => {
      const lv = p.lastVisit;
      const last = lv ? (lv.bust ? 'Bust' : lv.score) : '–';
      return '<div class="pcard' + (i === s.current && !s.finished ? ' active' : '') + (p.isIn ? '' : ' notin') + '">' +
        '<div class="top"><span class="name">' + aiBadge(p) + esc(p.name) + '</span><span class="legs">Legs <b>' + p.legs + '</b></span></div>' +
        '<div class="score">' + p.score + '</div>' +
        '<div class="meta"><span>Ø ' + game.average(p).toFixed(1) + '</span><span class="last' + (lv && lv.bust ? ' bust' : '') + '">Letzte: ' + last + '</span><span>' + p.legDarts + ' D</span></div>' +
        '</div>';
    }).join('');
  }

  const MARK = ['', '<span class="mk m1">/</span>', '<span class="mk m2">✕</span>', '<span class="mk m3">⊗</span>'];
  function renderCricketBoard() {
    const s = game.state;
    const board = $('#board');
    board.className = 'board cricket';
    const head = '<tr><th></th>' + s.players.map((p, i) =>
      '<th class="' + (i === s.current && !s.finished ? 'active' : '') + '"><div class="cn">' + aiBadge(p) + esc(p.name) + '</div>' +
      '<div class="cp">' + p.points + '</div><div class="cl">Legs ' + p.legs + ' · MPR ' + game.average(p).toFixed(2) + '</div></th>').join('') + '</tr>';
    const rows = game.targets.map(t => {
      const dead = game.closedByAll(t);
      return '<tr class="' + (dead ? 'dead' : '') + '"><th>' + (t === 25 ? 'Bull' : t) + '</th>' +
        s.players.map((p, i) => '<td class="' + (i === s.current && !s.finished ? 'active' : '') + '">' + MARK[Math.min(3, p.marks[t])] + '</td>').join('') + '</tr>';
    }).join('');
    board.innerHTML = '<table class="cboard">' + head + rows + '</table>';
  }

  function persist() { if (game) save(LS_GAME, game.toJSON()); }

  // ================= Setup =================
  function levelOptions(sel) {
    let h = '<option value="0"' + (!sel ? ' selected' : '') + '>Mensch</option>';
    Object.keys(AI.LEVELS).forEach(k => {
      const L = AI.LEVELS[k];
      h += '<option value="' + k + '"' + (sel === +k ? ' selected' : '') + '>Computer: ' + L.name + ' (Ø ' + L.avg.replace('≈ ', '') + ')</option>';
    });
    return h;
  }

  function renderSetup() {
    $('#playerList').innerHTML = settings.players.map((p, i) =>
      '<div class="player-row"><span class="num' + (p.ai ? ' botnum' : '') + '">' + (p.ai ? 'KI' : i + 1) + '</span>' +
      '<div class="pfields"><input value="' + esc(p.name) + '" data-i="' + i + '" maxlength="18" autocomplete="off" aria-label="Name">' +
      '<select data-lvl="' + i + '" aria-label="Spielertyp">' + levelOptions(p.ai ? p.ai.level : 0) + '</select></div>' +
      (settings.players.length > 1 ? '<button data-del="' + i + '" aria-label="entfernen">×</button>' : '') + '</div>').join('');
    $('#addPlayer').classList.toggle('hidden', settings.players.length >= 8);
    $('#addBot').classList.toggle('hidden', settings.players.length >= 8);
    $$('.seg').forEach(seg => {
      const key = seg.dataset.key;
      seg.querySelectorAll('button').forEach(b => b.classList.toggle('active', String(settings[key]) === b.dataset.v));
    });
    const cricket = settings.type === 'cricket';
    $('#x01Opts').classList.toggle('hidden', cricket);
    $('#cricketOpts').classList.toggle('hidden', !cricket);
    $('#legsVal').textContent = settings.legsToWin;
    $('#legsHint').textContent = settings.legsToWin === 1 ? 'Ein Leg' : 'First to ' + settings.legsToWin + ' (Best of ' + (settings.legsToWin * 2 - 1) + ')';
    $('#modeHint').textContent = settings.start + ' · ' + MODE_NAMES[settings.inMode] + ' In · ' + MODE_NAMES[settings.outMode] + ' Out.' +
      (settings.inMode === 'double' ? ' Punkte zählen erst ab dem ersten Doppel.' : settings.inMode === 'master' ? ' Punkte zählen erst ab dem ersten Doppel oder Triple.' : '') +
      (settings.outMode === 'double' ? ' Finish nur mit Doppel/Bull.' : settings.outMode === 'master' ? ' Finish mit Doppel oder Triple.' : ' Finish mit jedem Dart.');
    $('#cricketHint').textContent = settings.variant === 'cutthroat'
      ? 'Cut Throat: Punkte auf eigenen geschlossenen Zahlen bekommen die Gegner, die sie noch offen haben. Wer alles zu und die wenigsten Punkte hat, gewinnt.'
      : 'Standard: 15–20 und Bull je dreimal treffen. Danach bringen Treffer Punkte, solange ein Gegner die Zahl offen hat. Wer alles zu und mindestens gleich viele Punkte hat, gewinnt.';
    $('#optHandsFree').checked = settings.handsFree;
    $('#optTts').checked = settings.tts;
    $('#optCallRest').checked = settings.callRest;
    $('#optExpressive').checked = settings.expressive;
    const saved = load(LS_GAME);
    $('#resumeBtn').classList.toggle('hidden', !(saved && saved.state && !saved.state.finished));
    $('#voiceSupport').textContent = voice.supported
      ? (voice.native ? 'Native Spracherkennung aktiv (de-DE).' : 'Browser-Spracherkennung aktiv (de-DE). Beste Ergebnisse mit Chrome/Android oder Safari/iOS.')
      : (/iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent) && 'ontouchend' in document
        ? 'Spracherkennung nicht verfügbar: Bitte in den iOS-Einstellungen „Siri“ bzw. „Diktierfunktion“ (Allgemein → Tastatur) einschalten und die Seite direkt in Safari öffnen. Eingabe per Tastenfeld geht immer.'
        : 'Dieser Browser unterstützt keine Spracherkennung – bitte die App oder Chrome/Safari nutzen. Eingabe per Tastenfeld geht immer.');
  }

  function botName(level) { return 'Computer (' + AI.LEVELS[level].name + ')'; }
  const isAutoName = n => /^Computer( \(.*\))?$/.test(n) || /^Spieler \d+$/.test(n);

  function bindSetup() {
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
    $$('.seg').forEach(seg => seg.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      const key = seg.dataset.key;
      settings[key] = key === 'start' ? +b.dataset.v : b.dataset.v;
      saveSettings(); renderSetup();
      if (key === 'callerLang') renderVoices();
    }));
    $('#legsMinus').onclick = () => { settings.legsToWin = Math.max(1, settings.legsToWin - 1); saveSettings(); renderSetup(); };
    $('#legsPlus').onclick = () => { settings.legsToWin = Math.min(11, settings.legsToWin + 1); saveSettings(); renderSetup(); };
    $('#optHandsFree').onchange = e => { settings.handsFree = e.target.checked; saveSettings(); };
    $('#optTts').onchange = e => { settings.tts = e.target.checked; saveSettings(); };
    $('#optCallRest').onchange = e => { settings.callRest = e.target.checked; saveSettings(); };
    $('#optExpressive').onchange = e => { settings.expressive = e.target.checked; saveSettings(); };
    $('#voiceSel').onchange = e => { settings['voice_' + settings.callerLang] = e.target.value; saveSettings(); };
    $('#voiceTest').onclick = () => { applyVoiceSettings(); voice.ttsEnabled = true; voice.say(L().sample()); };
    $('#startBtn').onclick = startGame;
    $('#resumeBtn').onclick = () => { const g = load(LS_GAME); if (g) { game = gameFromJSON(g); enterGame(); } };
  }

  function applyVoiceSettings() {
    voice.ttsEnabled = settings.tts;
    voice.expressive = settings.expressive;
    voice.voiceLang = settings.callerLang === 'en' ? 'en-GB' : 'de-DE';
    voice.voiceId = settings['voice_' + settings.callerLang] || null;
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
      : (good ? 'Tipp: „Google“-, „Natural“- oder „Neural“-Stimmen klingen am natürlichsten.' : 'Tipp: In den Android-Einstellungen unter Sprachausgabe die „Sprachausgabe von Google“ und hochwertige Stimmen installieren.');
  }

  function startGame() {
    const players = settings.players.map((p, i) => ({ name: (p.name || '').trim() || 'Spieler ' + (i + 1), ai: p.ai }));
    const cfg = settings.type === 'cricket'
      ? { type: 'cricket', variant: settings.variant, legsToWin: settings.legsToWin }
      : { type: 'x01', start: settings.start, inMode: settings.inMode, outMode: settings.outMode, legsToWin: settings.legsToWin };
    game = makeGame(cfg, players);
    enterGame();
  }

  async function enterGame() {
    applyVoiceSettings();
    clearTimeout(aiTimer); aiTimer = null;
    $('#setup').classList.remove('active');
    $('#game').classList.add('active');
    closeOverlays();
    render(); persist();
    window.DartVoice.keepAwake(true);
    const p = game.player;
    setTranscript(isCricket()
      ? 'Sag z. B. „Triple 20, Doppel 19, daneben“ oder „Bull“.'
      : 'Tippe aufs Mikrofon und sag z. B. „Triple 20, Doppel 16, Single 5“ oder „hundertvierzig“.', '');
    if (settings.handsFree && voice.supported && !voice.listening && hasHuman()) voice.run(true);
    await voice.say(L().gameOn(p.name, game.state.players.length > 1));
    scheduleAI();
  }

  function leaveGame() {
    clearTimeout(aiTimer); aiTimer = null;
    if (voice.listening) { voice.handsFree = false; voice.stop(); }
    window.DartVoice.keepAwake(false);
    $('#game').classList.remove('active');
    $('#setup').classList.add('active');
    closeOverlays();
    renderSetup();
  }

  // ================= Tastenfeld =================
  function blockedByAI() {
    if (aiTurn()) { toast('Der Computer ist am Zug'); return true; }
    return false;
  }

  function buildPad() {
    const nums = [];
    for (let i = 1; i <= 20; i++) nums.push('<button data-num="' + i + '"' + (i >= 15 ? ' class="cr"' : '') + '>' + i + '</button>');
    nums.push('<button data-num="25" class="wide2 cr">25 / Bull</button>');
    nums.push('<button data-num="0" class="wide2 miss">Miss</button>');
    $('#numGrid').innerHTML = nums.join('');
    $('#numGrid').addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b || !game || blockedByAI()) return;
      const num = +b.dataset.num;
      let m = num === 0 ? 1 : mult;
      if (num === 25 && m === 3) m = 2;
      const ev = game.dart(m, num);
      setMult(1);
      setTranscript('Eingabe: <b>' + P.dartLabel({ mult: m, num }) + '</b>', 'ok');
      afterAction(ev);
    });
    $$('.mod').forEach(b => b.onclick = () => setMult(mult === +b.dataset.mult ? 1 : +b.dataset.mult));
    const keys = ['7', '8', '9', '⌫', '4', '5', '6', 'OK', '1', '2', '3', '0'];
    $('#totalKeys').innerHTML = keys.map(k => '<button data-k="' + k + '"' + (k === 'OK' ? ' class="ok"' : '') + '>' + k + '</button>').join('');
    $('#totalKeys').addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b || !game) return;
      const k = b.dataset.k;
      if (k === '⌫') totalBuf = totalBuf.slice(0, -1);
      else if (k === 'OK') {
        if (blockedByAI()) return;
        const v = totalBuf === '' ? 0 : +totalBuf;
        totalBuf = '';
        if (v > 180 || P.IMPOSSIBLE_TOTALS.has(v)) { toast(v + ' ist nicht möglich'); }
        else { setTranscript('Eingabe: <b>' + v + ' Punkte</b>', 'ok'); afterAction(game.total(v)); }
      } else if ((totalBuf + k).length <= 3 && +(totalBuf + k) <= 180) totalBuf = (totalBuf + k).replace(/^0+(?=\d)/, '');
      $('#totalDisplay').textContent = totalBuf || '0';
    });
    $$('.tab').forEach(t => t.onclick = () => switchTab(t.dataset.tab));
  }
  function switchTab(name) {
    $$('.tab').forEach(x => x.classList.toggle('active', x.dataset.tab === name));
    $('#padDarts').classList.toggle('hidden', name !== 'darts');
    $('#padTotal').classList.toggle('hidden', name !== 'total');
  }
  function setMult(m) { mult = m; $$('.mod').forEach(b => b.classList.toggle('active', +b.dataset.mult === m)); }

  // ================= Overlays & Sonstiges =================
  function openOverlay(id) { $('#' + id).classList.add('open'); }
  function closeOverlays() { $$('.overlay').forEach(o => o.classList.remove('open')); }

  function showWinner() {
    const s = game.state;
    $('#winTitle').textContent = s.players[s.winner].name + ' gewinnt!';
    $('#winStats').innerHTML = isCricket()
      ? '<tr><th>Spieler</th><th>Legs</th><th>MPR</th><th>Marks</th><th>Punkte</th></tr>' +
        s.players.map(p => '<tr><td>' + esc(p.name) + '</td><td>' + p.legs + '</td><td>' + game.average(p).toFixed(2) + '</td><td>' + p.totalMarks + '</td><td>' + p.points + '</td></tr>').join('')
      : '<tr><th>Spieler</th><th>Legs</th><th>Ø</th><th>180</th><th>140+</th><th>High-Fin.</th></tr>' +
        s.players.map(p => '<tr><td>' + esc(p.name) + '</td><td>' + p.legs + '</td><td>' + game.average(p).toFixed(1) + '</td><td>' + p.n180 + '</td><td>' + p.n140 + '</td><td>' + (p.highFinish || '–') + '</td></tr>').join('');
    openOverlay('winner');
  }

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
    $('#mBust').onclick = () => { closeOverlays(); if (!blockedByAI()) afterAction(game.bust()); };
    $('#mNext').onclick = () => { closeOverlays(); if (!blockedByAI()) afterAction(game.next()); };
    $('#mTts').onclick = () => { voice.ttsEnabled = !voice.ttsEnabled; settings.tts = voice.ttsEnabled; saveSettings(); render(); };
    $('#mQuit').onclick = () => { if (confirm('Spiel wirklich beenden? Der Spielstand bleibt gespeichert.')) leaveGame(); };
    $('#rematchBtn').onclick = () => {
      const s = game.state;
      game = makeGame(Object.assign({}, s.config), s.players.map(p => ({ name: p.name, ai: p.ai })));
      enterGame();
    };
    $('#newGameBtn').onclick = () => { localStorage.removeItem(LS_GAME); leaveGame(); };
    $('#winUndoBtn').onclick = () => { afterAction(undo()); };
    $$('[data-open]').forEach(b => b.addEventListener('click', () => openOverlay(b.dataset.open)));
    $$('[data-close]').forEach(b => b.addEventListener('click', closeOverlays));
    $$('.overlay').forEach(o => o.addEventListener('click', e => { if (e.target === o && o.id !== 'winner') closeOverlays(); }));
    // Hardware-Zurück-Taste (Android)
    const Cap = window.Capacitor;
    if (Cap && Cap.isNativePlatform && Cap.isNativePlatform() && Cap.registerPlugin) {
      try {
        Cap.registerPlugin('App').addListener('backButton', () => {
          if ($$('.overlay.open').length) closeOverlays();
          else if ($('#game').classList.contains('active')) openOverlay('menu');
        });
      } catch (e) { /* App-Plugin optional */ }
    }
  }

  // ================= Start =================
  buildPad();
  bindSetup();
  bindGame();
  renderSetup();
  renderVoices();
  $('#handsFreeBtn').classList.toggle('on', false);
  if (window.speechSynthesis) window.speechSynthesis.getVoices();
})();
