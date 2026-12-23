/* 個人遊戲：把 engine 的狀態畫到畫面上。game.html?mode=timed 是計時挑戰，其餘（含舊連結）是練習。 */
(function () {
  "use strict";
  const QQ = window.QQ;
  const { el, icon } = QQ.ui;
  const { t, pick } = QQ.i18n;
  const $ = (id) => document.getElementById(id);

  // 畫面剛換時忽略極短時間內的第二下，避免連點誤答或跳題。
  const TAP_GUARD_MS = 300;
  const OPTION_GAP = 16; // 與 .dock 上緣的漸層同高
  const AUTO_NEXT_MS = 3000; // 自動下一題的倒數，與 css 的 .auto-track 動畫同長
  const WARN_MS = 5000; // 計時挑戰剩 5 秒：計時條變色、每秒滴答、螢幕閱讀器播報一次
  const { TIME_LIMIT_MS } = QQ.engine;

  const settings = QQ.store.getSettings();
  const seenIds = QQ.store.getSeen();
  const mode = new URLSearchParams(location.search).get("mode") === "timed" ? "timed" : "practice";
  const timed = mode === "timed";
  let category = settings.category;
  const resumed = resume();
  const game =
    resumed ||
    QQ.engine.createSolo({ bank: bankFor(category), seenIds, cardsEnabled: settings.cards, mode, now: Date.now() });

  function bankFor(name) {
    return QQ.engine.bankFor(QQ.questions || [], name);
  }

  // 重新整理或分頁被手機回收後，接續同一局。設定改了也不影響進行中的一局。
  // 只接續同一種模式；舊版存的沒有 mode，算練習。計時挑戰的截止時間照舊，離開期間時間照走。
  function resume() {
    const saved = QQ.store.getGame(mode);
    if (!saved || saved.version !== QQ.version || (saved.mode || "practice") !== mode) return null;
    const restored = QQ.engine.restoreSolo({ snapshot: saved.snapshot, bank: bankFor(saved.category), seenIds, now: Date.now() });
    if (!restored || (restored.state().mode === "timed") !== timed) return null;
    category = saved.category;
    return restored;
  }

  function saveProgress() {
    QQ.store.setGame({ version: QQ.version, category, mode, snapshot: game.snapshot() }, mode);
  }

  const clearProgress = () => QQ.store.setGame(null, mode);

  // 題庫沒載入，或選的分類還沒有題目（例如新加的分類）
  if (!game.current()) {
    if ((QQ.questions || []).length > 0) {
      $("noBankTitle").dataset.i18n = "game.noCatTitle";
      $("noBankBody").dataset.i18n = "game.noCatBody";
      QQ.i18n.apply();
    }
    $("noBank").hidden = false;
    return;
  }
  $("play").hidden = false;
  // 計時挑戰一開局就存：第 1 題重新整理也接續同一個截止時間，不能靠重新整理重抽題目、重拿 15 秒
  if (!resumed && timed) saveProgress();

  let answered = lastAnswer(); // { optionIndex, correct, correctIndex, points }；計時挑戰另有 timedOut、multiplier、ms
  let armedCard = null; // 已點第一下的救援卡
  let swapUnavailable = false;
  let announce = null; // 回傳播報文字的函式，換語言時可以重新產生
  let guardUntil = 0;

  // 接續時如果已經作答、還沒按下一題，要回到公布答案的畫面。時間到的 optionIndex 是 -1（沒有選）。
  function lastAnswer() {
    const state = game.state();
    if (state.phase !== "revealed") return null;
    const entry = game.result().history.at(-1);
    const position = (answerIndex) => game.current().options.findIndex((option) => option.answerIndex === answerIndex);
    const answer = {
      optionIndex: entry.chosenAnswerIndex === null ? -1 : position(entry.chosenAnswerIndex),
      correct: entry.correct,
      correctIndex: position(0),
      points: timed ? entry.points : entry.correct ? QQ.engine.POINTS : 0
    };
    if (timed) {
      answer.timedOut = entry.timedOut;
      answer.ms = entry.ms;
      answer.multiplier = entry.correct ? QQ.engine.streakMultiplier(state.streak, entry.cards.length > 0) : 1;
    }
    return answer;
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
      $("resultTitle").textContent = !timed
        ? t("game.right", { n: answered.points })
        : answered.multiplier > 1
          ? t("game.rightBonus", { n: answered.points, m: answered.multiplier })
          : t("game.rightTimed", { n: answered.points });
      $("resultDetail").textContent = state.streak >= 2 ? t("game.streak", { n: state.streak }) : "";
    } else {
      $("resultTitle").textContent = t(answered.timedOut ? "game.timeUp" : "game.wrong");
      $("resultDetail").textContent = t("game.answerIs", {
        answer: pick(current.options[answered.correctIndex].text)
      });
    }
    $("next").textContent = t(current.number === current.total ? "game.finish" : "game.next");
    renderAuto();
  }

  /* 自動下一題：公布答案後倒數 3 秒。按「下一題」或 Enter 立刻走。
     滑鼠停在結果列、用鍵盤把焦點移進結果列、離開確認框開著、或分頁被切走時暫停。
     開著自動時不把焦點移到「下一題」（否則一定會暫停），結果與倒數改由 #live 播報。 */
  const auto = { active: false, running: false, remaining: 0, startedAt: 0, timeout: 0, ticker: 0 };
  const pauses = new Set(); // "hover"、"focus"、"dialog"、"hidden"

  const autoLeft = () => (auto.running ? auto.remaining - (performance.now() - auto.startedAt) : auto.remaining);

  function renderAuto() {
    if (!auto.active) return;
    const current = game.current();
    const n = Math.max(1, Math.ceil(autoLeft() / 1000));
    $("autoText").textContent = pauses.size
      ? t("game.autoPaused")
      : t(current.number === current.total ? "game.autoFinish" : "game.autoNext", { n });
  }

  function stopAuto() {
    clearTimeout(auto.timeout);
    clearInterval(auto.ticker);
    auto.active = auto.running = false;
    $("auto").hidden = true;
    $("autoTrack").classList.remove("run");
  }

  // 依暫停原因停下或接著倒數；暫停前已經跑掉的時間不會重算
  function updateAuto() {
    if (!auto.active) return;
    const paused = pauses.size > 0;
    if (paused && auto.running) {
      clearTimeout(auto.timeout);
      auto.remaining = autoLeft();
      auto.running = false;
    } else if (!paused && !auto.running) {
      auto.startedAt = performance.now();
      auto.running = true;
      auto.timeout = setTimeout(() => {
        stopAuto();
        next();
      }, Math.max(0, auto.remaining));
    }
    $("auto").classList.toggle("paused", paused);
    renderAuto();
  }

  function keyboardFocusInResult() {
    const focused = document.activeElement;
    return Boolean(focused && $("result").contains(focused) && focused.matches(":focus-visible"));
  }

  function startAuto() {
    stopAuto();
    if (!settings.autoNext || !answered) return;
    auto.active = true;
    auto.remaining = AUTO_NEXT_MS;
    pauses.delete("hover"); // 結果列剛出現，滑鼠移動時才算停在上面
    if (keyboardFocusInResult()) pauses.add("focus");
    else pauses.delete("focus");
    $("auto").hidden = false;
    const track = $("autoTrack");
    void track.offsetWidth; // 重新開始進度條動畫
    track.classList.add("run");
    auto.ticker = setInterval(renderAuto, 200);
    updateAuto();
  }

  function pause(reason, on) {
    if (on) pauses.add(reason);
    else pauses.delete(reason);
    updateAuto();
  }

  /* 計時挑戰的倒數：截止時間存在 engine（Date.now 毫秒），切走分頁或重新整理都照樣走，不暫停。
     計時條每 100ms 更新（減少動態時隱藏，只留秒數）。螢幕閱讀器只在剩 5 秒時播報一次，不每秒唸。 */
  const clock = { timeout: 0, ticker: 0, warned: false, lastSecond: null };

  function clockLeft() {
    if (answered) return answered.timedOut ? 0 : TIME_LIMIT_MS - (answered.ms || 0);
    return game.remaining(Date.now()) ?? TIME_LIMIT_MS;
  }

  function renderClock() {
    if (!timed) return;
    const left = clockLeft();
    const seconds = Math.ceil(left / 1000);
    const low = !answered && left <= WARN_MS;
    $("clock").dataset.low = String(low);
    $("clockText").textContent = t("game.clock", { n: seconds });
    $("clockBar").style.setProperty("--left", left / TIME_LIMIT_MS);
    if (low && seconds !== clock.lastSecond && seconds > 0) QQ.ui.tick();
    clock.lastSecond = low ? seconds : null;
    if (low && !clock.warned) {
      clock.warned = true;
      $("clockLive").textContent = t("game.clockWarn", { n: Math.ceil(WARN_MS / 1000) });
    }
  }

  function stopClock() {
    clearTimeout(clock.timeout);
    clearInterval(clock.ticker);
  }

  // 每一題開始（或接續）時呼叫；已經過了截止時間就直接算時間到
  function startClock() {
    stopClock();
    if (!timed || answered) return;
    clock.warned = false;
    clock.lastSecond = null;
    $("clockLive").textContent = "";
    const check = () => {
      const left = game.remaining(Date.now());
      if (left === null) return;
      if (left > 0) {
        clock.timeout = setTimeout(check, left);
        return;
      }
      timeUp();
    };
    clock.ticker = setInterval(renderClock, 100);
    renderClock();
    check();
  }

  function timeUp() {
    const outcome = game.timeout(Date.now());
    if (!outcome) return;
    stopClock();
    reveal(-1, outcome);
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
    renderClock();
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
    const rects = [answered.correctIndex, answered.optionIndex].filter((index) => index >= 0).map((index) =>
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
    const outcome = game.answer(optionIndex, Date.now());
    if (!outcome) return;
    stopClock();
    reveal(outcome.timedOut ? -1 : optionIndex, outcome); // 截止後才按到的算時間到
  }

  function reveal(optionIndex, outcome) {
    saveProgress();
    answered = { optionIndex, ...outcome };
    armedCard = null;
    announce = null;
    guard();
    render();
    QQ.ui.play(outcome.correct ? "correct" : "wrong");
    showAnswered();
    announceResult();
  }

  // 倒數開始（或判斷為暫停）之後才產生播報，才知道實際狀態；只播一次，不每秒更新
  function announceResult() {
    announce = resultAnnouncement;
    $("live").textContent = announce();
  }

  // 換語言時也會重新產生，秒數用剩下的時間
  function resultAnnouncement() {
    const parts = [$("resultTitle").textContent, $("resultDetail").textContent];
    if (auto.active && pauses.size) parts.push(t("game.liveAutoPaused"));
    else if (auto.active) parts.push(t("game.liveAuto", { n: Math.max(1, Math.ceil(autoLeft() / 1000)) }));
    return parts.filter(Boolean).join(" ");
  }

  // 公布答案後：手動模式把焦點交給「下一題」，自動模式開始倒數
  function showAnswered() {
    if (settings.autoNext) startAuto();
    else $("next").focus({ preventScroll: true });
    showOutcome();
  }

  // 記到紀錄頁的統計。finish 每局只會跑一次，結算頁重新整理不會再記；key 再擋一次重複。
  function recordStats(result) {
    const byId = new Map((QQ.questions || []).map((question) => [question.id, question]));
    QQ.store.recordSolo({
      answers: result.history.map((entry) => ({
        correct: entry.correct,
        category: (byId.get(entry.questionId) || {}).category,
      })),
      bestStreak: result.bestStreak,
      key: result.history.map((entry) => entry.questionId + "=" + entry.chosenAnswerIndex).join(","),
      timedScore: timed ? result.score : undefined,
    });
  }

  function finish() {
    const result = { ...game.result(), category, mode };
    recordStats(result);
    QQ.store.addSeen(result.usedQuestionIds);
    const saved = QQ.store.setLastResult(result);
    clearProgress();
    // 存不進去時，至少把分數帶到結算頁
    location.replace(saved ? "end.html" : "end.html?score=" + result.score + (timed ? "&mode=timed" : ""));
  }

  function next() {
    if (!answered || guarded()) return;
    stopAuto();
    if (!game.next(Date.now())) {
      if (game.state().phase === "finished") finish();
      return;
    }
    saveProgress();
    answered = null;
    announce = null;
    guard();
    render();
    showNewQuestion();
    startClock();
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
    const applied = game.useCard(kind, Date.now());
    if (!applied && timed && game.remaining(Date.now()) === 0) {
      timeUp(); // 時間已經到了，卡沒有用掉
      return;
    }
    if (applied) {
      QQ.ui.play("card");
      saveProgress();
      announce = () => t(kind === "remove" ? "game.liveRemove" : "game.liveSwap");
      if (kind === "swap") startClock(); // 新題目重新計時 15 秒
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
    pause("dialog", true);
  });
  leaveDialog.addEventListener("close", () => pause("dialog", false)); // 也包含按 Esc 關掉
  $("leaveNo").addEventListener("click", () => leaveDialog.close());
  $("leaveYes").addEventListener("click", clearProgress);

  /* 自動下一題的暫停：滑鼠停在結果列（觸控不算）、鍵盤焦點在結果列、分頁看不到 */
  const resultDock = $("result");
  resultDock.addEventListener("pointermove", (event) => {
    if (event.pointerType === "mouse" && !pauses.has("hover")) pause("hover", true);
  });
  resultDock.addEventListener("pointerleave", () => pause("hover", false));
  resultDock.addEventListener("focusin", (event) => {
    if (event.target.matches(":focus-visible")) pause("focus", true);
  });
  resultDock.addEventListener("focusout", (event) => {
    if (!resultDock.contains(event.relatedTarget)) pause("focus", false);
  });
  document.addEventListener("visibilitychange", () => {
    pause("hidden", document.hidden);
    // 計時挑戰不暫停；背景分頁的計時器可能被延後，回來時馬上補判時間到
    if (!document.hidden && timed && !answered && game.remaining(Date.now()) === 0) timeUp();
  });
  if (document.hidden) pauses.add("hidden");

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
  $("clock").hidden = !timed;
  render();
  startClock();
  if (resumed) {
    QQ.ui.toast(t("game.resumed"));
    if (answered) {
      showAnswered(); // 停在公布答案時重新整理：自動模式重新倒數 3 秒
      announceResult();
    }
  }
})();
