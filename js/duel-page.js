/* 雙人遊戲的流程：選擇 → 建立或加入 → 房間 → 對戰 → 結算，以及斷線與離開。 */
(function () {
  "use strict";
  const QQ = window.QQ;
  const { el } = QQ.ui;
  const { t } = QQ.i18n;
  const { $, rivalOf, playerName, versionNotice, errorKey, toast } = QQ.duelCommon;

  const TICK_MS = 100;
  const SCREENS = ["menu", "create", "join", "busy", "lobby", "play", "end", "stopped"];
  const MUSIC_SCENES = { menu: "lobby", create: "lobby", join: "lobby", busy: "lobby", lobby: "lobby", play: "game", end: "lobby", stopped: "lobby" };
  const MODE_ICON = { sync: "⚔️", buzz: "🔔" };
  const LOCAL_HOST = /^(localhost|.+\.localhost|127(\.\d+){3}|\[::1\])$/;

  let screen = "";
  let room = null;
  let view = null; // 房間最後一次給的狀態
  let busyKey = "duel.busy.resume";
  let stopped = null; // { titleKey, bodyKey, retry }
  let invitedCode = null; // 從連結帶來的房號
  let leaving = false;
  const formErrors = { create: "", join: "" };

  function showScreen(name) {
    if (screen === name) return;
    const from = screen;
    screen = name;
    document.body.dataset.screen = name;
    QQ.ui.setMusicScene(MUSIC_SCENES[name] || null); // 等待時放大廳音樂，開打換成作答音樂
    // 剛打完才放勝負音效；重新整理後直接回到結算畫面時不放。離開結算就停。
    if (name === "end" && from === "play") cheer();
    else if (name !== "end") QQ.ui.stopStinger();
    SCREENS.forEach((other) => ($("screen-" + other).hidden = other !== name));
    if (name !== "play") QQ.duelGame.hide();
    window.scrollTo(0, 0);
    renderStatic();
    const heading = $("screen-" + name).querySelector("h1");
    if (heading && name !== "play") heading.focus({ preventScroll: true });
  }

  function cheer() {
    const { winner, reason } = view.game.summary;
    const won = reason !== "draw" && winner === view.seat;
    if (reason !== "draw") QQ.ui.playStinger(won ? "win" : "lose");
    // 結算畫面在這之後才畫好，等下一格再讓分數跑、撒彩紙
    requestAnimationFrame(() => {
      document.querySelectorAll("#screen-end .final-score").forEach((score) => {
        const number = score.firstChild;
        if (number && number.nodeType === Node.TEXT_NODE) QQ.fx.countUp(number, number.textContent);
      });
      if (won) QQ.fx.confetti();
    });
  }

  function showBusy(key) {
    busyKey = key;
    showScreen("busy");
    renderStatic();
  }

  function showStopped(titleKey, bodyKey, retry) {
    stopped = { titleKey, bodyKey, retry };
    showScreen("stopped");
    renderStatic();
  }

  // ---- 不隨房間狀態改變的文字；換語言時重畫 ----

  const currentMode = () => document.querySelector('input[name="mode"]:checked').value;

  function backLabel() {
    if (screen === "create" || screen === "join") return "duel.back";
    return ["lobby", "play", "end"].includes(screen) ? "duel.leave" : "top.home";
  }

  function categoryName(category) {
    return t("cat." + category);
  }

  function renderStatic() {
    $("categories").querySelectorAll("input").forEach((input) => {
      input.nextElementSibling.textContent = categoryName(input.value);
    });
    $("back").setAttribute("aria-label", t(backLabel()));
    $("createNameHint").textContent = t("duel.nameHint", { name: t("duel.p1") });
    $("joinNameHint").textContent = t("duel.nameHint", { name: t("duel.p2") });
    const buzz = currentMode() === "buzz";
    $("answerName").textContent = t(buzz ? "duel.buzzTime" : "duel.answer");
    $("answerHint").textContent = t(buzz ? "duel.buzzTimeHint" : "duel.answerHint");
    $("cardsHint").textContent = t(buzz ? "duel.cardsBuzz" : "duel.cardsSync");
    $("joinHeading").textContent = invitedCode ? t("duel.joinTo", { code: invitedCode }) : t("duel.join");
    $("codeField").hidden = Boolean(invitedCode);
    $("otherCode").hidden = !invitedCode;
    for (const form of ["create", "join"]) {
      $(form + "Error").hidden = !formErrors[form];
      $(form + "Error").textContent = formErrors[form] ? t(formErrors[form]) : "";
    }
    $("code").setAttribute("aria-invalid", String(formErrors.join === "duel.err.invalid-code"));
    $("busyText").textContent = t(busyKey);
    if (stopped) {
      $("stoppedTitle").textContent = t(stopped.titleKey);
      $("stoppedBody").textContent = t(stopped.bodyKey);
      $("stoppedRetry").hidden = !stopped.retry;
      $("stoppedRetry").textContent = t(stopped.titleKey === "duel.stop.replaced" ? "duel.stop.takeBack" : "duel.retry");
    }
  }

  // ---- 建立與加入 ----

  // 分類和首頁共用：預設帶入上次選的，在這裡改了也會記住
  function setUpCategories() {
    const saved = QQ.store.getSettings().category;
    $("categories").append(...["all", ...QQ.engine.CATEGORIES].map((category) => {
      const label = el("label", "category");
      const input = el("input");
      input.type = "radio";
      input.name = "category";
      input.value = category;
      input.checked = category === saved;
      input.addEventListener("change", () => {
        if (input.checked) QQ.store.saveSettings({ category });
      });
      label.append(input, el("span"));
      return label;
    }));
  }

  function setUpSteppers() {
    document.querySelectorAll(".stepper").forEach((stepper) => {
      const { key } = stepper.dataset;
      const input = stepper.querySelector("input");
      const [less, more] = stepper.querySelectorAll("button");
      let value = QQ.store.getSettings()[key];
      const show = () => {
        input.value = value;
        less.disabled = value <= Number(input.min);
        more.disabled = value >= Number(input.max);
      };
      const set = (next) => {
        if (Number.isFinite(next)) value = Math.min(Number(input.max), Math.max(Number(input.min), Math.round(next)));
        show();
        QQ.store.saveSettings({ [key]: value });
      };
      less.addEventListener("click", () => set(value - 1));
      more.addEventListener("click", () => set(value + 1));
      input.addEventListener("change", () => set(input.value === "" ? NaN : Number(input.value)));
      show();
    });
  }

  function takeName(input) {
    const name = QQ.store.cleanName(input.value);
    if (name) QQ.store.saveSettings({ name });
    return name;
  }

  function createRoom(event) {
    event.preventDefault();
    const options = {
      mode: currentMode(),
      name: takeName($("createName")),
      settings: {
        answerSeconds: Number($("answerSeconds").value),
        revealSeconds: Number($("revealSeconds").value),
        cards: $("cardsOn").checked,
        category: document.querySelector('input[name="category"]:checked').value,
      },
    };
    enter("create", () => QQ.room.create(options));
  }

  function joinRoom(event) {
    event.preventDefault();
    const code = invitedCode || $("code").value;
    if (!QQ.room.normalizeCode(code)) {
      formErrors.join = "duel.err.invalid-code";
      renderStatic();
      $("code").focus();
      return;
    }
    const name = takeName($("joinName"));
    enter("join", () => QQ.room.join({ code, name }));
  }

  // 失敗時回到原本的表單並說明原因。
  async function enter(form, open) {
    formErrors[form] = "";
    showBusy("duel.busy." + form);
    let opened;
    try {
      opened = await open();
    } catch (error) {
      formErrors[form] = errorKey(error);
      showScreen(form);
      return;
    }
    openRoom(opened);
  }

  function openRoom(opened) {
    QQ.duelReactions.reset();
    room = opened;
    invitedCode = null;
    // 已經在房間裡，重新整理靠 room.resume()，不必再帶房號。
    try {
      history.replaceState(null, "", location.pathname);
    } catch (error) {
      // file:// 可能不允許，不影響遊戲
    }
    room.subscribe(onView);
  }

  // ---- 房間狀態 → 畫面 ----

  function onView(next) {
    view = next;
    if (leaving) return;
    const { status, closedReason, game } = view;
    const isOver = Boolean(game) && game.state.phase === "finished";
    if (closedReason === "left") return;
    if (closedReason === "replaced") {
      showStopped("duel.stop.replaced", "duel.stop.replacedBody", resumeRoom);
    } else if (isOver) {
      recordResult();
      showScreen("end"); // 房主先離開時房間會關閉，成績仍然留在畫面上
      QQ.duelEnd.render(view);
    } else if (status === "closed") {
      showStopped("duel.stop.room-closed", "duel.stop.room-closedBody", null);
    } else if (status === "playing") {
      showScreen("play");
      QQ.duelGame.show(room, view);
    } else {
      showScreen("lobby");
      renderLobby();
    }
    if (screen !== "lobby" && screen !== "play") $("leaveDialog").close();
    renderLeaveBody();
    renderBanner();
    if (screen === "play" || screen === "end") QQ.duelReactions.show(room, view);
  }

  // 打完一局記到紀錄頁的戰績，雙方各記自己的角度。onView 每次更新都會進來，
  // 重新整理也會回到結算畫面，所以用「房號：第幾局：第一題」當識別，store 記過就不再記。
  function recordResult() {
    const { winner, reason, players } = view.game.summary;
    const { seat } = view;
    saveDuel({
      me: players[seat].score,
      them: players[rivalOf(seat)].score,
      outcome: reason === "draw" ? "draw" : winner === seat ? "win" : "loss",
      forfeit: reason === "forfeit",
    });
  }

  // 對戰中自己按離開＝認輸。離開後房間關閉、不會再進 recordResult，所以先在這裡記一場棄權敗。
  // 用同一個識別，之後就算又收到結算畫面也不會重記或改記。
  function recordQuit() {
    const { players } = view.game.state;
    const { seat } = view;
    saveDuel({ me: players[seat].score, them: players[rivalOf(seat)].score, outcome: "loss", forfeit: true });
  }

  function saveDuel(result) {
    const { game, seat, code } = view;
    const rival = rivalOf(seat);
    const rivalPlayer = view.players[rival];
    const firstQuestion = (game.state.questions[0] || {}).id || "";
    QQ.store.recordDuel({
      key: `${code}:${game.id}:${firstQuestion}`,
      opponent: rivalPlayer && rivalPlayer.name !== rival.toUpperCase() ? rivalPlayer.name : "",
      opponentSeat: rival,
      ...result,
    });
  }

  // ---- 等待開始 ----

  const roomLink = () => new URL(`?room=${view.code}`, location.href.split(/[?#]/)[0]).href;
  const isLocal = () => location.protocol === "file:" || LOCAL_HOST.test(location.hostname);

  function seatState(seat) {
    const guest = view.players.p2;
    if (!view.players[seat].online) return "offline";
    if (view.versionMismatch && view.versionMismatch.older === seat) return "old";
    if (seat === "p1") return guest && guest.ready ? "hostGo" : "hostWait";
    return guest.ready ? "ready" : "notReady";
  }

  function seatRow(seat) {
    const row = el("li", "seat " + seat);
    row.append(el("span", "seat-badge", seat.toUpperCase()));
    if (!view.players[seat]) {
      row.append(el("span", "seat-empty", t("duel.seatEmpty")));
      return row;
    }
    row.append(el("span", "seat-name", playerName(view, seat)));
    if (seat === view.seat) row.append(el("span", "you", t("duel.you")));
    const state = seatState(seat);
    const status = el("span", "seat-status", t("duel.st." + state));
    status.dataset.state = state;
    row.append(status);
    return row;
  }

  function ruleLines() {
    const { mode, settings } = view;
    const seconds = { answer: settings.answerSeconds, reveal: settings.revealSeconds };
    const isBuzz = mode === "buzz";
    return [
      t("duel.rule.category", { name: categoryName(settings.category) }),
      t("duel.rule." + mode),
      t(isBuzz ? "duel.rule.buzzTime" : "duel.rule.time", seconds),
      t(!settings.cards ? "duel.rule.noCards" : isBuzz ? "duel.rule.cardsBuzz" : "duel.rule.cardsSync"),
      t("duel.rule.final"),
      t("duel.rule.overtime"),
    ];
  }

  function lobbyNote() {
    const rival = view.players[rivalOf(view.seat)];
    const name = playerName(view, rivalOf(view.seat));
    if (view.isHost) {
      if (!rival) return t("duel.note.noRival");
      return t(view.canStart ? "duel.note.canStart" : "duel.note.waitReady", { name });
    }
    if (rival && !rival.online) return t("duel.note.hostAway", { name });
    return t(view.players[view.seat].ready ? "duel.note.guestWait" : "duel.note.guestRead", { name });
  }

  function renderLobby() {
    const { isHost, code, mode } = view;
    const local = isLocal();
    const hasRival = Boolean(view.players[rivalOf(view.seat)]);
    $("lobbyHeading").textContent = t(isHost && !hasRival ? "duel.lobbyHost" : "duel.lobbyGuest");
    $("invite").hidden = !isHost || hasRival; // 對手到了就不用再邀請，把位置讓給規則
    $("roomCode").textContent = code;
    $("qr").hidden = local;
    $("share").hidden = local;
    $("localNote").hidden = !local;
    if (!local && $("qr").dataset.link !== roomLink()) {
      $("qr").dataset.link = roomLink();
      $("qr").replaceChildren(QQ.qr.toSvg(roomLink()));
    }
    $("qr").setAttribute("aria-label", t("duel.qr", { code }));

    $("seats").replaceChildren(seatRow("p1"), seatRow("p2"));
    $("rulesIcon").textContent = MODE_ICON[mode];
    $("rulesMode").textContent = t("duel." + mode);
    $("rulesList").replaceChildren(...ruleLines().map((line) => el("li", "", line)));

    const { ready } = view.players[view.seat];
    const notice = versionNotice(view);
    const action = notice && notice.canReload ? "reload" : isHost ? "start" : ready ? "unready" : "ready";
    $("lobbyNote").textContent = notice ? notice.text : lobbyNote();
    $("lobbyNote").classList.toggle("warn", Boolean(notice));
    $("lobbyGo").dataset.action = action;
    $("lobbyGo").textContent = t("duel." + action);
    $("lobbyGo").classList.toggle("btn-primary", action !== "unready");
    $("lobbyGo").disabled = action === "reload" ? false : Boolean(notice) || (isHost ? !view.canStart : !view.connected);
  }

  // 開始、準備：處理中先停用，避免連點
  async function run(button, action) {
    button.disabled = true;
    try {
      await action();
    } catch (error) {
      toast(t(errorKey(error)));
    }
    if (view) onView(view); // 恢復按鈕狀態
  }

  // 分類的題目不夠一局（10 題）時不開始，提示換分類；加賽題不夠只會少加賽
  function startGame() {
    const bank = QQ.engine.bankFor(QQ.questions || [], view.settings.category);
    if (bank.length < QQ.engine.QUESTIONS_PER_GAME) return Promise.reject({ code: "few-questions" });
    return room.start({ bank, seenIds: QQ.store.getSeen() });
  }

  async function copyLink(link) {
    try {
      await navigator.clipboard.writeText(link);
      return true;
    } catch (error) {
      // 舊瀏覽器或非 https：改用選取文字的方式複製
      const input = el("textarea", "sr-only");
      input.value = link;
      document.body.append(input);
      input.select();
      const copied = document.execCommand("copy");
      input.remove();
      $("share").focus();
      return copied;
    }
  }

  async function share() {
    const link = roomLink();
    if (navigator.share) {
      try {
        await navigator.share({ title: t("title.home"), text: t("duel.shareText", { code: view.code }), url: link });
        return;
      } catch (error) {
        if (error.name === "AbortError") return; // 玩家自己取消
      }
    }
    toast(t((await copyLink(link)) ? "duel.copied" : "duel.copyFailed"));
  }

  // ---- 斷線提示 ----

  function renderBanner() {
    const inRoom = Boolean(view) && !view.closedReason && ["lobby", "play", "end"].includes(screen);
    let text = "";
    let returnBy = null;
    if (inRoom && !view.connected) {
      text = t("duel.net.self");
    } else if (inRoom && screen === "play" && view.opponent && !view.opponent.online && !view.opponent.left) {
      text = t("duel.net.rival", { name: playerName(view, rivalOf(view.seat)) });
      returnBy = view.opponent.returnBy;
    }
    $("banner").hidden = !text;
    if ($("bannerText").textContent !== text) $("bannerText").textContent = text;
    $("bannerTime").textContent = returnBy
      ? t("duel.res.seconds", { n: Math.max(0, Math.ceil((returnBy - room.serverNow()) / 1000)) })
      : "";
  }

  // ---- 離開 ----

  function renderLeaveBody() {
    const key = screen === "play" ? "duel.leavePlaying" : view && view.isHost ? "duel.leaveHost" : "duel.leaveGuest";
    $("leaveBody").textContent = t(key);
  }

  async function leaveRoom() {
    leaving = true;
    showBusy("duel.busy.leave");
    renderBanner();
    QQ.duelReactions.reset();
    if (room) await room.leave();
    leaving = false;
    room = null;
    view = null;
  }

  async function goHome() {
    await leaveRoom();
    location.href = "home.html";
  }

  $("back").addEventListener("click", (event) => {
    if (screen === "menu" || screen === "busy" || screen === "stopped") return; // 直接回首頁
    event.preventDefault();
    if (screen === "create" || screen === "join") {
      showScreen("menu");
    } else if (screen === "end") {
      goHome();
    } else {
      renderLeaveBody();
      $("leaveDialog").showModal();
    }
  });
  $("leaveNo").addEventListener("click", () => $("leaveDialog").close());
  $("leaveYes").addEventListener("click", async () => {
    $("leaveDialog").close();
    if (view && view.status === "playing") recordQuit(); // 在大廳離開或已打完都不記
    await leaveRoom();
    showScreen("menu");
  });

  // ---- 按鈕 ----

  $("goCreate").addEventListener("click", () => showScreen("create"));
  $("goJoin").addEventListener("click", () => {
    showScreen("join");
    if (!invitedCode) $("code").focus();
  });
  $("createForm").addEventListener("submit", createRoom);
  $("joinForm").addEventListener("submit", joinRoom);
  $("otherCode").addEventListener("click", () => {
    $("code").value = "";
    invitedCode = null;
    formErrors.join = "";
    renderStatic();
    $("code").focus();
  });
  document.querySelectorAll('input[name="mode"]').forEach((input) => input.addEventListener("change", renderStatic));
  $("share").addEventListener("click", share);
  $("lobbyGo").addEventListener("click", () => {
    const { action } = $("lobbyGo").dataset;
    if (action === "reload") location.reload(); // 之後會自動回到同一個房間
    else run($("lobbyGo"), () => (action === "start" ? startGame() : room.setReady(action === "ready")));
  });
  $("again").addEventListener("click", async () => {
    const { action } = $("again").dataset;
    if (action === "reload") {
      location.reload();
    } else if (action === "new") {
      await leaveRoom();
      showScreen("create");
    } else {
      run($("again"), () => (action === "start" ? startGame() : room.setReady(action === "ready")));
    }
  });
  $("goHome").addEventListener("click", goHome);
  $("stoppedRetry").addEventListener("click", () => stopped.retry());
  $("stoppedMenu").addEventListener("click", () => showScreen("menu"));

  QQ.i18n.onChange(() => {
    renderStatic();
    if (view && ["lobby", "play", "end"].includes(screen)) onView(view);
  });

  setInterval(() => {
    if (screen === "play") QQ.duelGame.tick();
    if (!$("banner").hidden) renderBanner();
  }, TICK_MS);

  // ---- 開啟頁面：先試著回到原本的房間 ----

  async function resumeRoom() {
    showBusy("duel.busy.resume");
    let resumed;
    try {
      resumed = await QQ.room.resume();
    } catch (error) {
      showStopped("duel.stop.failed", errorKey(error), resumeRoom);
      return;
    }
    if (resumed && invitedCode && resumed.code !== invitedCode && resumed.view().status !== "playing") {
      await resumed.leave(); // 開了別的房間的連結，而舊房間沒有在對戰
      resumed = null;
    }
    if (resumed) openRoom(resumed);
    else showScreen(invitedCode || formErrors.join ? "join" : "menu");
  }

  const linkCode = new URLSearchParams(location.search).get("room");
  if (linkCode !== null) {
    invitedCode = QQ.room.normalizeCode(linkCode);
    if (!invitedCode) {
      $("code").value = linkCode.slice(0, 9);
      formErrors.join = "duel.err.invalid-code";
    }
  }
  const settings = QQ.store.getSettings();
  $("createName").value = $("joinName").value = settings.name;
  $("cardsOn").checked = settings.cards;
  setUpCategories();
  setUpSteppers();
  resumeRoom();
})();
