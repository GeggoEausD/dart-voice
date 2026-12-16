/*
 * Online-Bereich: Profil, Turnier erstellen/beitreten, Lobby, K.-o.-Baum, Liga-Tabelle, Live-Ergebnisse.
 * Gespielt wird im normalen Spielbildschirm (app.js → playMatch); hier nur Übersicht und Verwaltung.
 *
 * Datenmodell (Realtime Database):
 *   t/{CODE} = { code, name, host, format: 'ko'|'league', config, status: 'lobby'|'running', created,
 *                players: { uid: { name, at } }, order: [uid…],
 *                results: { matchId: { w, legs, sets, avg, by } },
 *                games: { matchId: { log: [aktion…], here: { uid: true } } } }
 */
(function (root) {
  'use strict';
  const T = root.DartTournament;
  const Net = root.DartNet;
  const PAGES_URL = 'https://geggoeausd.github.io/dart-voice/';
  const LS = 'dartvoice.online';
  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));

  let A = null;                       // Schnittstelle zur App
  let store = load();
  let cur = null;                     // { code, data, view, unsub }
  let connected = null;
  let pendingCode = null;
  const draft = Object.assign({ format: 'ko', type: 'x01', start: 501, inMode: 'single', outMode: 'double', variant: 'standard', legsToWin: 3 }, store.draft);

  function load() { try { return Object.assign({ name: '', list: [] }, JSON.parse(localStorage.getItem(LS))); } catch (e) { return { name: '', list: [] }; } }
  function persist() { try { localStorage.setItem(LS, JSON.stringify(store)); } catch (e) { /* voll */ } }
  const esc = s => A.esc(s);
  const uid = () => (Net.backend ? Net.backend.uid : null);

  async function net() {
    const b = await Net.start();
    if (connected === null) {
      connected = true;
      b.onConnected(ok => { connected = ok; const d = $('#netDot'); if (d) d.classList.toggle('off', !ok); });
    }
    return b;
  }
  function fail(e) { A.toast(Net.errorText(e)); console.warn(e); }

  // ================= Online-Startseite =================
  function renderOnline() {
    const ok = Net.configured();
    $('#netSetup').classList.toggle('hidden', ok);
    $('#netBox').classList.toggle('hidden', !ok);
    $('#netDot').classList.toggle('hidden', !ok);
    if (!ok) return;
    $('#onName').value = store.name;
    if (pendingCode) $('#joinCode').value = pendingCode;
    $('#tList').innerHTML = store.list.length ? store.list.map(x =>
      '<button class="row trow" data-code="' + esc(x.code) + '"><span class="row-l">' + esc(x.name) + '<small>Code ' + esc(x.code) + (x.host ? ' · von dir erstellt' : '') + '</small></span><span class="chev">›</span></button>').join('')
      : '<div class="empty">Noch keine Turniere. Erstelle eins oder tritt mit einem Code bei.</div>';
    net().catch(fail);
  }

  function needName() {
    store.name = ($('#onName').value || '').trim();
    persist();
    if (!store.name) { A.toast('Bitte zuerst deinen Spielernamen eingeben'); $('#onName').focus(); return true; }
    return false;
  }
  function remember(t) {
    store.list = store.list.filter(x => x.code !== t.code);
    store.list.unshift({ code: t.code, name: t.name, host: t.host === uid() });
    store.list = store.list.slice(0, 30);
    persist();
  }

  async function join(code) {
    code = T.normCode(code);
    if (!T.validCode(code)) { A.toast('Bitte den 6-stelligen Turnier-Code eingeben'); return; }
    if (needName()) { pendingCode = code; return; }
    try {
      const b = await net();
      const t = await b.get('t/' + code);
      if (!t) { A.toast('Turnier ' + code + ' nicht gefunden'); return; }
      const mine = t.players && t.players[b.uid];
      if (!mine) {
        if (t.status !== 'lobby') { A.toast('Das Turnier hat schon begonnen'); return; }
        await b.set('t/' + code + '/players/' + b.uid, { name: store.name, at: Date.now() });
      } else if (t.status === 'lobby' && mine.name !== store.name) {
        await b.set('t/' + code + '/players/' + b.uid + '/name', store.name);
      }
      pendingCode = null;
      $('#joinCode').value = '';
      remember(t);
      open(code);
    } catch (e) { fail(e); }
  }

  // ================= Turnier erstellen =================
  function renderCreate() {
    $$('.seg[data-tkey]').forEach(seg => seg.querySelectorAll('button').forEach(b => b.classList.toggle('active', String(draft[seg.dataset.tkey]) === b.dataset.v)));
    $('#tX01').classList.toggle('hidden', draft.type !== 'x01');
    $('#tCricket').classList.toggle('hidden', draft.type !== 'cricket');
    $('#tLegsVal').textContent = draft.legsToWin;
    $('#tLegsHint').textContent = 'First to ' + draft.legsToWin + ' (Best of ' + (draft.legsToWin * 2 - 1) + ')';
    $('#tFormatHint').textContent = draft.format === 'ko'
      ? 'Wer verliert, scheidet aus. Die Auslosung ist zufällig, bei ungerader Teilnehmerzahl gibt es Freilose.'
      : 'Jeder spielt einmal gegen jeden. Sieg = 2 Punkte, danach zählt die Leg-Differenz.';
    if (!$('#tName').value) $('#tName').value = (store.name ? store.name + 's ' : '') + 'Turnier';
  }

  async function create() {
    if (!store.name) { A.toast('Bitte zuerst im Online-Bereich deinen Spielernamen eingeben'); A.show('online'); return; }
    const name = ($('#tName').value || '').trim() || 'Turnier';
    const config = draft.type === 'cricket'
      ? { type: 'cricket', variant: draft.variant, legsToWin: draft.legsToWin, setsToWin: 1 }
      : { type: 'x01', start: draft.start, inMode: draft.inMode, outMode: draft.outMode, legsToWin: draft.legsToWin, setsToWin: 1 };
    $('#tCreateBtn').disabled = true;
    try {
      const b = await net();
      let code = null;
      for (let i = 0; i < 6 && !code; i++) {
        const c = T.makeCode();
        const data = { code: c, name, host: b.uid, format: draft.format, config, status: 'lobby', created: Date.now(), players: { [b.uid]: { name: store.name, at: Date.now() } } };
        const r = await b.transaction('t/' + c, cur => (cur ? undefined : data));
        if (r.committed) code = c;
      }
      if (!code) throw new Error('Kein freier Code gefunden – bitte nochmal versuchen');
      remember({ code, name, host: b.uid });
      open(code);
    } catch (e) { fail(e); }
    $('#tCreateBtn').disabled = false;
  }

  // ================= Turnier-Ansicht =================
  function open(code) {
    if (cur && cur.code === code) { A.show('tview'); return; }
    close();
    cur = { code, data: null, view: null, unsub: null };
    $('#tTitle').textContent = 'Turnier ' + code;
    $('#tBody').innerHTML = '<div class="empty">Lade Turnier …</div>';
    $('#tCta').classList.add('hidden');
    A.show('tview');
    net().then(b => {
      if (!cur || cur.code !== code) return;
      cur.unsub = b.on('t/' + code, data => {
        if (!cur || cur.code !== code) return;
        cur.data = data;
        cur.view = data && data.status !== 'lobby' ? T.view(data) : null;
        if (data) remember(data);
        if ($('#tview').classList.contains('active')) renderT();
        A.onTournament && A.onTournament(data);
      });
    }).catch(fail);
  }
  function close() {
    if (cur && cur.unsub) cur.unsub();
    cur = null;
  }

  const nameOf = (t, u) => (u === null ? 'Freilos' : u === undefined ? 'offen' : (t.players && t.players[u] ? t.players[u].name : '?'));
  function gameLog(t, mid) {
    const g = t.games && t.games[mid];
    const log = g && g.log;
    return log ? (Array.isArray(log) ? log : Object.keys(log).sort((a, b) => a - b).map(k => log[k])) : [];
  }
  function liveOf(t, m) {
    const log = gameLog(t, m.id);
    if (!log.length || m.status !== 'ready') return null;
    try { return T.liveScore(T.replay(t.config, [nameOf(t, m.a), nameOf(t, m.b)], log)); } catch (e) { return null; }
  }
  function modeText(c) {
    const fmt = 'First to ' + c.legsToWin + (c.legsToWin === 1 ? ' Leg' : ' Legs');
    if (c.type === 'cricket') return 'Cricket ' + (c.variant === 'cutthroat' ? 'Cut Throat' : 'Standard') + ' · ' + fmt;
    const ab = { single: 'S', double: 'D', master: 'M' };
    return c.start + ' ' + ab[c.inMode] + 'I/' + ab[c.outMode] + 'O · ' + fmt;
  }

  function renderT() {
    if (!cur) return;
    const t = cur.data, me = uid();
    const cta = $('#tCta');
    if (!t) { $('#tBody').innerHTML = '<div class="empty">Turnier nicht gefunden.<br><button class="btn ghost small" id="tForget">Aus meiner Liste entfernen</button></div>'; cta.classList.add('hidden'); return; }
    $('#tTitle').textContent = t.name;
    const players = Object.keys(t.players || {}).map(u => ({ uid: u, name: t.players[u].name, at: t.players[u].at || 0 })).sort((a, b) => a.at - b.at);
    const isHost = t.host === me;
    let h = '<div class="tcard"><div class="tcode"><span>Turnier-Code</span><b>' + esc(t.code) + '</b></div>' +
      '<div class="tmeta">' + (t.format === 'league' ? 'Liga' : 'K.-o.-System') + ' · ' + esc(modeText(t.config)) + '<br>' + players.length + ' Teilnehmer</div></div>';

    if (t.status === 'lobby') {
      h += '<h2 class="sec">Teilnehmer (' + players.length + ')</h2><div class="group">' + players.map(p =>
        '<div class="row"><span class="row-l"><span>' + esc(p.name) + (p.uid === me ? ' <em class="you">Du</em>' : '') + '</span></span>' +
        (p.uid === t.host ? '<span class="tag">Host</span>' : isHost ? '<button class="btn ghost small danger" data-kick="' + esc(p.uid) + '">Entfernen</button>' : '') + '</div>').join('') + '</div>';
      h += '<p class="hint">' + (isHost
        ? 'Teile den Code oder den Link (Pfeil oben rechts). Sobald alle drin sind, startest du das Turnier – die Auslosung ist zufällig.'
        : 'Warte, bis ' + esc(nameOf(t, t.host)) + ' das Turnier startet.') + '</p>';
      if (isHost) {
        cta.innerHTML = '<button class="btn primary wide big" id="tStart"' + (players.length < 2 ? ' disabled' : '') + '>' + (players.length < 2 ? 'Warte auf Mitspieler …' : 'Turnier starten (' + players.length + ' Spieler)') + '</button>';
      } else if (t.players && t.players[me]) {
        cta.innerHTML = '<button class="btn ghost wide danger" id="tLeave">Turnier verlassen</button>';
      } else cta.innerHTML = '';
      cta.classList.toggle('hidden', !cta.innerHTML);
      $('#tBody').innerHTML = h;
      return;
    }

    cta.classList.add('hidden');
    const v = cur.view;
    if (v.champion !== undefined) {
      h += '<div class="champ"><span>🏆</span><b>' + esc(nameOf(t, v.champion)) + '</b><small>gewinnt das Turnier' + (v.champion === me ? ' – Glückwunsch!' : '') + '</small></div>';
    } else if (t.players && t.players[me]) {
      const m = T.nextMatchFor(v, me);
      if (m) {
        const opp = m.a === me ? m.b : m.a;
        const here = t.games && t.games[m.id] && t.games[m.id].here && t.games[m.id].here[opp];
        const live = liveOf(t, m);
        h += '<div class="mycard"><span class="mc-r">Dein Match · ' + esc(m.roundName) + '</span><b>gegen ' + esc(nameOf(t, opp)) + '</b>' +
          '<small>' + (here ? '<i class="dot-on"></i> ' + esc(nameOf(t, opp)) + ' ist im Spiel' : esc(nameOf(t, opp)) + ' ist noch nicht im Spiel') + '</small>' +
          '<button class="btn primary wide big" data-play="' + esc(m.id) + '">' + (live ? 'Weiterspielen' : 'Spielen') + '</button></div>';
      } else {
        const waiting = v.matches.find(x => x.status === 'waiting' && (x.a === me || x.b === me));
        const out = t.format !== 'league' && !waiting;
        h += '<div class="mycard dim"><b>' + (waiting ? 'Warte auf deinen nächsten Gegner' : out ? 'Ausgeschieden' : 'Alle deine Spiele sind gespielt') + '</b>' +
          '<small>' + (waiting ? esc(waiting.roundName) + ' – das andere Match läuft noch.' : 'Du kannst die laufenden Spiele live verfolgen.') + '</small></div>';
      }
    }

    if (t.format === 'league') {
      h += '<h2 class="sec">Tabelle</h2><div class="group"><table class="ttable"><tr><th>#</th><th class="l">Spieler</th><th>Sp</th><th>S</th><th>Legs</th><th>Pkt</th><th>Ø</th></tr>' +
        v.table.map((r, i) => '<tr class="' + (r.uid === me ? 'me' : '') + '"><td>' + (i + 1) + '</td><td class="l">' + esc(nameOf(t, r.uid)) + '</td><td>' + r.played + '</td><td>' + r.won + '</td><td>' + r.legsFor + ':' + r.legsAgainst + '</td><td><b>' + r.points + '</b></td><td>' + (r.avg ? r.avg.toFixed(t.config.type === 'cricket' ? 2 : 1) : '–') + '</td></tr>').join('') +
        '</table></div>';
    }
    v.rounds.forEach(r => {
      const list = r.matches.filter(m => t.format === 'league' || m.status !== 'bye' || r.matches.every(x => x.status === 'bye'));
      if (!list.length) return;
      h += '<h2 class="sec">' + esc(r.name) + '</h2><div class="group">' + list.map(m => matchRow(t, m, me)).join('') + '</div>';
    });
    if (isHost && v.champion === undefined) h += '<p class="hint">Als Host kannst du ein Match antippen und das Ergebnis selbst eintragen (z. B. wenn jemand ausfällt).</p>';
    h += '<button class="btn ghost wide" id="tForget">Aus meiner Liste entfernen</button>';
    $('#tBody').innerHTML = h;
  }

  function matchRow(t, m, me) {
    const live = liveOf(t, m);
    let sa = '', sb = '', st = '', cls = m.status;
    if (m.status === 'done') { sa = m.result.legs ? m.result.legs[0] : (m.result.w === 0 ? 'S' : ''); sb = m.result.legs ? m.result.legs[1] : (m.result.w === 1 ? 'S' : ''); st = 'Fertig'; }
    else if (live) { sa = live.legs[0]; sb = live.legs[1]; st = 'Live'; cls = 'live'; }
    else if (m.status === 'bye') st = 'Freilos';
    else if (m.status === 'waiting') st = 'Wartet';
    else st = 'Offen';
    const pl = (u, s, won, turn, rest) => '<span class="mp' + (won ? ' win' : '') + (u === me ? ' me' : '') + '"><span class="pn">' + (turn ? '<i class="turn"></i>' : '') + esc(nameOf(t, u)) + '</span>' +
      (rest !== undefined ? '<span class="rest">' + rest + '</span>' : '') + '<span class="ps">' + s + '</span></span>';
    const done = m.status === 'done' || m.status === 'bye';
    return '<button class="mrow ' + cls + '" data-mid="' + esc(m.id) + '"><span class="mps">' +
      pl(m.a, sa, done && m.winner === m.a, live && live.current === 0, live ? live.rest[0] : undefined) +
      pl(m.b, sb, done && m.winner === m.b, live && live.current === 1, live ? live.rest[1] : undefined) +
      '</span><span class="mst ' + cls + '">' + st + '</span></button>';
  }

  function play(m, spectator) {
    const t = cur.data, me = uid();
    A.playMatch({
      code: t.code, mid: m.id, config: t.config, uids: [m.a, m.b], names: [nameOf(t, m.a), nameOf(t, m.b)],
      title: t.name + ' · ' + m.roundName, me: spectator ? -1 : (m.a === me ? 0 : 1), uid: me,
    });
  }

  async function matchClick(mid) {
    const t = cur.data, v = cur.view, me = uid();
    const m = T.findMatch(v, mid);
    if (!m) return;
    const mine = m.a === me || m.b === me;
    const live = gameLog(t, m.id).length > 0;
    if (m.status === 'ready' && mine) { play(m, false); return; }
    if (m.status === 'ready' && t.host === me) {
      const opts = [{ value: 0, label: esc(nameOf(t, m.a)) }, { value: 1, label: esc(nameOf(t, m.b)) }];
      if (live) opts.push({ value: 2, label: 'Zuschauen' });
      const r = await A.ask('Ergebnis eintragen', 'Wer hat das Match gewonnen?' + (live ? ' Oder das laufende Spiel live ansehen.' : ''), opts);
      if (r === null) return;
      if (r === 2) { play(m, true); return; }
      const legs = r === 0 ? [t.config.legsToWin, 0] : [0, t.config.legsToWin];
      try { await Net.backend.transaction('t/' + t.code + '/results/' + m.id, c => (c ? undefined : { w: r, legs, manual: true, by: me })); }
      catch (e) { fail(e); }
      return;
    }
    if (m.status === 'ready' && live) { play(m, true); return; }
    if (m.status === 'done') {
      const r = m.result;
      A.toast(nameOf(t, m.winner) + ' gewinnt ' + (r.legs ? r.legs[0] + ':' + r.legs[1] : '') + (r.avg ? ' · Ø ' + r.avg[0] + ' / ' + r.avg[1] : '') + (r.manual ? ' (vom Host gewertet)' : ''));
      return;
    }
    A.toast(m.status === 'ready' ? 'Das Match hat noch nicht begonnen' : m.status === 'bye' ? 'Freilos – kampflos weiter' : 'Die Gegner stehen noch nicht fest');
  }

  async function startTournament() {
    const t = cur.data;
    const ids = Object.keys(t.players || {});
    if (ids.length < 2) return;
    if (!confirm('Turnier mit ' + ids.length + ' Spielern starten? Danach kann niemand mehr beitreten.')) return;
    try { await Net.backend.update('t/' + t.code, { order: T.shuffle(ids), status: 'running', started: Date.now() }); }
    catch (e) { fail(e); }
  }

  async function share() {
    if (!cur || !cur.data) return;
    const t = cur.data;
    const url = PAGES_URL + '?t=' + t.code;
    const text = 'Spiel mit beim Darts-Turnier „' + t.name + '“ in Dart Voice! Code: ' + t.code;
    try {
      if (navigator.share) { await navigator.share({ title: 'Dart Voice Turnier', text, url }); return; }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(text + '\n' + url); A.toast('Einladung kopiert'); }
    catch (e) { A.toast('Code: ' + t.code); }
  }

  function bind() {
    $('#onName').addEventListener('change', () => { store.name = $('#onName').value.trim(); persist(); });
    $('#tNew').onclick = () => { if (!needName()) A.show('tcreate'); };
    $('#joinBtn').onclick = () => join($('#joinCode').value);
    $('#joinCode').addEventListener('input', e => { const v = T.normCode(e.target.value); if (e.target.value !== v) e.target.value = v; });
    $('#joinCode').addEventListener('keydown', e => { if (e.key === 'Enter') join(e.target.value); });
    $('#tList').addEventListener('click', e => { const b = e.target.closest('[data-code]'); if (b) open(b.dataset.code); });
    $$('[data-back]').forEach(b => b.onclick = () => { if (b.closest('#tview')) close(); A.show(b.dataset.back); });
    $$('.seg[data-tkey]').forEach(seg => seg.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      draft[seg.dataset.tkey] = seg.dataset.tkey === 'start' ? +b.dataset.v : b.dataset.v;
      store.draft = draft; persist(); renderCreate();
    }));
    $$('[data-tstep]').forEach(b => b.onclick = () => { draft.legsToWin = Math.max(1, Math.min(11, draft.legsToWin + +b.dataset.tstep)); store.draft = draft; persist(); renderCreate(); });
    $('#tCreateBtn').onclick = create;
    $('#tShare').onclick = share;
    $('#tview').addEventListener('click', async e => {
      const t = e.target;
      if (t.closest('#tStart')) return startTournament();
      if (t.closest('#tLeave')) {
        if (!confirm('Turnier verlassen?')) return;
        try { await Net.backend.remove('t/' + cur.code + '/players/' + uid()); } catch (err) { fail(err); return; }
        store.list = store.list.filter(x => x.code !== cur.code); persist(); close(); A.show('online'); return;
      }
      if (t.closest('#tForget')) { store.list = store.list.filter(x => x.code !== cur.code); persist(); close(); A.show('online'); return; }
      const kick = t.closest('[data-kick]');
      if (kick) { try { await Net.backend.remove('t/' + cur.code + '/players/' + kick.dataset.kick); } catch (err) { fail(err); } return; }
      const p = t.closest('[data-play]');
      if (p) { const m = T.findMatch(cur.view, p.dataset.play); if (m) play(m, false); return; }
      const r = t.closest('[data-mid]');
      if (r) matchClick(r.dataset.mid);
    });
  }

  function onShow(id) {
    if (id === 'online') renderOnline();
    if (id === 'tcreate') renderCreate();
    if (id === 'tview') renderT();
  }

  function init(api) {
    A = api;
    bind();
    const m = /[?&]t=([A-Za-z0-9]{6})/.exec(location.search);
    if (m) {
      pendingCode = T.normCode(m[1]);
      try { history.replaceState(null, '', location.pathname); } catch (e) { /* egal */ }
      setTimeout(() => {
        A.show('online');
        if (!Net.configured()) return;
        if (store.name) join(pendingCode);
        else A.toast('Gib deinen Namen ein und tippe auf „Beitreten“');
      }, 50);
    }
  }

  root.DartOnline = { init, onShow, open, back: () => (cur ? A.show('tview') : A.show('online')), get current() { return cur; } };
})(window);
