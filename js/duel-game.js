/* 對戰畫面：把房間的狀態畫出來，並送出自己的操作。規則都在 duel.js，這裡不計分。 */
(function () {
  "use strict";
  const QQ = window.QQ;
  const { el, icon } = QQ.ui;
  const { t, pick } = QQ.i18n;
  const { $, rivalOf, playerName, errorKey, toast, play, tick: tickSound, keepAwake } = QQ.duelCommon;
  const { GRACE_MS, BUZZ_ANSWER_MS, EXTRA_TIME_MS } = QQ.duel;

  // 畫面剛換時忽略極短時間內的第二下，避免連點誤答（和個人遊戲相同）。
  const TAP_GUARD_MS = 300;
  const CARDS = { sync: ["remove", "time", "double"], buzz: ["remove", "double"] };
  const POINTS = 10;
  const PLAYERS = ["p1", "p2"];

  const bank = new Map((QQ.questions || []).map((question) => [question.id, question]));

  let room = null;
  let view = null;
  let now = null; // derive() 的結果：目前該顯示什麼
  let pending = null; // 已送出、裁判還沒回覆的操作
  let press = null; // 手指碰到選項的那一刻：{ index, key, ms, x, y }
  let armedCard = null;
  const TAP_SLOP = 10; // 手指移動不超過這個距離（px）算點一下
  const LONG_QUESTION = 60; // 超過這個字數，小手機上改用較小的字，讓四個選項都放得下
  let guardUntil = 0;
  let shownStage = ""; // 畫面目前對應的 stageOf
  let lastStage = "";
  let lastQuestion = "";
  let lastSecond = null;

  const guard = () => (guardUntil = performance.now() + TAP_GUARD_MS);
  const guarded = () => performance.now() < guardUntil;
  const emptyPending = (key) => ({ key, answer: null, buzz: false, pass: false, ready: false, cards: new Set() });

  const turnOf = (seat) => (view.game.state.turn && view.game.state.turn[seat]) || {};
  const cardName = (card) => t(card === "remove" ? "game.remove" : "duel." + card);
  const isFinal = (state) => state.questionIndex === state.regularCount - 1;
  const isOvertime = (state) => state.questionIndex >= state.regularCount;

  // ---- 現在是什麼畫面 ----
  // scene：count（3、2、1）、intro（決勝題）、soon（下一題快出現）、ask、reveal
  // role（ask 時）：answer、hold（倒數後才能搶）、buzz、judging、watch、sent、timeup

  function derive() {
    const { id, state, showAt, opensAt, countdownEndsAt } = view.game;
    const { phase, questionIndex } = state;
    const time = room.serverNow();
    const key = `${id}:${questionIndex}:${phase}`;
    if (!pending || pending.key !== key) pending = emptyPending(key);

    if (phase === "intro") return { key, scene: "intro" };
    if (phase === "reveal") return { key, scene: "reveal", endsAt: countdownEndsAt };
    if (time < showAt) {
      if (questionIndex > 0) return { key, scene: "soon" };
      return { key, scene: "count", count: Math.min(3, Math.ceil((showAt - time) / 1000)) };
    }

    const mine = turnOf(view.seat);
    const late = time >= countdownEndsAt;
    let role;
    let limit = state.settings.answerSeconds * 1000 + (mine.cards && mine.cards.time ? EXTRA_TIME_MS : 0);
    let endsAt = countdownEndsAt;
    if (phase === "question" && time < opensAt) {
      return { key, scene: "ask", role: "hold", count: Math.ceil((opensAt - time) / 1000) };
    }
    if (phase === "question" && state.mode === "buzz") {
      role = mine.buzzMs !== undefined || pending.buzz ? "judging" : late ? "timeup" : "buzz";
    } else if (phase === "question") {
      role = mine.option !== undefined || pending.answer !== null ? "sent" : late ? "timeup" : "answer";
      // 自己作答後，倒數改成對手剩下的時間（對手可能用了加時卡）。
      if (mine.option !== undefined) endsAt = state.deadline - GRACE_MS;
    } else {
      limit = BUZZ_ANSWER_MS;
      const myTurn = (state.turn.buzzer === view.seat) === (phase === "buzzed");
      if (!myTurn) role = "watch";
      else if (pending.answer !== null || pending.pass) role = "sent";
      else role = late ? "timeup" : "answer";
    }
    const seconds = Math.max(0, Math.ceil((endsAt - time) / 1000));
    const lastSeconds = limit <= 10000 ? 3 : 5;
    const urgent = (role === "answer" || role === "buzz") && seconds > 0 && seconds <= lastSeconds ? lastSeconds : 0;
    return { key, scene: "ask", role, endsAt, urgent };
  }

  function statusText() {
    const { state } = view.game;
    const rivalAnswered = turnOf(rivalOf(view.seat)).option !== undefined;
    if (armedCard) return t(`duel.about.${armedCard}${armedCard === "remove" && state.mode === "sync" ? "Sync" : ""}`);
    if (now.role === "timeup") return t("duel.say.timeup");
    if (state.mode === "sync") {
      if (now.role === "sent") return t(rivalAnswered ? "duel.say.bothDone" : "duel.say.sent");
      return t(rivalAnswered ? "duel.say.rivalDone" : "duel.say.sync");
    }
    if (["hold", "buzz", "judging"].includes(now.role)) return t("duel.say." + now.role);
    if (now.role === "sent") return t(pending.pass ? "duel.say.passed" : "duel.say.checking");
    if (now.role === "watch") return t(state.phase === "buzzed" ? "duel.say.lost" : "duel.say.rivalSteal");
    return t(state.phase === "buzzed" ? "duel.say.won" : "duel.say.steal");
  }

  // ---- 固定的按鈕，只更新內容，換語言或更新狀態時焦點不會跑掉 ----

  const optionButtons = [0, 1, 2, 3].map((index) => {
    const button = el("button", "option");
    button.type = "button";
    button.setAttribute("aria-keyshortcuts", String(index + 1));
    const badge = el("span", "option-badge");
    badge.setAttribute("aria-hidden", "true");
    const text = el("span", "option-text");
    const status = el("span", "option-status");
    button.append(badge, text, status);
    button.addEventListener("pointerdown", (event) => notePress(event, index));
    button.addEventListener("pointercancel", () => (press = null)); // 變成捲動畫面，不算作答
    button.addEventListener("pointerup", (event) => releasePress(event, index));
    button.addEventListener("click", (event) => {
      // detail 為 0 是鍵盤或輔助工具觸發的，沒有碰到的時間。
      const pressedMs = takePress(index);
      answer(index, event.detail > 0 ? pressedMs : undefined);
    });
    $("options").append(button);
    return { button, badge, text, status };
  });

  const cardButtons = Object.fromEntries(
    CARDS.sync.map((card) => {
      const button = el("button", "card");
      button.type = "button";
      const name = el("span", "card-name");
      const hint = el("span", "card-hint");
      button.append(name, hint);
      button.addEventListener("click", () => pressCard(card));
      $("cards").append(button);
      return [card, { button, name, hint }];
    })
  );

  // ---- 畫面 ----

  function render() {
    const { state } = view.game;
    const { scene } = now;
    const showQuestion = scene === "ask" || scene === "reveal";

    $("screen-play").dataset.final = String(isFinal(state));
    $("number").textContent = isOvertime(state)
      ? t("duel.overtime", { n: state.questionIndex - state.regularCount + 1 })
      : t("duel.number", { n: state.questionIndex + 1, total: state.regularCount });
    PLAYERS.forEach((seat) => renderSide(seat, state));

    $("curtain").hidden = showQuestion;
    $("board").hidden = !showQuestion;
    $("dock").hidden = !showQuestion;
    $("dock").dataset.scene = scene;
    if (showQuestion) {
      renderQuestion(state);
      renderDock(state);
    } else {
      // 題目還沒開放時，畫面上（包含隱藏的部分）都不放題目。
      $("question").textContent = "";
      optionButtons.forEach(({ text }) => (text.textContent = ""));
      renderCurtain(state);
    }
    say(liveText());
  }

  function renderSide(seat, state) {
    const side = $("side-" + seat);
    const name = playerName(view, seat);
    side.querySelector(".side-label").textContent = name;
    side.querySelector(".you").hidden = seat !== view.seat;
    const score = side.querySelector(".side-score");
    const points = state.players[seat].score;
    score.replaceChildren(el("span", "sr-only", t("duel.scoreOf", { name, n: points })));
    const digits = el("span", "", points);
    digits.setAttribute("aria-hidden", "true");
    score.append(digits);
  }

  function renderCurtain(state) {
    const { scene } = now;
    $("curtain").dataset.scene = scene;
    if (scene === "count") {
      if ($("curtainBig").textContent !== String(now.count)) restartAnimation($("curtainBig"), "beat");
      $("curtainBig").textContent = now.count;
      $("curtainSmall").textContent = t("duel.count");
    } else if (scene === "intro" || isFinal(state)) {
      $("curtainBig").textContent = t("duel.finalTitle");
      $("curtainSmall").textContent = t("duel.finalSub");
    } else {
      $("curtainBig").textContent = $("number").textContent;
      $("curtainSmall").textContent = "";
    }
  }

  function renderQuestion(state) {
    const { id, options } = state.questions[state.questionIndex];
    const question = bank.get(id);
    $("category").textContent = question ? t("cat." + question.category) : "";
    $("question").textContent = question ? pick(question.question) : t("duel.noQuestion");
    $("question").dataset.long = String($("question").textContent.length > LONG_QUESTION);
    $("stakes").hidden = !isFinal(state) && !isOvertime(state);
    $("stakes").textContent = t(isFinal(state) ? "duel.finalTag" : "duel.overtimeTag");
    options.forEach((answerIndex, index) => {
      const text = question && question.answers[answerIndex] ? pick(question.answers[answerIndex]) : "";
      renderOption(optionButtons[index], index, answerIndex, text, state);
    });
  }

  function pickChips(index) {
    return PLAYERS.filter((seat) => turnOf(seat).option === index).map((seat) =>
      el("span", "chip " + seat, t(seat === view.seat ? "duel.you" : "duel.rival"))
    );
  }

  function renderOption({ button, badge, text, status }, index, answerIndex, label, state) {
    const mine = turnOf(view.seat);
    const chosen = mine.option !== undefined ? mine.option : pending.answer;
    let look = "";
    let note = [];
    if (now.scene === "reveal") {
      const chips = pickChips(index);
      look = answerIndex === 0 ? "correct" : chips.length ? "wrong" : "rest";
      note = answerIndex === 0 ? [...chips, el("span", "", t("game.correct"))] : chips;
    } else if (state.turn.struck === index) {
      look = "removed";
      note = [t("duel.struck")];
    } else if ((mine.removed || []).includes(index)) {
      look = "removed";
      note = [t("game.removed")];
    } else if (chosen === index) {
      look = "chosen";
      note = [t("duel.pick")];
    } else if (now.role !== "answer") {
      look = "locked";
    }

    // 剛被刪掉的選項播一次動畫；第一次畫（例如重新整理後）不播
    const before = button.dataset.state;
    if (look === "removed" && before !== undefined && before !== "removed") QQ.fx.replay(button, "fx-vanish");
    button.dataset.state = look;
    button.disabled = look === "removed";
    button.setAttribute("aria-disabled", String(now.role !== "answer" || look === "removed"));
    text.textContent = label;
    badge.replaceChildren(look === "correct" ? icon("check") : look === "wrong" ? icon("cross") : String(index + 1));
    status.replaceChildren(...note);
  }

  function renderDock(state) {
    const revealing = now.scene === "reveal";
    const { role } = now;
    $("status").hidden = revealing;
    $("reveal").hidden = !revealing;
    $("buzz").hidden = revealing || !(state.mode === "buzz" && state.phase === "question");
    $("pass").hidden = revealing || !(state.phase === "steal" && role === "answer");
    if (revealing) {
      $("cards").hidden = true;
      renderReveal(state);
      return;
    }
    $("status").textContent = statusText();
    $("status").dataset.tone = role === "answer" && state.mode === "buzz" ? "go" : "";
    $("buzz").disabled = role !== "buzz";
    $("buzz").textContent = role === "hold" ? now.count : t("duel.buzzGo");
    $("buzz").dataset.count = String(role === "hold");
    $("buzz").dataset.pressed = String(role === "judging");
    renderCards(state);
  }

  function renderCards(state) {
    const canUse = now.role === "answer" && state.phase !== "steal";
    $("cards").hidden = !state.settings.cards || isOvertime(state) || !canUse;
    const used = state.players[view.seat].cards || {};
    const usedNow = turnOf(view.seat).cards || {};
    for (const [card, { button, name, hint }] of Object.entries(cardButtons)) {
      const blocked = card === "double" && isFinal(state);
      const isUsed = Boolean(used[card]) || pending.cards.has(card);
      button.hidden = !CARDS[state.mode].includes(card);
      button.disabled = blocked || isUsed;
      button.setAttribute("aria-pressed", String(armedCard === card));
      name.textContent = cardName(card);
      hint.textContent = t(
        usedNow[card] || pending.cards.has(card) ? "duel.cardOn"
          : isUsed ? "game.used"
          : blocked ? "duel.noFinal"
          : armedCard === card ? "duel.armed"
          : `duel.${card}Hint`
      );
    }
  }

  // ---- 公布答案 ----

  function outcomeOf(round, seat, state) {
    const { correct, points, option, elapsedMs, cards = {} } = round[seat];
    const base = POINTS * (cards.double ? 2 : 1) * (isFinal(state) ? 2 : 1);
    const title = correct
      ? t("duel.res.right", { n: points })
      : t(option === undefined ? "duel.res.none" : "duel.res.wrong");
    const details = [];
    if (round.buzzer === seat) details.push(t("duel.res.first"));
    else if (round.buzzer && option !== undefined) details.push(t("duel.res.steal"));
    if (correct && points > base) details.push(t("duel.res.speed", { n: points - base }));
    CARDS.sync.filter((card) => cards[card]).forEach((card) => details.push(t("duel.res." + card)));
    if (option !== undefined) details.push(t("duel.res.seconds", { n: (elapsedMs / 1000).toFixed(1) }));
    return { correct, answered: option !== undefined, title, details };
  }

  function renderReveal(state) {
    const round = state.history[state.history.length - 1];
    $("outcome").replaceChildren(
      ...PLAYERS.map((seat) => {
        const { correct, answered, title, details } = outcomeOf(round, seat, state);
        const box = el("div", "outcome-side " + seat);
        const heading = el("p", "outcome-title");
        heading.dataset.result = correct ? "right" : answered ? "wrong" : "none";
        if (answered) heading.append(icon(correct ? "check" : "cross"));
        heading.append(el("span", "", title));
        box.append(
          el("p", "outcome-name", seat === view.seat ? t("duel.you") : playerName(view, seat)),
          heading,
          el("p", "outcome-details", details.join("・"))
        );
        return box;
      })
    );

    const rival = rivalOf(view.seat);
    const ready = Boolean(turnOf(view.seat).ready) || pending.ready;
    const next = state.questionIndex + 1;
    const tied = state.players.p1.score === state.players.p2.score;
    const step = next < state.regularCount ? "question" : tied && next < state.questions.length ? "overtime" : "finish";
    // 用 aria-disabled 而不是 disabled，焦點才不會掉。
    $("next").setAttribute("aria-disabled", String(ready));
    $("next").textContent = ready ? t("duel.next.wait", { name: playerName(view, rival) }) : t("duel.next." + step);
  }

  function renderNextNote(seconds) {
    const rival = rivalOf(view.seat);
    const waiting = turnOf(rival).ready && !(turnOf(view.seat).ready || pending.ready);
    const auto = t("duel.next.auto", { n: seconds });
    $("nextNote").textContent = waiting ? `${t("duel.next.rivalReady", { name: playerName(view, rival) })}・${auto}` : auto;
  }

  // ---- 播報：只在內容改變時更新，秒數不會每秒唸 ----

  function say(text) {
    if ($("live").textContent !== text) $("live").textContent = text;
  }

  function liveText() {
    const { state } = view.game;
    if (now.scene === "count") return t("duel.count");
    if (now.scene === "intro") return t("duel.finalTag");
    if (now.scene === "soon") return "";
    if (now.scene === "ask") {
      const text = statusText();
      return now.urgent ? `${text} ${t("duel.say.secondsLeft", { n: now.urgent })}` : text;
    }
    const round = state.history[state.history.length - 1];
    const question = bank.get(round.questionId);
    const lines = [view.seat, rivalOf(view.seat)].map((seat) => {
      const name = seat === view.seat ? t("duel.you") : playerName(view, seat);
      const { title, details } = outcomeOf(round, seat, state);
      return `${name}: ${[title, ...details].join(", ")}`;
    });
    if (question) lines.unshift(t("game.answerIs", { answer: pick(question.answers[0]) }));
    if (turnOf(rivalOf(view.seat)).ready) lines.push(t("duel.next.rivalReady", { name: playerName(view, rivalOf(view.seat)) }));
    return lines.join(". ");
  }

  // ---- 倒數 ----

  function restartAnimation(node, name) {
    node.classList.remove(name);
    void node.offsetWidth;
    node.classList.add(name);
  }

  function renderTimer() {
    const timer = $("timer");
    const seconds = now.endsAt ? Math.max(0, Math.ceil((now.endsAt - room.serverNow()) / 1000)) : null;
    timer.textContent = seconds === null ? "" : seconds;
    timer.dataset.tone = now.urgent ? "urgent" : now.scene === "reveal" || now.role === "sent" || now.role === "watch" ? "calm" : "";
    if (now.urgent && seconds !== lastSecond) {
      restartAnimation(timer, "beat");
      tickSound();
    }
    if (now.role === "hold" && now.count !== lastSecond) {
      restartAnimation($("buzz"), "beat");
      tickSound();
    }
    lastSecond = now.role === "hold" ? now.count : now.urgent ? seconds : null;
    if (now.scene === "reveal") renderNextNote(seconds);
  }

  // ---- 畫面轉換 ----

  const stageOf = (d) => JSON.stringify([d.key, d.scene, d.role, d.count, d.urgent]);

  function refresh() {
    now = derive();
    const isFirst = lastStage === "";
    const scene = `${now.key}:${now.scene}`;
    const changed = lastStage !== scene;
    if (changed) {
      armedCard = null;
      guard();
    }
    render();
    renderTimer();
    shownStage = stageOf(now);
    if (!changed) return;
    lastStage = scene;

    const question = `${view.game.id}:${view.game.state.questionIndex}`;
    if (now.scene === "ask") {
      if (lastQuestion !== question) {
        lastQuestion = question;
        restartAnimation($("bubble"), "enter");
        window.scrollTo(0, 0);
      }
      $("question").focus({ preventScroll: true });
    } else if (now.scene === "reveal") {
      lastQuestion = question;
      const round = view.game.state.history[view.game.state.history.length - 1];
      QQ.store.addSeen([round.questionId]);
      const mine = round[view.seat];
      if (!isFirst && mine.option !== undefined) play(mine.correct ? "correct" : "wrong");
      $("next").focus({ preventScroll: true });
      showOutcome(round);
    }
  }

  // 操作區黏在底部，可能蓋住下方選項：捲到正解與兩人選的都看得到。
  function showOutcome(round) {
    const { options } = view.game.state.questions[view.game.state.questionIndex];
    const marked = [options.indexOf(0), round.p1.option, round.p2.option].filter((index) => index !== undefined);
    const rects = marked.map((index) => optionButtons[index].button.getBoundingClientRect());
    const bottom = Math.max(...rects.map((rect) => rect.bottom)) + 16;
    const top = Math.min(...rects.map((rect) => rect.top)) - 16;
    const limit = Math.min($("dock").getBoundingClientRect().top, window.innerHeight);
    if (bottom <= limit) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollBy({ top: Math.min(bottom - limit, top), behavior: reduced ? "auto" : "smooth" });
  }

  // ---- 操作 ----

  // 先在畫面上標成已送出，被拒絕或送不出去時再還原。
  async function send(event, mark, unmark) {
    const mine = pending;
    mark(mine);
    refresh();
    let failure = null;
    try {
      if (!(await room.send(event))) failure = "duel.actionLate";
    } catch (error) {
      failure = errorKey(error);
    }
    if (!failure) return;
    unmark(mine);
    if (view && pending === mine) {
      toast(t(failure));
      refresh();
    }
  }

  // 同步對戰以碰到選項的時間計算，放開才送出。
  function notePress(event, index) {
    const counts = event.button === 0 && view && view.mode === "sync" && now && now.role === "answer";
    press = counts ? { index, key: pending.key, ms: room.elapsedMs(), x: event.clientX, y: event.clientY } : null;
  }

  // 有些手機長按後放開不會觸發 click，所以手指沒有移動時，放開就直接作答；其餘仍由 click 處理。
  function releasePress(event, index) {
    if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) <= TAP_SLOP) {
      answer(index, takePress(index));
    }
  }

  function takePress(index) {
    const last = press;
    press = null;
    const matches = last && last.index === index && pending && last.key === pending.key;
    return matches ? last.ms : undefined;
  }

  function answer(index, pressedMs) {
    // 時間到之前就碰到、之後才放開的仍然算數。
    const canAnswer = now && (now.role === "answer" || (now.role === "timeup" && pressedMs !== undefined));
    if (guarded() || !canAnswer || optionButtons[index].button.disabled) return;
    // 刪去卡還沒生效前先等一下，避免選到即將刪掉的選項。
    const cards = view.game.state.players[view.seat].cards || {};
    if (pending.cards.has("remove") && !cards.remove) return;
    armedCard = null;
    send({ type: "answer", option: index, pressedMs }, (p) => (p.answer = index), (p) => (p.answer = null));
  }

  function buzz() {
    if (guarded() || !now || now.role !== "buzz") return;
    send({ type: "buzz" }, (p) => (p.buzz = true), (p) => (p.buzz = false));
  }

  function pass() {
    if (guarded() || !now || now.role !== "answer") return;
    send({ type: "pass" }, (p) => (p.pass = true), (p) => (p.pass = false));
  }

  function next() {
    if (guarded() || !now || now.scene !== "reveal" || pending.ready || turnOf(view.seat).ready) return;
    send({ type: "ready" }, (p) => (p.ready = true), (p) => (p.ready = false));
  }

  function pressCard(card) {
    if (guarded() || !now || now.role !== "answer") return;
    guard(); // 連點兩下不算確認
    if (armedCard !== card) {
      armedCard = card;
      refresh();
      return;
    }
    armedCard = null;
    play("card");
    QQ.fx.replay(cardButtons[card].button, "fx-used");
    send({ type: "card", card }, (p) => p.cards.add(card), (p) => p.cards.delete(card));
    $("question").focus({ preventScroll: true });
  }

  // 手指一碰到就算，不等放開，才不會輸給鍵盤；click 留給輔助工具，重複觸發不會算兩次。
  $("buzz").addEventListener("pointerdown", (event) => event.button === 0 && buzz());
  $("buzz").addEventListener("click", buzz);
  $("pass").addEventListener("click", pass);
  $("next").addEventListener("click", next);

  document.addEventListener("keydown", (event) => {
    if (!view || $("leaveDialog").open || event.ctrlKey || event.metaKey || event.altKey) return;
    const onControl = event.target.closest("button:not(.option), a");
    if (event.repeat) {
      if (event.key === "Enter" || event.key === " ") event.preventDefault();
    } else if (event.key === "Escape") {
      if (armedCard) {
        armedCard = null;
        refresh();
      }
    } else if (/^[1-4]$/.test(event.key)) {
      answer(Number(event.key) - 1);
    } else if (event.key === " " && now.role === "answer" && event.target.closest(".option")) {
      // 輪到自己作答時，空白鍵就是按下目前的選項，交給瀏覽器處理
    } else if (event.key === " " && !onControl) {
      event.preventDefault(); // 不要捲動頁面
      buzz();
    } else if (event.key === "Enter" && now.scene === "reveal" && !onControl) {
      event.preventDefault();
      next();
    }
  });

  QQ.duelGame = {
    show(nextRoom, nextView) {
      room = nextRoom;
      view = nextView;
      keepAwake(true);
      refresh();
    },
    // 時間造成的變化（題目出現、倒數、時間到）不會有新狀態，由頁面定時呼叫。
    tick() {
      if (!view) return;
      const latest = derive();
      if (stageOf(latest) !== shownStage) {
        refresh();
      } else {
        renderTimer();
      }
    },
    hide() {
      if (!view) return;
      view = null;
      now = null;
      pending = null;
      press = null;
      lastStage = "";
      lastSecond = null;
      keepAwake(false);
      $("number").textContent = "";
    },
    rerender() {
      if (view) refresh();
    },
  };
})();
