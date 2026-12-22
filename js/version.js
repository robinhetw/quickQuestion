// 網站版本。每次發布前加一，並把所有頁面的 ?v= 改成相同數字（tests/version.test.js 會檢查）。
(function (root) {
  "use strict";
  const version = "4";
  root.QQ = root.QQ || {};
  root.QQ.version = version;
  if (typeof module !== "undefined" && module.exports) module.exports = version;
})(typeof window !== "undefined" ? window : globalThis);
