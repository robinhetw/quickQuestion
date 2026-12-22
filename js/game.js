/* 個人遊戲：把 engine 的狀態畫到畫面上。 */
(function () {
  "use strict";
  const QQ = window.QQ;
  const { el, icon } = QQ.ui;
  const { t, pick } = QQ.i18n;
  const $ = (id) => document.getElementById(id);

  // 畫面剛換時忽略極短時間內的第二下，避免連點誤答或跳題。
  const TAP_GUARD_MS = 300;
  const OPTION_GAP = 16; // 與 .dock 上緣的漸層同高

  const settings = QQ.store.getSettings();
  const seenIds = QQ.store.getSeen();
  let category = settings.category;
  const resumed = resume();
  const game =
    resumed || QQ.engine.createSolo({ bank: bankFor(category), seenIds, cardsEnabled: settings.cards });

  function bankFor(name) {
    return QQ.engine.bankFor(QQ.questions || [], name);
  }

  // 重新整理或分頁被手機回收後，接續同一局。設定改了也不影響進行中的一局。
  function resume() {
    const saved = QQ.store.getGame();
    if (!saved || saved.version !== QQ.version) return null;
    const restored = QQ.engine.restoreSolo({ snapshot: saved.snapshot, bank: bankFor(saved.category), seenIds });
    if (restored) category = saved.category;
    return restored;
  }

  function saveProgress() {
    QQ.store.setGame({ version: QQ.version, category, snapshot: game.snapshot() });
  }

  const clearProgress = () => QQ.store.setGame(null);

  if (!game.current()) {
    $("noBank").hidden = false;
    return;
  }
  $("play").hidden = false;

  let answered = lastAnswer(); // { optionIndex, correct, correctIndex, points }
  let armedCard = null; // 已點第一下的救援卡
  let swapUnavailable = false;
  let announce = null; // 回傳播報文字的函式，換語言時可以重新產生
  let guardUntil = 0;

  // 接續時如果已經作答、還沒按下一題，要回到公布答案的畫面
  function lastAnswer() {
    if (game.state().phase !== "revealed") return null;
    const { chosenAnswerIndex, correct } = game.result().history.at(-1);
    const position = (answerIndex) => game.current().options.findIndex((option) => option.answerIndex === answerIndex);
    return {
      optionIndex: position(chosenAnswerIndex),
      correct,
      correctIndex: position(0),
      points: correct ? QQ.engine.POINTS : 0
    };
  }

  const guard = () => (guardUntil = performance.now() + TAP_GUARD_MS);
  const guarded = () => performance.now() < guardUntil;

  // 固定的四個選項按鈕，只更新內容，換語言時焦點不會跑掉
  const optionButtons = [0, 1, 2, 3].map((index) => {
    const button = el("button", "option");
    button.type = "button";
    button.setAttribute("aria-keyshortcuts", String(index + 1));
    const badge = el("span", "option-badge");
    badge.setAttribute("aria-hidden", "true");
    const text = el("span", "option-text");
    const status = el("span", "option-status");
    button.append(badge, text, status);
    button.addEventListener("click", () => answer(index));
    $("options").append(button);
    return { button, badge, text, status };
  });

  const cards = {
    remove: { button: $("cardRemove"), hint: $("cardRemoveHint") },
    swap: { button: $("cardSwap"), hint: $("cardSwapHint") }
  };

  function renderOption(view, option, index) {
    let state = "";
    if (option.removed) state = "removed";
    else if (answered && index === answered.correctIndex) state = "correct";
    else if (answered && index === answered.optionIndex) state = "wrong";
    else if (answered) state = "rest";

    // 剛被刪去卡刪掉的選項播一次動畫；第一次畫（例如接續上一局）不播
    const before = view.button.dataset.state;
    if (state === "removed" && before !== undefined && before !== "removed") QQ.fx.replay(view.button, "fx-vanish");
    view.button.dataset.state = state;
    view.button.disabled = option.removed;
    view.button.setAttribute("aria-disabled", String(option.removed || !!answered));
    view.text.textContent = pick(option.text);
    view.badge.replaceChildren(
      state === "correct" ? icon("check") : state === "wrong" ? icon("cross") : String(index + 1)
    );
    view.status.textContent =
      { removed: t("game.removed"), correct: t("game.correct"), wrong: t("game.yours") }[state] || "";
  }

  function cardHint(kind, used) {
    if (used) return t("game.used");
    if (kind === "swap" && swapUnavailable) return t("game.swapNone");
    return t(armedCard === kind ? "game.armed" : "game." + kind + "Hint");
  }

  function renderCards(state) {
    $("cards").hidden = !state.cardsEnabled || !!answered;
    $("cardNote").hidden = state.cardsUsed.remove && state.cardsUsed.swap;
    Object.entries(cards).forEach(([kind, { button, hint }]) => {
      const used = state.cardsUsed[kind];
      button.disabled = used || (kind === "swap" && swapUnavailable);
      button.setAttribute("aria-pressed", String(armedCard === kind));
      hint.textContent = cardHint(kind, used);
    });
  }

  function renderResult(current, state) {
    $("result").hidden = !answered;
    if (!answered) return;
    $("result").dataset.correct = String(answered.correct);
    $("resultIcon").replaceChildren(icon(answered.correct ? "check" : "cross"));
    if (answered.correct) {
      $("resultTitle").textContent = t("game.right", { n: answered.points });
      $("resultDetail").textContent = state.streak >= 2 ? t("game.streak", { n: state.streak }) : "";
    } else {
      $("resultTitle").textContent = t("game.wrong");
      $("resultDetail").textContent = t("game.answerIs", {
        answer: pick(current.options[answered.correctIndex].text)
      });
    }
    $("next").textContent = t(current.number === current.total ? "game.finish" : "game.next");
  }

  function render() {
    const current = game.current();
    const state = game.state();
    const done = current.number - (answered ? 0 : 1);

    $("number").textContent = t("game.number", { n: current.number, total: current.total });
    $("score").textContent = t("game.score", { n: state.score });

    const progress = $("progress");
    progress.setAttribute("aria-valuemax", current.total);
    progress.setAttribute("aria-valuenow", done);
    progress.setAttribute("aria-label", t("game.progress", { n: done, total: current.total }));
    progress.style.setProperty("--done", done / current.total);

    $("category").textContent = t("cat." + current.question.category);
    $("question").textContent = pick(current.question.question);
    current.options.forEach((option, index) => renderOption(optionButtons[index], option, index));
    renderCards(state);
    renderResult(current, state);
    $("live").textContent = announce ? announce() : "";
  }

  // effect：一般換題用 "enter"，換題卡用 "fx-flip"（翻牌）
  function showNewQuestion(effect = "enter") {
    const bubble = $("bubble");
    bubble.classList.remove("enter", "fx-flip");
    void bubble.offsetWidth; // 重新觸發進場動畫
    bubble.classList.add(effect);
    window.scrollTo(0, 0);
    $("question").focus({ preventScroll: true });
  }

  // 結果列可能蓋住下方選項：捲到正解和玩家選的都看得到，但不把上面那個捲出畫面
  function showOutcome() {
    const rects = [answered.correctIndex, answered.optionIndex].map((index) =>
      optionButtons[index].button.getBoundingClientRect()
    );
    const top = Math.min(...rects.map((rect) => rect.top)) - OPTION_GAP;
    const bottom = Math.max(...rects.map((rect) => rect.bottom)) + OPTION_GAP;
    const limit = Math.min(document.querySelector(".dock").getBoundingClientRect().top, window.innerHeight);
    const distance = bottom > limit ? Math.min(bottom - limit, top) : Math.min(top, 0);
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollBy({ top: distance, behavior: reduced ? "auto" : "smooth" });
  }

  function answer(optionIndex) {
    if (guarded()) return;
    const outcome = game.answer(optionIndex);
    if (!outcome) return;
    saveProgress();
    answered = { optionIndex, ...outcome };
    armedCard = null;
    announce = () => $("resultTitle").textContent + " " + $("resultDetail").textContent;
    guard();
    render();
    QQ.ui.play(outcome.correct ? "correct" : "wrong");
    $("next").focus({ preventScroll: true });
    showOutcome();
  }

  function finish() {
    const result = { ...game.result(), category };
    QQ.store.addSeen(result.usedQuestionIds);
    const saved = QQ.store.setLastResult(result);
    clearProgress();
    // 存不進去時，至少把分數帶到結算頁
    location.replace(saved ? "end.html" : "end.html?score=" + result.score);
  }

  function next() {
    if (!answered || guarded()) return;
    if (!game.next()) {
      if (game.state().phase === "finished") finish();
      return;
    }
    saveProgress();
    answered = null;
    announce = null;
    guard();
    render();
    showNewQuestion();
  }

  function pressCard(kind) {
    if (guarded()) return;
    if (armedCard !== kind) {
      armedCard = kind;
      guard(); // 連點兩下不算確認
      announce = () => t("game.liveArmed", { card: t("game." + kind) });
      render();
      return;
    }
    armedCard = null;
    const applied = game.useCard(kind);
    if (applied) {
      QQ.ui.play("card");
      saveProgress();
      announce = () => t(kind === "remove" ? "game.liveRemove" : "game.liveSwap");
    } else {
      swapUnavailable = true;
      announce = () => t("game.liveSwapNone");
    }
    guard();
    render();
    if (applied) QQ.fx.replay(cards[kind].button, "fx-used");
    if (applied && kind === "swap") showNewQuestion("fx-flip");
    else $("question").focus({ preventScroll: true });
  }

  function disarm() {
    if (!armedCard) return;
    armedCard = null;
    announce = null;
    render();
  }

  cards.remove.button.addEventListener("click", () => pressCard("remove"));
  cards.swap.button.addEventListener("click", () => pressCard("swap"));
  $("next").addEventListener("click", next);

  /* 離開確認；第一題還沒作答就直接離開 */
  const leaveDialog = $("leaveDialog");
  $("leave").addEventListener("click", (event) => {
    if (game.current().number === 1 && !answered) {
      clearProgress();
      return;
    }
    event.preventDefault();
    leaveDialog.showModal();
  });
  $("leaveNo").addEventListener("click", () => leaveDialog.close());
  $("leaveYes").addEventListener("click", clearProgress);

  document.addEventListener("keydown", (event) => {
    if (leaveDialog.open || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.repeat) {
      if (event.key === "Enter") event.preventDefault(); // 按住 Enter 不會一路跳題
    } else if (event.key === "Escape") {
      disarm();
    } else if (/^[1-4]$/.test(event.key)) {
      answer(Number(event.key) - 1);
    } else if (event.key === "Enter" && answered && !event.target.closest("button:not(.option), a")) {
      event.preventDefault();
      next();
    }
  });

  QQ.i18n.onChange(() => {
    render();
    if (answered) showOutcome();
  });
  QQ.ui.loadSounds();
  render();
  if (resumed) {
    QQ.ui.toast(t("game.resumed"));
    if (answered) {
      $("next").focus({ preventScroll: true });
      showOutcome();
    }
  }
})();
