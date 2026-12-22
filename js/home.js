/* 首頁：個人遊戲的題目分類。不選也能直接開始，選過會記住。 */
(function () {
  "use strict";
  const QQ = window.QQ;
  const select = document.getElementById("category");
  select.value = QQ.store.getSettings().category;
  select.addEventListener("change", () => {
    const saved = QQ.store.saveSettings({ category: select.value });
    select.value = QQ.store.getSettings().category;
    if (!saved) QQ.ui.toast(QQ.i18n.t("set.saveFailed"), 5000);
  });
})();
