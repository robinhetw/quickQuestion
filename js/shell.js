/* 外框（index.html）：頁面在 iframe 裡切換，聲音引擎（audio.js）留在外框，換頁不中斷。
   網址列用 # 記住目前頁面，重新整理或分享時回到同一頁，例如 index.html#duel.html?room=123456。 */
(function () {
  "use strict";
  // 只開放網站自己的頁面，# 後面不能被拿來載入別的網站
  const PAGES = /^(home|game|end|highscores|settings|duel|party)\.html(\?[^#]*)?$/;
  const HOME = "home.html";

  // 外框不該被放進另一個外框（例如頁面連回 index.html）：直接換成首頁
  if (window.parent !== window) {
    location.replace(HOME);
    return;
  }

  // 離線遊玩：只在外框註冊 service worker（sw.js）。需要 https（或本機 localhost），file:// 不行。
  const secure = location.protocol === "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  if ("serviceWorker" in navigator && secure) {
    window.addEventListener("load", () => {
      // updateViaCache：每次都向伺服器確認 sw.js 與 js/version.js 有沒有更新
      navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).catch(() => {});
    });
  }

  const frame = document.getElementById("app");
  window.QQShell = { sync };

  function route() {
    let want = "";
    try {
      want = decodeURIComponent(location.hash.slice(1));
    } catch (e) { /* 壞掉的 # 就回首頁 */ }
    return PAGES.test(want) ? want : HOME;
  }

  function current() {
    try {
      const inner = frame.contentWindow.location;
      return inner.pathname.split("/").pop() + inner.search;
    } catch (e) {
      return null;
    }
  }

  // iframe 裡換頁或改網址後：更新網址列、分頁標題與語言
  function sync() {
    const page = current();
    if (!page || !PAGES.test(page)) return;
    const url = location.pathname + location.search + (page === HOME ? "" : "#" + page);
    if (location.pathname + location.search + location.hash !== url) history.replaceState(null, "", url);
    try {
      const doc = frame.contentDocument;
      document.title = doc.title;
      document.documentElement.lang = doc.documentElement.lang;
    } catch (e) { /* 讀不到就維持原樣 */ }
  }

  frame.addEventListener("load", () => {
    sync();
    // 頁面自己改網址（例如雙人遊戲拿掉 ?room=）時也要同步
    try {
      const inner = frame.contentWindow.history;
      ["pushState", "replaceState"].forEach((method) => {
        const original = inner[method];
        inner[method] = function (...args) {
          const result = original.apply(this, args);
          sync();
          return result;
        };
      });
    } catch (e) { /* 不同來源就算了 */ }
  });

  // 使用者手動改 # 時跟著換頁
  window.addEventListener("hashchange", () => {
    const want = route();
    if (current() !== want) frame.contentWindow.location.replace(want);
  });

  frame.src = route();
})();
