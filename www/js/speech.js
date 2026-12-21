/*
 * Spracherkennung + Sprachausgabe.
 * - In der nativen App (iOS/Android über Capacitor): Plugins
 *   @capacitor-community/speech-recognition und @capacitor-community/text-to-speech
 * - Im Browser: Web Speech API (Chrome, Edge, Safari)
 */
(function (root) {
  'use strict';
  const Cap = root.Capacitor;
  const isNative = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());
  const plugin = name => (Cap && Cap.registerPlugin ? Cap.registerPlugin(name) : (Cap && Cap.Plugins && Cap.Plugins[name]));
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  class Voice {
    constructor(opts) {
      this.lang = opts.lang || 'de-DE';
      this.onResult = opts.onResult || (() => {});   // (alternativen[]) => void
      this.onPartial = opts.onPartial || (() => {});
      this.onState = opts.onState || (() => {});     // 'idle' | 'listening' | 'speaking'
      this.onError = opts.onError || (() => {});
      this.silenceMs = opts.silenceMs || 1100;
      this.handsFree = false;
      this.listening = false;
      this.speaking = false;
      this.ttsEnabled = true;
      this.expressive = true;
      this.voiceId = null;
      this.voiceLang = null;
      this.baseRate = 1.0;
      this._stopRequested = false;
      this.native = isNative;
      this.SR = isNative ? plugin('SpeechRecognition') : null;
      this.TTS = isNative ? plugin('TextToSpeech') : null;
      this.WebSR = root.SpeechRecognition || root.webkitSpeechRecognition || null;
    }

    get supported() { return this.native ? !!this.SR : !!this.WebSR; }

    async ensurePermission() {
      if (!this.native) return true;
      try {
        const av = await this.SR.available();
        if (!av.available) { this.onError('Spracherkennung auf diesem Gerät nicht verfügbar'); return false; }
        let st = await this.SR.checkPermissions();
        if (st.speechRecognition !== 'granted') st = await this.SR.requestPermissions();
        if (st.speechRecognition !== 'granted') { this.onError('Mikrofon-/Spracherkennungs-Berechtigung fehlt'); return false; }
        return true;
      } catch (e) { this.onError('Berechtigung: ' + (e.message || e)); return false; }
    }

    /** Einmal zuhören; liefert Liste von Alternativen oder null. */
    listenOnce() {
      return this.native ? this._listenNative() : this._listenWeb();
    }

    /*
     * Browser (Safari/Chrome): EINE durchgehende Erkennung (continuous) statt Neustart pro Eingabe.
     * Neustarts kosten auf dem iPhone jedes Mal ~1 s, in der Zeit gesprochene Worte gehen verloren.
     * Wir schneiden die Eingaben selbst: Sobald der Zwischenstand eine vollständige Eingabe ist
     * (judge → kurze Wartezeit), wird sofort übernommen – ohne auf das Ende-Signal des Browsers zu warten.
     */
    _listenWeb() {
      if (!this.WebSR) { this.onError('Dieser Browser unterstützt keine Spracherkennung'); return Promise.resolve(null); }
      return new Promise(resolve => {
        this._waiter = resolve;
        this._webActive = true;
        if (!this._rec) this._startWebRec();
        else if (this._ready) this.onState('listening');
        if (this._pending) this._schedule(this._pending);
      });
    }

    /** Erkennung beenden und warten, bis der Browser das Mikrofon wirklich freigegeben hat. */
    _close(rec) {
      if (!rec) return this._closing || Promise.resolve();
      const p = new Promise(res => {
        rec.__released = res;
        setTimeout(res, 1200);                    // falls kein onend kommt
        try { rec.abort(); } catch (e) { res(); }
      });
      this._closing = p;
      p.then(() => { if (this._closing === p) this._closing = null; });
      return p;
    }

    _startWebRec() {
      if (!this._webActive || this._rec || this._startPending) return;
      const later = (wait, ms) => {
        this._startPending = true;
        const go = () => { this._startPending = false; this._startWebRec(); };
        if (wait) wait.then(go); else setTimeout(go, ms);
      };
      // Neues Mikro erst, wenn das alte frei ist – sonst meldet Safari „audio-capture“
      if (this._closing) return later(this._closing);
      // Kurz nach einer Ansage hält iOS die Audio-Sitzung noch fest
      const since = Date.now() - (this._spokeAt || 0);
      if (since < 400) return later(null, 400 - since);
      if (this._retryAt && Date.now() < this._retryAt) return later(null, this._retryAt - Date.now());
      const rec = new this.WebSR();
      rec.lang = this.lang;
      rec.interimResults = true;
      rec.continuous = true;
      rec.maxAlternatives = 3;
      this._rec = rec;
      this._ready = false;
      this._lastStart = this._lastEvent = Date.now();
      this._watch();
      this._seen = [];            // pro Ergebnis-Index: bereits verbrauchte Wörter
      this._pending = null;
      const started = Date.now();
      const ready = () => { if (this._rec === rec && !this._ready) { this._ready = true; this._capFails = 0; if (this._waiter) this.onState('listening'); } };
      rec.onstart = ready;
      rec.onaudiostart = ready;
      rec.onresult = ev => { if (this._rec === rec) { ready(); this._fails = 0; this._lastEvent = Date.now(); this._onWebResult(ev); } };
      rec.onsoundstart = rec.onspeechstart = () => { if (this._rec === rec) this._lastEvent = Date.now(); };
      rec.onerror = ev => {
        if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
          this._fatal = true;
          this.handsFree = false;
          this.onError(ev.error === 'service-not-allowed' ? 'Spracherkennung blockiert – auf iPhone/iPad „Siri“ bzw. „Diktierfunktion“ einschalten' : 'Mikrofonzugriff verweigert – bitte in den Browser-Einstellungen erlauben');
        } else if (ev.error === 'network') {
          this.onError('Spracherkennung braucht eine Internetverbindung');
        } else if (ev.error === 'audio-capture') {
          // meist nur kurz belegt (vorherige Erkennung/Ansage) -> leise mit Pause erneut versuchen
          this._capFails = (this._capFails || 0) + 1;
          this._retryAt = Date.now() + Math.min(3000, 400 * this._capFails);
          if (this._capFails === 5) this.onError('Mikrofon ist belegt – andere Apps mit Mikrofon (Anruf, Sprachmemo, Siri) schließen');
        }
      };
      rec.onend = () => {
        if (rec.__released) rec.__released();
        if (this._rec !== rec) return;
        this._rec = null;
        this._ready = false;
        if (this._pending) this._commit();            // Rest noch übernehmen
        if (this._fatal) { this._fatal = false; this._webActive = false; this._resolve(null); return; }
        if (!this._webActive) return;
        // Safari beendet die Erkennung gelegentlich von selbst -> sofort neu starten
        const quick = Date.now() - started < 1500;
        this._fails = quick ? (this._fails || 0) + 1 : 0;
        if (this._fails > 6) { this._webActive = false; this.onError('Spracherkennung startet nicht – bitte Mikro erneut antippen'); this._resolve(null); return; }
        if (this._waiter) this.onState('starting');
        setTimeout(() => this._startWebRec(), quick ? Math.min(1500, 120 * this._fails) : 0);
      };
      try { rec.start(); } catch (e) { this._rec = null; this._retryAt = Date.now() + 500; }   // Wächter startet erneut
    }

    /** Neue (noch nicht verbrauchte) Wörter aus allen Ergebnissen; iOS liefert teils kumulierte Texte. */
    _onWebResult(ev) {
      const res = ev.results;
      const words = t => String(t || '').trim().split(/\s+/).filter(Boolean);
      let head = [], last = -1, allFinal = true;
      for (let i = 0; i < res.length; i++) {
        const w = words(res[i][0] && res[i][0].transcript);
        const fresh = w.slice(this._seen[i] || 0);
        if (fresh.length) { head = head.concat(fresh); last = i; }
        if (!res[i].isFinal) allFinal = false;
      }
      if (last < 0) return;
      const text = head.join(' ');
      // Alternativen: letzte Ergebniszeile durch die anderen Hypothesen ersetzen
      const alts = [text];
      const lastWords = words(res[last][0].transcript).slice(this._seen[last] || 0).length;
      const prefix = head.slice(0, head.length - lastWords).join(' ');
      for (let k = 1; k < res[last].length; k++) {
        const a = words(res[last][k].transcript).slice(this._seen[last] || 0).join(' ');
        if (a) alts.push((prefix ? prefix + ' ' : '') + a);
      }
      this._pending = { alts, counts: Array.from(res).map(r => words(r[0] && r[0].transcript).length), final: allFinal };
      if (!(this._judge(this._pending) || {}).ignore) this.onPartial(text);
      this._schedule(this._pending);
    }

    /** Bewertung der besten Hypothese: die erste, die nicht nur aus Füllwörtern besteht. */
    _judge(p) {
      if (!this.judge) return null;
      let first = null;
      for (const a of p.alts) {
        const j = this.judge(a) || {};
        if (!j.ignore) return j;
        first = first || j;
      }
      return first;
    }

    _schedule(p) {
      clearTimeout(this._commitTimer);
      if (!this._waiter) return;                         // App verarbeitet gerade -> später
      const j = this._judge(p);
      if (j && j.ignore && p.final) { this._consume(p); return; }
      let delay = j && j.delay !== undefined ? j.delay : this.silenceMs;
      if (p.final) delay = Math.min(delay, j && j.ignore ? 0 : 200);
      this._commitTimer = setTimeout(() => this._commit(), delay);
    }

    _consume(p) {
      p.counts.forEach((c, i) => { this._seen[i] = Math.max(this._seen[i] || 0, c); });
      if (this._pending === p) this._pending = null;
    }

    _commit() {
      clearTimeout(this._commitTimer);
      const p = this._pending;
      if (!p) return;
      this._consume(p);
      const j = this._judge(p);
      if (j && j.ignore) return;                         // nur Füllwörter / Nachzügler
      if (this._waiter) this._resolve(p.alts);
    }

    _resolve(v) {
      const w = this._waiter;
      this._waiter = null;
      if (w) w(v);
    }

    _abortSpeech() {
      this._sayToken = (this._sayToken || 0) + 1;
      this.speaking = false;
      try { if (root.speechSynthesis) { root.speechSynthesis.cancel(); root.speechSynthesis.resume(); } } catch (e) { /* egal */ }
    }

    /** Wächter: Erkennung, die nicht startet oder stumm geworden ist, neu starten. */
    _watch() {
      clearInterval(this._watchTimer);
      this._watchTimer = setInterval(() => {
        if (!this._webActive || this.native) return;
        const now = Date.now();
        if (!this._rec) { if (!this._startPending && !this._closing && now - (this._lastStart || 0) > 3000) this._startWebRec(); return; }
        const stale = !this._ready ? now - this._lastStart > 5000 : now - this._lastEvent > 45000 && !this._pending;
        if (stale) this.restart();
      }, 1000);
    }

    /** Erkennung neu aufsetzen (z. B. nach Rückkehr in die App). */
    restart() {
      if (this.native || !this._webActive) return;
      const rec = this._rec;
      this._rec = null;
      this._ready = false;
      if (this._pending) this._commit();
      this._close(rec);
      if (this._waiter) this.onState('starting');
      this._startWebRec();                        // wartet selbst, bis das Mikro frei ist
    }

    /** Erkennung anhalten (z. B. während der Ansage, damit das Mikro sie nicht mithört). */
    _stopWeb() {
      this._webActive = false;
      clearInterval(this._watchTimer);
      clearTimeout(this._commitTimer);
      this._pending = null;
      const rec = this._rec;
      this._rec = null;
      this._ready = false;
      this._close(rec);
      this._resolve(null);
    }

    async _listenNative() {
      const SR = this.SR;
      let latest = null, done = false, silenceTimer = null, maxTimer = null;
      const handles = [];
      return new Promise(async resolve => {
        const finish = async () => {
          if (done) return; done = true;
          clearTimeout(silenceTimer); clearTimeout(maxTimer);
          this._nativeStop = null;
          try { await SR.stop(); } catch (e) { /* schon gestoppt */ }
          for (const h of handles) { try { await h.remove(); } catch (e) { /* egal */ } }
          resolve(latest);
        };
        this._nativeStop = finish;
        handles.push(await SR.addListener('partialResults', d => {
          if (!d || !d.matches || !d.matches.length) return;
          latest = d.matches;
          this.onPartial(d.matches[0]);
          clearTimeout(silenceTimer);
          const j = this._judge({ alts: d.matches });
          silenceTimer = setTimeout(finish, j && j.delay !== undefined && !j.ignore ? j.delay : this.silenceMs);
        }));
        handles.push(await SR.addListener('listeningState', d => {
          if (d && d.status === 'stopped') setTimeout(finish, 150);
        }));
        maxTimer = setTimeout(finish, 9000);
        try {
          await SR.start({ language: this.lang, maxResults: 5, partialResults: true, popup: false });
        } catch (e) {
          // Android meldet "No match" / Timeout als Fehler -> einfach neu starten
          finish();
        }
      });
    }

    stop() {
      this._stopRequested = true;
      this._stopWeb();
      if (this._nativeStop) this._nativeStop();
    }

    /** Schleife für Freihand-Modus bzw. Einzelaufnahme */
    async run(handsFree) {
      if (this.listening) {
        this.handsFree = false;
        this.stop();
        // Notbremse: Endet die Schleife nicht von selbst, wird sie verworfen
        const id = this._runId;
        setTimeout(() => {
          if (this.listening && this._runId === id) { this._runId++; this._stopWeb(); this.listening = false; this.onState('idle'); }
        }, 1200);
        return;
      }
      this.handsFree = handsFree;
      if (!(await this.ensurePermission())) return;
      this._stopRequested = false;
      this.listening = true;
      const runId = this._runId = (this._runId || 0) + 1;
      try {
        do {
          // Ansage läuft: warten (mit Notausgang, falls die Sprachausgabe hängt)
          const t0 = Date.now();
          while (this.speaking && Date.now() - t0 < 15000) await sleep(60);
          if (this.speaking) this._abortSpeech();
          if (this._stopRequested || runId !== this._runId) break;
          this.onState(this.native || this._ready ? 'listening' : 'starting');
          const epoch = this._epoch;
          let alts = null;
          try { alts = await this.listenOnce(); } catch (e) { console.warn('Zuhören', e); await sleep(300); }
          if (alts && alts.length && !this._stopRequested && epoch === this._epoch) {
            this.onState('processing');
            // Fehler bei der Verarbeitung dürfen die Schleife nie beenden – sonst „hängt“ das Mikro
            try { await this.onResult(alts); } catch (e) { console.warn('Verarbeitung', e); }
          }
          if (this.handsFree && this.native) await sleep(300);
        } while (this.handsFree && !this._stopRequested && runId === this._runId);
      } finally {
        if (runId === this._runId) {
          this._stopWeb();
          this.listening = false;
          this.onState('idle');
        }
      }
    }

    /**
     * Spricht Text oder eine Liste von Teilen { text, rate, pitch, volume }.
     * Tempo/Tonhöhe pro Teil ergeben die Betonung (z. B. bei einer 180).
     */
    async say(input) {
      if (!this.ttsEnabled || !input) return;
      const raw = (Array.isArray(input) ? input : [{ text: String(input) }]).filter(p => p && p.text);
      if (!raw.length) return;
      // Teile mit gleicher Betonung zusammenfassen: jede einzelne Ansage kostet auf dem iPhone eine Pause
      const parts = [];
      for (const p of raw) {
        const prev = parts[parts.length - 1];
        const k = q => JSON.stringify(this._params(q));
        if (prev && k(prev) === k(p)) prev.text += (/[.!?…,:;]$/.test(prev.text.trim()) ? ' ' : '. ') + p.text;
        else parts.push(Object.assign({}, p));
      }
      const wasListening = this.listening;
      const token = this._sayToken = (this._sayToken || 0) + 1;   // neuere Ansage ersetzt eine laufende
      this.speaking = true;
      this._epoch = (this._epoch || 0) + 1;
      if (wasListening) { this._stopWeb(); if (this._nativeStop) this._nativeStop(); }
      this.onState('speaking');
      try {
        if (!this.native && root.speechSynthesis) { root.speechSynthesis.cancel(); try { root.speechSynthesis.resume(); } catch (e) { /* egal */ } }
        for (const p of parts) {
          if (token !== this._sayToken) return;
          await this._speakPart(p);
        }
      } catch (e) { /* Sprachausgabe optional */ }
      finally {
        if (token === this._sayToken) {
          this._spokeAt = Date.now();
          this.speaking = false;
          if (this.listening) this.onState(this.native || this._ready ? 'listening' : 'starting');
          else this.onState('idle');
        }
      }
    }

    _params(p) {
      const expr = this.expressive !== false;
      const base = this.baseRate || 1.0;
      return {
        rate: Math.max(0.5, Math.min(1.6, (expr && p.rate ? p.rate : 1.0) * base)),
        pitch: Math.max(0.6, Math.min(1.6, expr && p.pitch ? p.pitch : 1.0)),
        volume: expr && p.volume ? p.volume : 1.0,
      };
    }

    async _speakPart(p) {
      const prm = this._params(p);
      const lang = this.voiceLang || this.lang;
      if (this.native && this.TTS) {
        const opts = { text: p.text, lang, rate: prm.rate, pitch: prm.pitch, volume: prm.volume, category: 'playback' };
        if (this.voiceId !== null && this.voiceId !== undefined && this.voiceId !== '') opts.voice = +this.voiceId;
        // Zeitlimit: hängt die native Sprachausgabe, geht es trotzdem weiter
        await Promise.race([this.TTS.speak(opts).catch(() => {}), sleep(1500 + p.text.length * 110)]);
        return;
      }
      if (!root.speechSynthesis) return;
      await new Promise(res => {
        const u = new SpeechSynthesisUtterance(p.text);
        u.lang = lang; u.rate = prm.rate; u.pitch = prm.pitch; u.volume = prm.volume;
        const v = this._webVoice();
        if (v) { try { u.voice = v; u.lang = v.lang; } catch (e) { /* Stimme nicht setzbar */ } }
        let done = false, started = false;
        const timers = [];
        const fin = () => { if (!done) { done = true; timers.forEach(clearTimeout); res(); } };
        u.onstart = () => { started = true; this._ttsStuck = 0; };
        u.onend = u.onerror = fin;
        root.speechSynthesis.speak(u);
        // iOS: Sprachausgabe startet manchmal nicht (bleibt „hängen“) -> nach kurzer Zeit abbrechen
        timers.push(setTimeout(() => {
          if (started || done) return;
          this._ttsStuck = (this._ttsStuck || 0) + 1;
          try { root.speechSynthesis.cancel(); root.speechSynthesis.resume(); } catch (e) { /* egal */ }
          fin();
        }, 1600));
        timers.push(setTimeout(fin, 1500 + p.text.length * 110 / prm.rate));
      });
    }

    _webVoice() {
      const all = root.speechSynthesis ? root.speechSynthesis.getVoices() : [];
      if (this.voiceId) {
        const v = all.find(x => x.voiceURI === this.voiceId);
        if (v) return v;
      }
      const lang = (this.voiceLang || this.lang).slice(0, 2);
      return rankVoices(all.filter(x => x.lang && x.lang.toLowerCase().startsWith(lang)))[0] || null;
    }

    /** Verfügbare Stimmen für eine Sprache ('de' | 'en'), beste zuerst. */
    async listVoices(lang) {
      let list = [];
      if (this.native && this.TTS) {
        try {
          const r = await this.TTS.getSupportedVoices();
          list = (r.voices || []).map((v, i) => ({ id: String(i), name: v.name, lang: v.lang }));
        } catch (e) { list = []; }
      } else if (root.speechSynthesis) {
        let all = root.speechSynthesis.getVoices();
        if (!all.length) {
          await new Promise(res => {
            const t = setTimeout(res, 1500);
            root.speechSynthesis.addEventListener('voiceschanged', () => { clearTimeout(t); res(); }, { once: true });
          });
          all = root.speechSynthesis.getVoices();
        }
        list = all.map(v => ({ id: v.voiceURI, name: v.name, lang: v.lang }));
      }
      list = list.filter(v => v.lang && v.lang.replace('_', '-').toLowerCase().startsWith(lang));
      return rankVoices(list);
    }
  }

  // Hochwertige Stimmen nach vorn (Premium/Erweitert/Enhanced/Neural/Google)
  function voiceScore(v) {
    const n = (v.name || '') + ' ' + (v.id || v.voiceURI || '');
    let s = 0;
    if (/premium/i.test(n)) s += 40;
    if (/erweitert|enhanced|neural|natural/i.test(n)) s += 30;
    if (/google/i.test(n)) s += 15;
    if (/siri/i.test(n)) s += 10;
    if (/compact|eloquence|grandma|grandpa|rocko|shelley|flo|reed|sandy|eddy|bad news|bahh|bells|boing|bubbles|cellos|wobble|jester|organ|superstar|trinoids|whisper|zarvox|albert|fred|junior|kathy|ralph/i.test(n)) s -= 50;
    if (/en-gb|en_gb/i.test(v.lang || '')) s += 5;
    return s;
  }
  function rankVoices(list) { return list.slice().sort((a, b) => voiceScore(b) - voiceScore(a)); }

  let wantAwake = false;
  async function keepAwake(on) {
    wantAwake = on;
    try {
      if (isNative) {
        const KA = plugin('KeepAwake');
        if (KA) await (on ? KA.keepAwake() : KA.allowSleep());
      } else if (navigator.wakeLock) {
        if (on && (!root._wakeLock || root._wakeLock.released)) {
          root._wakeLock = await navigator.wakeLock.request('screen');
        }
        if (!on && root._wakeLock) { await root._wakeLock.release(); root._wakeLock = null; }
      }
    } catch (e) { /* optional */ }
  }

  // Nach Rückkehr in die App (Sperrbildschirm, App-Wechsel): Bildschirmsperre-Schutz erneuern
  if (root.document) {
    root.document.addEventListener('visibilitychange', () => {
      if (root.document.visibilityState === 'visible' && wantAwake) keepAwake(true);
    });
  }

  root.DartVoice = { Voice, keepAwake, isNative };
})(window);
