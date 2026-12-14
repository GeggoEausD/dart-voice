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

    _listenWeb() {
      return new Promise(resolve => {
        if (!this.WebSR) { this.onError('Dieser Browser unterstützt keine Spracherkennung'); return resolve(null); }
        const rec = new this.WebSR();
        rec.lang = this.lang;
        rec.interimResults = true;
        rec.maxAlternatives = 5;
        rec.continuous = false;
        let finalAlts = null, lastInterim = null, done = false;
        const finish = () => { if (done) return; done = true; this._rec = null; resolve(finalAlts || (lastInterim ? [lastInterim] : null)); };
        rec.onresult = ev => {
          for (let i = ev.resultIndex; i < ev.results.length; i++) {
            const r = ev.results[i];
            if (r.isFinal) {
              finalAlts = Array.from(r).map(a => a.transcript);
            } else {
              lastInterim = r[0].transcript;
              this.onPartial(lastInterim);
            }
          }
        };
        rec.onerror = ev => {
          if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
            this.handsFree = false;
            this.onError(ev.error === 'service-not-allowed' ? 'Spracherkennung blockiert – auf iPhone/iPad „Siri“ bzw. „Diktierfunktion“ einschalten' : 'Mikrofonzugriff verweigert – bitte in den Browser-Einstellungen erlauben');
          } else if (ev.error !== 'no-speech' && ev.error !== 'aborted') {
            this.onError('Spracherkennung: ' + ev.error);
          }
        };
        rec.onend = finish;
        this._rec = rec;
        try { rec.start(); } catch (e) { finish(); }
      });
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
          silenceTimer = setTimeout(finish, this.silenceMs);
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
      if (this._rec) { try { this._rec.abort(); } catch (e) { /* egal */ } }
      if (this._nativeStop) this._nativeStop();
    }

    /** Schleife für Freihand-Modus bzw. Einzelaufnahme */
    async run(handsFree) {
      if (this.listening) { this.handsFree = false; this.stop(); return; }
      this.handsFree = handsFree;
      if (!(await this.ensurePermission())) return;
      this._stopRequested = false;
      this.listening = true;
      do {
        while (this.speaking) await sleep(120);
        if (this._stopRequested) break;
        this.onState('listening');
        const epoch = this._epoch;
        const alts = await this.listenOnce();
        if (alts && alts.length && !this._stopRequested && epoch === this._epoch) {
          this.onState('processing');
          await this.onResult(alts);
        }
        if (this.handsFree) await sleep(this.native ? 300 : 150);
      } while (this.handsFree && !this._stopRequested);
      this.listening = false;
      this.onState('idle');
    }

    /**
     * Spricht Text oder eine Liste von Teilen { text, rate, pitch, volume }.
     * Tempo/Tonhöhe pro Teil ergeben die Betonung (z. B. bei einer 180).
     */
    async say(input) {
      if (!this.ttsEnabled || !input) return;
      const parts = (Array.isArray(input) ? input : [{ text: String(input) }]).filter(p => p && p.text);
      if (!parts.length) return;
      const wasListening = this.listening;
      this.speaking = true;
      this._epoch = (this._epoch || 0) + 1;
      if (wasListening) { if (this._rec) try { this._rec.abort(); } catch (e) { /* egal */ } if (this._nativeStop) this._nativeStop(); }
      this.onState('speaking');
      try {
        if (!this.native && root.speechSynthesis) root.speechSynthesis.cancel();
        for (const p of parts) await this._speakPart(p);
      } catch (e) { /* Sprachausgabe optional */ }
      this.speaking = false;
      if (this.listening) this.onState('listening');
      else this.onState('idle');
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
        await this.TTS.speak(opts);
        return;
      }
      if (!root.speechSynthesis) return;
      await new Promise(res => {
        const u = new SpeechSynthesisUtterance(p.text);
        u.lang = lang; u.rate = prm.rate; u.pitch = prm.pitch; u.volume = prm.volume;
        const v = this._webVoice();
        if (v) { try { u.voice = v; u.lang = v.lang; } catch (e) { /* Stimme nicht setzbar */ } }
        let done = false;
        const fin = () => { if (!done) { done = true; res(); } };
        u.onend = u.onerror = fin;
        root.speechSynthesis.speak(u);
        setTimeout(fin, 2500 + p.text.length * 140);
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

  async function keepAwake(on) {
    try {
      if (isNative) {
        const KA = plugin('KeepAwake');
        if (KA) await (on ? KA.keepAwake() : KA.allowSleep());
      } else if (navigator.wakeLock) {
        if (on && !root._wakeLock) root._wakeLock = await navigator.wakeLock.request('screen');
        if (!on && root._wakeLock) { await root._wakeLock.release(); root._wakeLock = null; }
      }
    } catch (e) { /* optional */ }
  }

  root.DartVoice = { Voice, keepAwake, isNative };
})(window);
