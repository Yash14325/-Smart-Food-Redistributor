(function initFirebase() {
  const firebaseConfig = {
    apiKey: "AIzaSyCpY8z_TGXYR1ST674p-5XoBdJWHVBg674",
    authDomain: "surplusserve-5016e.firebaseapp.com",
    projectId: "surplusserve-5016e",
    storageBucket: "surplusserve-5016e.firebasestorage.app",
    messagingSenderId: "168568660882",
    appId: "1:168568660882:web:7b104f3b927fc44ca3d74b",
    measurementId: "G-S65BD2Q6MN"
  };

  window.surplusServeFirebase = {
    app: null,
    db: null,
    ready: false,
    error: null
  };

  if (!window.firebase) {
    window.surplusServeFirebase.error = "Firebase SDK did not load.";
    return;
  }

  try {
    const existingApp = firebase.apps && firebase.apps.length ? firebase.apps[0] : null;
    const app = existingApp || firebase.initializeApp(firebaseConfig);
    const db = firebase.firestore(app);
    db.settings({
      experimentalForceLongPolling: true,
      merge: true
    });
    const auth = firebase.auth ? firebase.auth(app) : null;

    window.surplusServeFirebase = {
      app,
      db,
      auth,
      ready: true,
      error: null
    };

    if (firebase.analytics && firebaseConfig.measurementId) {
      try {
        firebase.analytics(app);
      } catch (analyticsError) {
        console.warn("Firebase analytics was skipped:", analyticsError);
      }
    }
  } catch (error) {
    console.error("Firebase initialization failed:", error);
    window.surplusServeFirebase.error = error.message || "Firebase initialization failed.";
  }
}());
