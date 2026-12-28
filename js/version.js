// 網站版本。每次發布前加一，並手動把所有正在使用的頁面（index、home、game、end、highscores、settings、duel、party 的 .html）裡的 ?v= 改成相同數字（沒有自動檢查）。
// sw.js 用 importScripts 讀這個數字，離線快取的名稱（qq-v版本）與預先下載的 ?v= 網址會跟著換，不用另外改；
// 但新增或刪除頁面、js、css、圖片、音效時，要同步修改 sw.js 裡的檔案清單。
(function (root) {
  "use strict";
  const version = "12";
  root.QQ = root.QQ || {};
  root.QQ.version = version;
  if (typeof module !== "undefined" && module.exports) module.exports = version;
})(typeof window !== "undefined" ? window : globalThis);
