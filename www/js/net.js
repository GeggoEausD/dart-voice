/*
 * Netzwerk-Schicht für Online-Turniere (Firebase Realtime Database + anonyme Anmeldung).
 * Die Firebase-Bibliotheken liegen in vendor/firebase und werden erst beim ersten Online-Zugriff geladen.
 * Tests können window.DartNetBackendOverride setzen (gleiche Schnittstelle).
 */
(function (root) {
  'use strict';
  let backend = null;
  let starting = null;

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src; s.async = false;
      s.onload = resolve;
      s.onerror = () => reject(new Error('Konnte ' + src + ' nicht laden'));
      document.head.appendChild(s);
    });
  }

  function configured() {
    return !!(root.DartNetBackendOverride || (root.DART_FIREBASE && root.DART_FIREBASE.apiKey && root.DART_FIREBASE.databaseURL));
  }

  async function firebaseBackend(cfg) {
    if (!root.firebase) {
      await loadScript('vendor/firebase/firebase-app-compat.js');
      await loadScript('vendor/firebase/firebase-auth-compat.js');
      await loadScript('vendor/firebase/firebase-database-compat.js');
    }
    const fb = root.firebase;
    const app = fb.apps.length ? fb.app() : fb.initializeApp(cfg);
    const auth = app.auth();
    const user = auth.currentUser || await new Promise((resolve, reject) => {
      const off = auth.onAuthStateChanged(u => {
        if (u) { off(); resolve(u); }
        else auth.signInAnonymously().catch(e => { off(); reject(e); });
      });
    });
    const db = app.database();
    const ref = p => db.ref(p);
    return {
      uid: user.uid,
      async get(p) { return (await ref(p).get()).val(); },
      set(p, v) { return ref(p).set(v); },
      update(p, o) { return ref(p).update(o); },
      remove(p) { return ref(p).remove(); },
      on(p, cb) {
        const r = ref(p), h = s => cb(s.val());
        r.on('value', h, e => console.warn('Lesefehler', p, e && e.message));
        return () => r.off('value', h);
      },
      async transaction(p, fn) {
        const res = await ref(p).transaction(fn);
        return { committed: res.committed, value: res.snapshot.val() };
      },
      presence(p) {
        const r = ref(p);
        r.onDisconnect().remove();
        r.set(true);
        return () => { r.onDisconnect().cancel(); r.remove(); };
      },
      onConnected(cb) {
        const r = ref('.info/connected'), h = s => cb(!!s.val());
        r.on('value', h);
        return () => r.off('value', h);
      },
      now() { return fb.database.ServerValue.TIMESTAMP; },
    };
  }

  function start() {
    if (backend) return Promise.resolve(backend);
    if (!starting) {
      starting = (async () => {
        if (root.DartNetBackendOverride) backend = await root.DartNetBackendOverride();
        else if (configured()) backend = await firebaseBackend(root.DART_FIREBASE);
        else throw new Error('Online-Server ist noch nicht eingerichtet');
        return backend;
      })().catch(e => { starting = null; throw e; });
    }
    return starting;
  }

  function errorText(e) {
    const m = String((e && (e.code || e.message)) || e);
    if (/permission[_ -]denied/i.test(m)) return 'Keine Berechtigung (Datenbank-Regeln prüfen)';
    if (/operation-not-allowed|admin-restricted/i.test(m)) return 'Anonyme Anmeldung ist in Firebase nicht aktiviert';
    if (/network|offline|failed to fetch/i.test(m)) return 'Keine Internetverbindung';
    return m.replace(/^Error:\s*/, '');
  }

  root.DartNet = { start, configured, errorText, get backend() { return backend; } };
})(window);
