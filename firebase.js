// 🔹 Firebase core
// import { initializeApp } from "firebase/app";
// import { getAnalytics } from "firebase/analytics";

// 🔹 Firestore imports (THIS WAS MISSING)
// import {
//   getFirestore,
//   collection,
//   addDoc,
//   serverTimestamp
// } from "firebase/firestore";

// 🔹 Your Firebase config (UNCHANGED)
const firebaseConfig = {
  apiKey: "AIzaSyDoafV3a-W-V-RdBW6_Ftu3l4qIs218mMc",
  authDomain: "smart-21b75.firebaseapp.com",
  projectId: "smart-21b75",
  storageBucket: "smart-21b75.firebasestorage.app",
  messagingSenderId: "611143015994",
  appId: "1:611143015994:web:4bda58b0ad1ddcc56f1f03",
  measurementId: "G-VML921F2LD"
};

// 🔹 Initialize Firebase with error handling
let app, analytics, db;
try {
  app = firebase.initializeApp(firebaseConfig);
  analytics = firebase.analytics(app);
  db = firebase.firestore(app);
  console.log("Firebase initialized successfully!");
} catch (error) {
  console.error("Firebase initialization failed:", error);
}

// Attach to window for non-module scripts
window.db = db;