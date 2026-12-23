/* 首頁：題目分類（個人與雙人共用）與紀錄摘要。分類不選也能直接開始，選過會記住。 */
(function () {
  "use strict";
  const QQ = window.QQ;
  const { t } = QQ.i18n;
  const select = document.getElementById("category");
  select.value = QQ.store.getSettings().category;
  select.addEventListener("change", () => {
    const saved = QQ.store.saveSettings({ category: select.value });
    select.value = QQ.store.getSettings().category;
    if (!saved) QQ.ui.toast(t("set.saveFailed"), 5000);
  });

  /* 紀錄摘要：完成第一局之前不顯示；沒玩過的部分（例如雙人）省略 */
  const summary = document.getElementById("summary");
  const stats = QQ.store.getStats();
  const total = QQ.store.totalGames(stats);

  function renderSummary() {
    const { solo, duel } = stats;
    const parts = [t("home.sum.games", { n: total })];
    if (solo.answered > 0) parts.push(t("home.sum.accuracy", { n: Math.round((solo.correct / solo.answered) * 100) }));
    if (solo.timedBest > 0) parts.push(t("home.sum.timedBest", { n: solo.timedBest }));
    if (duel.wins + duel.losses + duel.draws > 0) {
      parts.push(t(duel.draws ? "home.sum.duelDraw" : "home.sum.duel", { w: duel.wins, l: duel.losses, d: duel.draws }));
    }
    const streak = QQ.store.currentStreak(stats);
    if (streak > 0) parts.push(t("home.sum.streak", { n: streak }));
    summary.replaceChildren(QQ.ui.el("span", "sr-only", t("home.sum.label")), parts.join(t("home.sum.sep")));
  }

  if (total > 0) {
    summary.hidden = false;
    QQ.i18n.onChange(renderSummary);
    renderSummary();
  }
})();
