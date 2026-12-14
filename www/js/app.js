(function () {
  'use strict';
  const { Game, MODE_NAMES } = window.DartEngine;
  const P = window.DartParser;
  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));

  const LS_SETTINGS = 'dartvoice.settings';
  const LS_GAME = 'dartvoice.game';

  const defaults = {
    players: ['Spieler 1', 'Spieler 2'], start: 501, inMode: 'single', outMode: 'double',
    legsToWin: 3, handsFree: true, tts: true, callRest: true,
  };
  let settings = Object.assign({}, defaults, load(LS_SETTINGS));
  let game = null;
  let mult = 1;
  let totalBuf = '';

  function load(k) { try { return JSON.parse(localStorage.getItem(k)) || null; } catch (e) { return null; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* voll */ } }

  // ================= Voice =================
  const voice = new window.DartVoice.Voice({
    lang: 'de-DE',
    onResult: handleSpeech,
    onPartial: t => setTranscript('„' + t + '“', ''),
    onState: setMicState,
    onError: msg => { setTranscript(msg, 'err'); toast(msg); },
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

  function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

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
    let events = [];
    const cmds = r.commands;
    let label = '';
    if (cmds.includes('undo') && !r.darts.length && r.total === null) {
      events = game.undo(); label = 'Rückgängig';
      if (!events.some(e => e.type === 'error')) { setTranscript(heard + ' → <b>Rückgängig</b>', 'ok'); render(); persist(); await voice.say('Korrigiert. ' + game.player.name + ', ' + game.player.score); return; }
    } else {
      if (r.total !== null) {
        events = events.concat(game.total(r.total)); label = r.total + ' Punkte';
      } else if (r.darts.length) {
        const startPlayer = game.state.current, startLeg = game.state.legNo;
        const done = [];
        for (const d of r.darts) {
          const ev = game.dart(d.mult, d.num);
          events = events.concat(ev);
          done.push(P.dartLabel(d));
          if (game.state.current !== startPlayer || game.state.legNo !== startLeg || game.state.finished) break;
        }
        label = done.join(' · ');
      }
      if (cmds.includes('bust') && !events.some(e => e.type === 'visit')) { events = events.concat(game.bust()); label += (label ? ' · ' : '') + 'Überworfen'; }
      else if (cmds.includes('next') && !events.some(e => e.type === 'visit')) { events = events.concat(game.next()); label += (label ? ' · ' : '') + 'Weiter'; }
    }
    const err = events.find(e => e.type === 'error');
    setTranscript(heard + (err ? ' – ' + esc(err.msg) : ' → <b>' + esc(label) + '</b>'), err ? 'err' : 'ok');
    await afterAction(events);
  }

  // ================= Ansagen =================
  async function afterAction(events) {
    render();
    persist();
    const parts = [];
    for (const e of events) {
      if (e.type === 'error') { toast(e.msg); vibrate(80); }
      if (e.type === 'visit') {
        if (e.bust) {
          toast('Überworfen' + (e.reason ? ' – ' + e.reason : ''), 'bust'); vibrate([60, 60, 60]);
          parts.push('Überworfen');
        } else if (!e.checkout) {
          if (e.score >= 100) toast(String(e.score), 'big');
          parts.push(e.score === 0 ? 'Kein Score' : e.score === 180 ? 'Einhundertachtzig!' : String(e.score));
        }
      }
      if (e.type === 'leg' && !events.some(x => x.type === 'match')) {
        toast('Game Shot! Leg für ' + e.name, 'big');
        parts.push('Game Shot! Leg für ' + e.name + '.');
      }
      if (e.type === 'match') {
        parts.push('Game Shot, and the Match! ' + e.name + ' gewinnt.');
        showWinner();
      }
      if (e.type === 'turn' && settings.callRest) {
        const multi = game.state.players.length > 1;
        const p = game.state.players[e.player];
        const finishable = p.isIn && window.DartCheckout.canFinish(e.remaining, game.config.outMode, 3);
        parts.push((multi ? e.name + ', ' : '') + (finishable ? 'du brauchst ' : '') + e.remaining);
      }
    }
    if (parts.length) await voice.say(parts.map(x => /[.!?]$/.test(x) ? x : x + '.').join(' '));
  }

  // ================= Rendering =================
  function render() {
    if (!game) return;
    const s = game.state, cfg = s.config;
    $('#gameTitle').innerHTML = '<b>' + cfg.start + '</b> · ' + MODE_NAMES[cfg.inMode] + ' In · ' + MODE_NAMES[cfg.outMode] + ' Out<br>Leg ' + s.legNo + (cfg.legsToWin > 1 ? ' · First to ' + cfg.legsToWin : '');
    const n = s.players.length;
    const board = $('#board');
    board.style.setProperty('--cols', n === 1 ? 1 : n <= 4 ? 2 : 3);
    board.classList.toggle('compact', n > 2);
    board.innerHTML = s.players.map((p, i) => {
      const lv = p.lastVisit;
      const last = lv ? (lv.bust ? 'Bust' : lv.score) : '–';
      return '<div class="pcard' + (i === s.current && !s.finished ? ' active' : '') + (p.isIn ? '' : ' notin') + '">' +
        '<div class="top"><span class="name">' + esc(p.name) + '</span><span class="legs">Legs <b>' + p.legs + '</b></span></div>' +
        '<div class="score">' + p.score + '</div>' +
        '<div class="meta"><span>Ø ' + game.average(p).toFixed(1) + '</span><span class="last' + (lv && lv.bust ? ' bust' : '') + '">Letzte: ' + last + '</span><span>' + p.legDarts + ' D</span></div>' +
        '</div>';
    }).join('');
    // Darts der aktuellen Aufnahme
    const v = s.visit;
    const slots = [0, 1, 2].map(i => {
      const d = v.darts[i];
      if (!d) return '<div class="slot">' + (i + 1) + '</div>';
      const cls = d.mult === 3 ? ' t' : d.mult === 2 ? ' d' : '';
      return '<div class="slot filled' + cls + (d.counted ? '' : ' nocount') + '">' + P.dartLabel(d) + '</div>';
    });
    $('#slots').innerHTML = slots.join('');
    const p = game.player;
    let info = '';
    if (s.finished) info = 'Spiel beendet';
    else if (!p.isIn) info = 'Noch nicht eröffnet – ' + MODE_NAMES[cfg.inMode] + ' In nötig';
    else {
      const co = game.checkoutHint();
      const sum = v.startScore - p.score;
      info = (v.darts.length ? 'Aufnahme: ' + sum + ' · ' : '') + (co ? 'Checkout: <span class="co">' + co.join(' · ') + '</span>' : (p.score <= 170 && cfg.outMode !== 'single' ? 'Kein Finish möglich' : 'Rest ' + p.score));
    }
    $('#visitInfo').innerHTML = info;
    $('#undoBtn').disabled = !game.canUndo();
    $('#mTts').textContent = 'Sprachausgabe: ' + (voice.ttsEnabled ? 'an' : 'aus');
  }

  function persist() { if (game) save(LS_GAME, game.toJSON()); }

  // ================= Setup =================
  function renderSetup() {
    const list = $('#playerList');
    list.innerHTML = settings.players.map((n, i) =>
      '<div class="player-row"><span class="num">' + (i + 1) + '</span><input value="' + esc(n) + '" data-i="' + i + '" maxlength="18" autocomplete="off">' +
      (settings.players.length > 1 ? '<button data-del="' + i + '" aria-label="entfernen">×</button>' : '') + '</div>').join('');
    $('#addPlayer').classList.toggle('hidden', settings.players.length >= 8);
    $$('.seg').forEach(seg => {
      const key = seg.dataset.key;
      seg.querySelectorAll('button').forEach(b => b.classList.toggle('active', String(settings[key]) === b.dataset.v));
    });
    $('#legsVal').textContent = settings.legsToWin;
    $('#legsHint').textContent = settings.legsToWin === 1 ? 'Ein Leg' : 'First to ' + settings.legsToWin + ' (Best of ' + (settings.legsToWin * 2 - 1) + ')';
    $('#modeHint').textContent = settings.start + ' · ' + MODE_NAMES[settings.inMode] + ' In · ' + MODE_NAMES[settings.outMode] + ' Out.' +
      (settings.inMode === 'double' ? ' – Punkte zählen erst ab dem ersten Doppel.' : settings.inMode === 'master' ? ' – Punkte zählen erst ab dem ersten Doppel oder Triple.' : '') +
      (settings.outMode === 'double' ? ' Finish nur mit Doppel/Bull.' : settings.outMode === 'master' ? ' Finish mit Doppel oder Triple.' : ' Finish mit jedem Dart.');
    $('#optHandsFree').checked = settings.handsFree;
    $('#optTts').checked = settings.tts;
    $('#optCallRest').checked = settings.callRest;
    $('#resumeBtn').classList.toggle('hidden', !(load(LS_GAME) && !load(LS_GAME).state.finished));
    $('#voiceSupport').textContent = voice.supported
      ? (voice.native ? 'Native Spracherkennung aktiv (de-DE).' : 'Browser-Spracherkennung aktiv (de-DE). Beste Ergebnisse mit Chrome/Android oder Safari/iOS.')
      : (/iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent) && 'ontouchend' in document
        ? 'Spracherkennung nicht verfügbar: Bitte in den iOS-Einstellungen „Siri“ bzw. „Diktierfunktion“ (Allgemein → Tastatur) einschalten und die Seite direkt in Safari öffnen. Eingabe per Tastenfeld geht immer.'
        : 'Dieser Browser unterstützt keine Spracherkennung – bitte die App oder Chrome/Safari nutzen. Eingabe per Tastenfeld geht immer.');
  }

  function bindSetup() {
    $('#playerList').addEventListener('input', e => {
      if (e.target.dataset.i !== undefined) { settings.players[+e.target.dataset.i] = e.target.value; save(LS_SETTINGS, settings); }
    });
    $('#playerList').addEventListener('click', e => {
      const d = e.target.dataset.del;
      if (d !== undefined) { settings.players.splice(+d, 1); save(LS_SETTINGS, settings); renderSetup(); }
    });
    $('#addPlayer').onclick = () => { settings.players.push('Spieler ' + (settings.players.length + 1)); save(LS_SETTINGS, settings); renderSetup(); };
    $$('.seg').forEach(seg => seg.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      const key = seg.dataset.key;
      settings[key] = key === 'start' ? +b.dataset.v : b.dataset.v;
      save(LS_SETTINGS, settings); renderSetup();
    }));
    $('#legsMinus').onclick = () => { settings.legsToWin = Math.max(1, settings.legsToWin - 1); save(LS_SETTINGS, settings); renderSetup(); };
    $('#legsPlus').onclick = () => { settings.legsToWin = Math.min(11, settings.legsToWin + 1); save(LS_SETTINGS, settings); renderSetup(); };
    $('#optHandsFree').onchange = e => { settings.handsFree = e.target.checked; save(LS_SETTINGS, settings); };
    $('#optTts').onchange = e => { settings.tts = e.target.checked; save(LS_SETTINGS, settings); };
    $('#optCallRest').onchange = e => { settings.callRest = e.target.checked; save(LS_SETTINGS, settings); };
    $('#startBtn').onclick = startGame;
    $('#resumeBtn').onclick = () => { const g = load(LS_GAME); if (g) { game = Game.fromJSON(g); enterGame(); } };
  }

  function startGame() {
    const names = settings.players.map((n, i) => (n || '').trim() || 'Spieler ' + (i + 1));
    game = new Game({ start: settings.start, inMode: settings.inMode, outMode: settings.outMode, legsToWin: settings.legsToWin }, names);
    enterGame();
  }

  function enterGame() {
    voice.ttsEnabled = settings.tts;
    $('#setup').classList.remove('active');
    $('#game').classList.add('active');
    closeOverlays();
    render(); persist();
    window.DartVoice.keepAwake(true);
    const p = game.player;
    setTranscript('Tippe aufs Mikrofon und sag z. B. „Triple 20, Doppel 16, Single 5“ oder „hundertvierzig“.', '');
    if (settings.handsFree && voice.supported && !voice.listening) voice.run(true);
    voice.say((game.state.players.length > 1 ? p.name + ', ' : '') + 'Game on!');
  }

  function leaveGame() {
    if (voice.listening) { voice.handsFree = false; voice.stop(); }
    window.DartVoice.keepAwake(false);
    $('#game').classList.remove('active');
    $('#setup').classList.add('active');
    closeOverlays();
    renderSetup();
  }

  // ================= Tastenfeld =================
  function buildPad() {
    const nums = [];
    for (let i = 1; i <= 20; i++) nums.push('<button data-num="' + i + '">' + i + '</button>');
    nums.push('<button data-num="25" class="wide2">25 / Bull</button>');
    nums.push('<button data-num="0" class="wide2 miss">Miss</button>');
    $('#numGrid').innerHTML = nums.join('');
    $('#numGrid').addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b || !game) return;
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
        const v = totalBuf === '' ? 0 : +totalBuf;
        totalBuf = '';
        if (v > 180 || P.IMPOSSIBLE_TOTALS.has(v)) { toast(v + ' ist nicht möglich'); }
        else { setTranscript('Eingabe: <b>' + v + ' Punkte</b>', 'ok'); afterAction(game.total(v)); }
      } else if ((totalBuf + k).length <= 3 && +(totalBuf + k) <= 180) totalBuf = (totalBuf + k).replace(/^0+(?=\d)/, '');
      $('#totalDisplay').textContent = totalBuf || '0';
    });
    $$('.tab').forEach(t => t.onclick = () => {
      $$('.tab').forEach(x => x.classList.toggle('active', x === t));
      $('#padDarts').classList.toggle('hidden', t.dataset.tab !== 'darts');
      $('#padTotal').classList.toggle('hidden', t.dataset.tab !== 'total');
    });
  }
  function setMult(m) { mult = m; $$('.mod').forEach(b => b.classList.toggle('active', +b.dataset.mult === m)); }

  // ================= Overlays & Sonstiges =================
  function openOverlay(id) { $('#' + id).classList.add('open'); }
  function closeOverlays() { $$('.overlay').forEach(o => o.classList.remove('open')); }

  function showWinner() {
    const s = game.state;
    $('#winTitle').textContent = s.players[s.winner].name + ' gewinnt!';
    $('#winStats').innerHTML = '<tr><th>Spieler</th><th>Legs</th><th>Ø</th><th>180</th><th>140+</th><th>High-Fin.</th></tr>' +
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
      settings.handsFree = !settings.handsFree; save(LS_SETTINGS, settings);
      if (voice.listening) { voice.handsFree = settings.handsFree; if (!settings.handsFree) voice.stop(); }
      else if (settings.handsFree && voice.supported) voice.run(true);
      $('#handsFreeBtn').classList.toggle('on', settings.handsFree);
      toast('Freihand-Modus ' + (settings.handsFree ? 'an' : 'aus'));
    };
    $('#undoBtn').onclick = () => { setTranscript('Rückgängig', 'ok'); afterAction(game.undo()); };
    $('#menuBtn').onclick = () => openOverlay('menu');
    $('#mBust').onclick = () => { closeOverlays(); afterAction(game.bust()); };
    $('#mNext').onclick = () => { closeOverlays(); afterAction(game.next()); };
    $('#mTts').onclick = () => { voice.ttsEnabled = !voice.ttsEnabled; settings.tts = voice.ttsEnabled; save(LS_SETTINGS, settings); render(); };
    $('#mQuit').onclick = () => { if (confirm('Spiel wirklich beenden? Der Spielstand bleibt gespeichert.')) leaveGame(); };
    $('#rematchBtn').onclick = () => {
      const s = game.state;
      game = new Game(Object.assign({}, s.config), s.players.map(p => p.name));
      enterGame();
    };
    $('#newGameBtn').onclick = () => { localStorage.removeItem(LS_GAME); leaveGame(); };
    $('#winUndoBtn').onclick = () => { closeOverlays(); afterAction(game.undo()); };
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
  $('#handsFreeBtn').classList.toggle('on', false);
  if (window.speechSynthesis) window.speechSynthesis.getVoices();
})();
