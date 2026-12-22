/* 結算：成績、存排行榜、答錯回顧。 */
(function () {
  "use strict";
  const QQ = window.QQ;
  const { el, icon } = QQ.ui;
  const { t, pick } = QQ.i18n;
  const $ = (id) => document.getElementById(id);

  const BOARD_SIZE = 10;
  // 成績存不進去時，game.js 只能用網址帶分數過來；這時儲存空間裡的是更早的舊成績
  const unsavedScore = (/^(0|[1-9]0|100)$/.exec(new URLSearchParams(location.search).get("score")) || [null])[0];
  const result = unsavedScore === null ? QQ.store.getLastResult() : null;
  const bank = new Map((QQ.questions || []).map((question) => [question.id, question]));
  let errorKey = "";

  function renderEmpty() {
    const blocked = unsavedScore !== null;
    $("emptyTitle").textContent = blocked ? t("end.blockedTitle", { n: unsavedScore }) : t("end.emptyTitle");
    $("emptyBody").textContent = t(blocked ? "end.blockedBody" : "end.emptyBody");
    $("emptyStart").textContent = t(blocked ? "end.again" : "end.start");
  }

  function verdictKey() {
    const ratio = result.correctCount / result.total;
    if (ratio === 1) return "end.verdict4";
    if (ratio >= 0.7) return "end.verdict3";
    if (ratio >= 0.4) return "end.verdict2";
    return "end.verdict1";
  }

  function answerRow(right, text) {
    const row = el("p", "review-answer " + (right ? "right" : "wrong"));
    row.append(
      icon(right ? "check" : "cross"),
      el("span", "review-label", t(right ? "end.rightAnswer" : "end.yourAnswer")),
      el("span", "review-text", text)
    );
    return row;
  }

  function renderDone() {
    $("score").textContent = result.score;
    $("verdict").textContent = t(verdictKey());
    $("correct").textContent = t("end.correctValue", { n: result.correctCount, total: result.total });
    $("streak").textContent = t("end.streakValue", { n: result.bestStreak });
    $("noCard").hidden = result.cardUsed;

    $("marks").replaceChildren(
      ...result.history.map((entry, index) => {
        const mark = el("li", entry.correct ? "right" : "wrong");
        mark.append(
          icon(entry.correct ? "check" : "cross"),
          el("span", "sr-only", t(entry.correct ? "end.markRight" : "end.markWrong", { n: index + 1 }))
        );
        return mark;
      })
    );

    $("saveForm").hidden = !!result.saved;
    $("savedNote").hidden = !result.saved;
    showError(errorKey);

    // 題庫更新後，舊成績裡的題目可能已經不存在
    const missed = result.history.filter((entry) => !entry.correct && bank.has(entry.questionId));
    $("review").hidden = missed.length === 0;
    $("reviewList").replaceChildren(
      ...missed.map((entry) => {
        const { question, answers } = bank.get(entry.questionId);
        const item = el("li", "review-item");
        item.append(
          el("p", "review-question", pick(question)),
          answerRow(false, pick(answers[entry.chosenAnswerIndex])),
          answerRow(true, pick(answers[0]))
        );
        return item;
      })
    );
  }

  function showError(key) {
    errorKey = key;
    $("saveError").hidden = !key;
    $("saveError").textContent = key ? t(key) : "";
    $("name").setAttribute("aria-invalid", String(key === "end.nameEmpty"));
  }

  // addHighScore 的 rank 為 null 可能是沒進榜，也可能是寫入失敗
  function missedBoard() {
    const scores = QQ.store.getHighScores();
    return scores.length >= BOARD_SIZE && scores[scores.length - 1].score >= result.score;
  }

  function isThisGame(other) {
    const content = (value) => JSON.stringify({ ...value, saved: undefined });
    return other !== null && content(other) === content(result);
  }

  function save(event) {
    event.preventDefault();
    // 別的分頁可能已經存過這一局，或又玩了新的一局
    const stored = QQ.store.getLastResult();
    const current = isThisGame(stored);
    if (current && stored.saved) {
      result.saved = true;
      renderDone();
      $("savedNote").querySelector("a").focus();
      return;
    }
    const name = QQ.store.cleanName($("name").value);
    if (!name) {
      showError("end.nameEmpty");
      $("name").focus();
      return;
    }
    const { id, rank } = QQ.store.addHighScore({ name, score: result.score, noCard: !result.cardUsed, category: result.category });
    if (rank === null && !missedBoard()) {
      showError("end.saveFailed");
      return;
    }
    result.saved = true;
    if (current) QQ.store.setLastResult(result);
    if (!QQ.store.getSettings().name) QQ.store.saveSettings({ name });
    location.assign("highscores.html?" + (rank ? "new=" + encodeURIComponent(id) : "missed=1"));
  }

  if (!result) {
    $("empty").hidden = false;
    QQ.i18n.onChange(renderEmpty);
    renderEmpty();
    return;
  }
  $("done").hidden = false;
  $("name").value = QQ.store.getSettings().name;
  $("name").addEventListener("input", () => showError(""));
  $("saveForm").addEventListener("submit", save);
  QQ.i18n.onChange(renderDone);
  renderDone();
  QQ.fx.countUp($("score"), result.score);
  cheerRecord();

  // 分數超過這台裝置排行榜的最高分就拍手。每一局只拍一次，重新整理不會再響。
  function cheerRecord() {
    if (result.saved || result.score === 0) return;
    const best = QQ.store.getHighScores().reduce((top, entry) => Math.max(top, entry.score), 0);
    if (result.score <= best) return;
    const key = "qq.cheered";
    const id = JSON.stringify(result.history) + result.score;
    try {
      if (sessionStorage.getItem(key) === id) return;
      sessionStorage.setItem(key, id);
    } catch (e) { /* 記不住就照樣拍手 */ }
    QQ.ui.playStinger("win");
    QQ.fx.confetti();
    const badge = el("p", "record-badge");
    badge.dataset.i18n = "end.record";
    badge.textContent = t("end.record");
    document.querySelector(".summary-score").after(badge);
  }
})();
