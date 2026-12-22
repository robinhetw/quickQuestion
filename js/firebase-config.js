// Firebase 網頁設定。這些值本來就會公開給每個訪客，不是密碼；
// 真正的保護是 database.rules.json（安全規則）。設定步驟見 docs/FIREBASE.md。
// apiKey 或 databaseURL 留空時，雙人連線會回報「尚未設定」，個人遊戲不受影響。
(function (root) {
  "use strict";

  const firebaseConfig = {
    apiKey: "AIzaSyD4hLilCzq4s_GpklPVf1MmaYuxM6FyOIo",
    authDomain: "quick-question-956e6.firebaseapp.com",
    databaseURL: "https://quick-question-956e6-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "quick-question-956e6",
    storageBucket: "quick-question-956e6.firebasestorage.app",
    messagingSenderId: "621025086330",
    appId: "1:621025086330:web:ecba1688f68d7cdf2b64c3",
  };

  root.QQ = root.QQ || {};
  root.QQ.firebaseConfig = firebaseConfig;
  if (typeof module !== "undefined" && module.exports) module.exports = firebaseConfig;
})(typeof window !== "undefined" ? window : globalThis);
