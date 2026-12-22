/* 直接開啟某一頁（舊書籤、雙人遊戲邀請連結、QR code）時，改從外框 index.html 開，
   聲音才能跨頁不中斷。已經在外框裡、或本機 file:// 測試時不轉。要放在 <head> 最前面。 */
(function () {
  "use strict";
  if (window.parent !== window || location.protocol === "file:") return;
  const page = location.pathname.split("/").pop() || "home.html";
  location.replace("./#" + page + location.search);
})();
