/* 連線對戰：選擇（雙人對決連到 duel.html；三種多人玩法建立房間；輸入房號加入，雙人與多人房號都可以）
   → 建立或加入 → 大廳 → 比賽 → 結算，以及觀戰、斷線與離開。多人（2–8 人）的規則在 party.js、房間在 party-room.js，
   這裡只負責畫面、送出自己的操作，以及把結束的比賽記進自己的紀錄（store.recordParty）。 */
(function () {
  "use strict";
  const QQ = window.QQ;
  const { el, icon } = QQ.ui;
  const { t, pick } = QQ.i18n;
  const { $, errorKey: duelErrorKey, toast, play, tick: tickSound, keepAwake } = QQ.duelCommon;
  const party = QQ.party;
  const partyRoom = QQ.partyRoom;

  const TICK_MS = 100;
  const TAP_GUARD_MS = 300;
  const LONG_QUESTION = 60;
  const SCREENS = ["menu", "create", "join", "busy", "lobby", "play", "end", "stopped"];
  const MUSIC_SCENES = { menu: "lobby", create: "lobby", join: "lobby", busy: "lobby", lobby: "lobby", play: "game", end: "lobby", stopped: "lobby" };
  const MODE_ICON = { survival: "🛡️", scored: "🏁", team: "🤝" };
  const LOCAL_HOST = /^(localhost|.+\.localhost|127(\.\d+){3}|\[::1\])$/;
  const bank = new Map((QQ.questions || []).map((question) => [question.id, question]));

  let screen = "";
  let room = null;
  let view = null;
  let busyKey = "party.busy.resume";
  let stopped = null; // { titleKey, bodyKey, retry }
  let invitedCode = null;
  let leaving = false;
  let createMode = "survival";
  let revealValue = partyRoom.DEFAULT_REVEAL_SECONDS;
  const formErrors = { create: "", join: "", lookup: "" };

  // 比賽畫面
  let pending = null; // { key, option }：已送出、還沒在狀態裡看到的作答
  let lastStage = "";
  let lastQuestionKey = "";
  let lastSecond = null;
  let guardUntil = 0;
  let cheered = "";

  // ---- 共用 ----

  function errorKey(error) {
    const key = "party.err." + (error && error.code);
    if (QQ.i18n.strings.zh[key] && !(error.code === "offline" && navigator.onLine === false)) return key;
    return duelErrorKey(error);
  }

  const seatNumber = (seat) => Number(seat.slice(1));

  // 沒填名字的人存成 P／P1…，顯示時換成「玩家 N」
  function nameOf(seat, name) {
    return !name || /^P\d?$/.test(name) ? t("party.player", { n: seatNumber(seat) }) : name;
  }

  function seatName(seat) {
    const seated = view && view.seats.find((s) => s.seat === seat);
    if (seated) return nameOf(seat, seated.name);
    const player = view && view.game && view.game.state.players[seat];
    return nameOf(seat, player ? player.name : "");
  }

  const playerName = (seat, state) => nameOf(seat, state.players[seat] ? state.players[seat].name : "");
  // 自己在這一局的座位：座位是這一局結束後才坐進來的（前一個人離開了）就不是，那一局只是觀看。
  const gameSeat = () => (view && view.game ? view.game.seat : null);
  const who = (seat, state) => (seat === gameSeat() ? t("duel.you") : playerName(seat, state));

  function categoryName(category) {
    return t("cat." + category);
  }

  function showScreen(name) {
    if (screen === name) return;
    screen = name;
    document.body.dataset.screen = name;
    QQ.ui.setMusicScene(MUSIC_SCENES[name] || null);
    if (name !== "end") QQ.ui.stopStinger();
    SCREENS.forEach((other) => ($("screen-" + other).hidden = other !== name));
    if (name !== "play") {
      keepAwake(false);
      $("number").textContent = "";
      lastStage = "";
    }
    window.scrollTo(0, 0);
    renderStatic();
    const heading = $("screen-" + name).querySelector("h1");
    if (heading && name !== "play") heading.focus({ preventScroll: true });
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

  // ---- 不隨房間狀態改變的文字 ----

  function backLabel() {
    if (screen === "create" || screen === "join") return "duel.back";
    return ["lobby", "play", "end"].includes(screen) ? "party.leave" : "top.home";
  }

  function renderStatic() {
    $("back").setAttribute("aria-label", t(backLabel()));
    $("joinHeading").textContent = invitedCode ? t("duel.joinTo", { code: invitedCode }) : t("party.join");
    $("codeField").hidden = Boolean(invitedCode);
    $("otherCode").hidden = !invitedCode;
    for (const form of ["create", "join", "lookup"]) {
      $(form + "Error").hidden = !formErrors[form];
      $(form + "Error").textContent = formErrors[form] ? t(formErrors[form]) : "";
    }
    $("code").setAttribute("aria-invalid", String(formErrors.join === "duel.err.invalid-code"));
    $("lookupCode").setAttribute("aria-invalid", String(formErrors.lookup === "duel.err.invalid-code"));
    $("busyText").textContent = t(busyKey);
    if (stopped) {
      $("stoppedTitle").textContent = t(stopped.titleKey);
      $("stoppedBody").textContent = t(stopped.bodyKey);
      $("stoppedRetry").hidden = !stopped.retry;
      $("stoppedRetry").textContent = t(stopped.titleKey === "duel.stop.replaced" ? "duel.stop.takeBack" : "duel.retry");
    }
    renderModeTexts();
  }

  // ---- 玩法選項（建立時與大廳） ----

  function buildModes() {
    $("createModes").replaceChildren(...party.MODES.map((mode) => {
      const label = el("label", "mode");
      const input = el("input");
      input.type = "radio";
      input.name = "createMode";
      input.value = mode;
      input.checked = mode === createMode;
      input.setAttribute("aria-describedby", `hint-${mode}`);
      input.addEventListener("change", () => { if (input.checked) createMode = mode; });
      const text = el("span", "mode-text");
      const hint = el("span", "field-hint");
      hint.id = `hint-${mode}`;
      hint.dataset.modeHint = mode;
      const name = el("span", "mode-name");
      name.dataset.modeName = mode;
      text.append(name, hint);
      label.append(input, el("span", "mode-icon", MODE_ICON[mode]), text);
      label.querySelector(".mode-icon").setAttribute("aria-hidden", "true");
      return label;
    }));
    $("lobbyModes").replaceChildren(...party.MODES.map((mode) => {
      const label = el("label");
      const input = el("input");
      input.type = "radio";
      input.name = "lobbyMode";
      input.value = mode;
      input.addEventListener("change", () => { if (input.checked) configure({ mode }); });
      const span = el("span");
      span.dataset.modeName = mode;
      label.append(input, span);
      return label;
    }));
    const saved = QQ.store.getSettings().category;
    $("category").replaceChildren(...["all", ...QQ.engine.CATEGORIES].map((category) => {
      const option = el("option");
      option.value = category;
      option.dataset.category = category;
      option.selected = category === saved;
      return option;
    }));
    $("category").addEventListener("change", () => {
      const category = $("category").value;
      QQ.store.saveSettings({ category });
      configure({ category });
    });
    const [less, more] = $("revealStepper").querySelectorAll("button");
    const setReveal = (value) => {
      if (!Number.isFinite(value)) return renderLobby();
      revealValue = Math.min(partyRoom.MAX_REVEAL_SECONDS, Math.max(partyRoom.MIN_REVEAL_SECONDS, Math.round(value)));
      configure({ revealSeconds: revealValue });
      return null;
    };
    less.addEventListener("click", () => setReveal(revealValue - 1));
    more.addEventListener("click", () => setReveal(revealValue + 1));
    $("revealSeconds").addEventListener("change", () => setReveal($("revealSeconds").value === "" ? NaN : Number($("revealSeconds").value)));
  }

  function renderModeTexts() {
    document.querySelectorAll("[data-mode-name]").forEach((node) => (node.textContent = t("party.mode." + node.dataset.modeName)));
    document.querySelectorAll("[data-mode-hint]").forEach((node) => (node.textContent = t("party.modeHint." + node.dataset.modeHint)));
    document.querySelectorAll("[data-category]").forEach((node) => (node.textContent = categoryName(node.dataset.category)));
  }

  let configuring = 0; // 送出中的設定變更：這段時間不要用舊的房間資料蓋掉剛選的值

  async function configure(change) {
    if (!room || !view || !view.isHost) return;
    configuring++;
    try {
      await room.setConfig(change);
    } catch (error) {
      toast(t(errorKey(error)));
    }
    configuring--;
    if (view && screen === "lobby") renderLobby();
  }

  // ---- 建立與加入 ----

  function takeName(input) {
    const name = QQ.store.cleanName(input.value);
    if (name) QQ.store.saveSettings({ name });
    return name;
  }

  function createRoom(event) {
    event.preventDefault();
    const options = {
      mode: createMode,
      name: takeName($("createName")),
      settings: { category: QQ.store.getSettings().category, revealSeconds: partyRoom.DEFAULT_REVEAL_SECONDS },
    };
    enter("create", () => partyRoom.create(options));
  }

  function joinRoom(event) {
    event.preventDefault();
    const code = invitedCode || $("code").value;
    if (!partyRoom.normalizeCode(code)) {
      formErrors.join = "duel.err.invalid-code";
      renderStatic();
      $("code").focus();
      return;
    }
    const name = takeName($("joinName"));
    enter("join", () => partyRoom.join({ code, name }));
  }

  // 選擇畫面：建立指定玩法的房間（建立畫面仍可以改玩法）
  function chooseMode(mode) {
    createMode = mode;
    document.querySelectorAll('input[name="createMode"]').forEach((input) => (input.checked = input.value === mode));
    formErrors.create = "";
    showScreen("create");
  }

  // 「輸入房號加入」：先問伺服器是多人房間還是雙人對決，雙人就換到 duel.html（同一個房號連結）。
  let looking = false;
  async function lookupRoom(event) {
    event.preventDefault();
    if (looking) return;
    const code = partyRoom.normalizeCode($("lookupCode").value);
    formErrors.lookup = "";
    if (!code) {
      formErrors.lookup = "duel.err.invalid-code";
      renderStatic();
      $("lookupCode").focus();
      return;
    }
    looking = true;
    $("lookupGo").disabled = true;
    renderStatic();
    let kind = null;
    try {
      kind = await partyRoom.lookup({ code });
    } catch (error) {
      formErrors.lookup = errorKey(error);
    }
    looking = false;
    $("lookupGo").disabled = false;
    if (screen !== "menu") return;
    if (kind === "duel") {
      location.href = "duel.html?room=" + code;
      return;
    }
    if (kind === "party") {
      invitedCode = code;
      formErrors.join = "";
      showScreen("join");
      return;
    }
    renderStatic();
    $("lookupCode").focus();
  }

  async function enter(form, open) {
    formErrors[form] = "";
    showBusy("party.busy." + form);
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
    room = opened;
    lastSignature = "";
    invitedCode = null;
    cheered = "";
    try {
      history.replaceState(null, "", location.pathname);
    } catch (error) {
      // file:// 可能不允許
    }
    room.subscribe(onRoomView);
  }

  // 只有表情變了的時候不必重畫整個畫面（避免一直重建名單、搶走焦點）
  let lastSignature = "";
  function onRoomView(next) {
    const signature = JSON.stringify({ ...next, reactions: null });
    if (view && !leaving && signature === lastSignature) {
      view = next;
      showReactions();
      return;
    }
    lastSignature = signature;
    onView(next);
  }

  // 表情的名字：座位用畫面上的名字，觀戰者沒填名字時顯示「觀戰者」
  function reactionName(reaction) {
    if (reaction.seat) return nameOf(reaction.seat, reaction.name);
    return !reaction.name || reaction.name === "?" || /^P\d?$/.test(reaction.name) ? t("party.react.watcher") : reaction.name;
  }

  function showReactions() {
    if (room && view) QQ.partyReactions.show(room, view, { nameOf: reactionName });
  }

  // ---- 房間狀態 → 畫面 ----

  function onView(next) {
    view = next;
    if (leaving) return;
    const { status, closedReason } = view;
    if (closedReason === "left") return;
    if (closedReason === "replaced") {
      showStopped("duel.stop.replaced", "duel.stop.replacedBody", resumeRoom);
    } else if (status === "finished") {
      showScreen("end");
      renderEnd();
    } else if (status === "closed") {
      showStopped("duel.stop.room-closed", closedReason === "host-gone" ? "party.stop.hostGone" : "party.stop.closed", null);
    } else if (status === "playing") {
      showScreen("play");
      refreshPlay();
    } else {
      showScreen("lobby");
      renderLobby();
    }
    if (!["lobby", "play"].includes(screen)) $("leaveDialog").close();
    renderLeaveBody();
    renderBanner();
    showReactions();
  }

  // ---- 大廳 ----

  const roomLink = () => new URL(`?room=${view.code}`, location.href.split(/[?#]/)[0]).href;
  const isLocal = () => location.protocol === "file:" || LOCAL_HOST.test(location.hostname);

  function ruleLines() {
    const { mode, settings } = view;
    return [
      ...[1, 2, 3, 4].map((n) => `party.rule.${mode}${n}`).filter((key) => QQ.i18n.strings.zh[key]).map((key) => t(key)),
      t("party.rule.common", { name: categoryName(settings.category), n: Math.round(settings.revealMs / 1000) }),
    ];
  }

  function memberRow(member) {
    const row = el("li", "member" + (view.mode === "team" && member.team ? " team-" + member.team : ""));
    row.append(el("span", "seat-badge", seatNumber(member.seat)));
    const main = el("span", "member-main");
    const name = el("span", "member-name", nameOf(member.seat, member.name));
    name.dataset.reactFrom = member.seat; // 表情顯示在名字旁邊
    main.append(name);
    const tags = el("span", "member-tags");
    if (member.isMe) tags.append(el("span", "you", t("duel.you")));
    if (member.seat === "p1") tags.append(el("span", "tag", t("party.hostTag")));
    if (tags.childNodes.length) main.append(tags);
    row.append(main);
    const status = el("span", "member-status", t(member.online ? "party.online" : "duel.st.offline"));
    status.dataset.online = String(member.online);
    row.append(status);
    if (view.mode === "team" && (member.isMe || view.isHost) && member.team) {
      const other = member.team === "A" ? "B" : "A";
      const button = el("button", "btn btn-small move", t("party.moveTo", { team: other }));
      button.type = "button";
      button.setAttribute("aria-label", t("party.moveLabel", { name: nameOf(member.seat, member.name), team: other }));
      button.addEventListener("click", () => run(button, () => room.setTeam(member.seat, other)));
      row.append(button);
    }
    return row;
  }

  function renderRoster() {
    const { seats, mode } = view;
    $("rosterHeading").textContent = t("party.players", { n: seats.length, max: party.MAX_PLAYERS });
    $("shuffle").hidden = !(view.isHost && mode === "team");
    if (mode !== "team") {
      const list = el("ul", "members");
      list.append(...seats.map(memberRow));
      $("roster").replaceChildren(list);
      return;
    }
    $("roster").replaceChildren(...party.TEAMS.map((team) => {
      const members = seats.filter((s) => s.team === team);
      const column = el("section", "team-col team-" + team);
      column.append(el("h3", "team-name", t("party.teamCount", { team, n: members.length })));
      const list = el("ul", "members");
      list.append(...members.map(memberRow));
      if (!members.length) list.append(el("li", "member empty", t("party.teamEmpty")));
      column.append(list);
      return column;
    }));
  }

  function lobbyNote() {
    if (view.role === "watcher") return t(view.free ? "party.note.seating" : "party.note.full");
    if (!view.isHost) return t(view.hostOnline ? "party.note.guestWait" : "party.note.hostAway");
    if (view.startBlock) return t("party.block." + view.startBlock);
    return t("party.note.canStart", { n: view.seats.length });
  }

  function renderLobby() {
    const { isHost, code } = view;
    const local = isLocal();
    $("lobbyHeading").textContent = t("party.lobby", { code });
    $("roomCode").textContent = code;
    // 只有自己一個人時打開邀請；有人進來後收起來（玩家自己點過就不再自動開關）
    if (!$("invite").dataset.manual) $("invite").open = view.seats.length < 2;
    $("qr").hidden = local;
    $("share").hidden = local;
    $("localNote").hidden = !local;
    if (!local && $("qr").dataset.link !== roomLink()) {
      $("qr").dataset.link = roomLink();
      $("qr").replaceChildren(QQ.qr.toSvg(roomLink()));
    }
    $("qr").setAttribute("aria-label", t("duel.qr", { code }));

    $("hostControls").hidden = !isHost;
    if (isHost && !configuring) {
      document.querySelectorAll('input[name="lobbyMode"]').forEach((input) => (input.checked = input.value === view.mode));
      if (document.activeElement !== $("category")) $("category").value = view.settings.category;
      revealValue = Math.round(view.settings.revealMs / 1000);
      if (document.activeElement !== $("revealSeconds")) $("revealSeconds").value = revealValue;
      const [less, more] = $("revealStepper").querySelectorAll("button");
      less.disabled = revealValue <= partyRoom.MIN_REVEAL_SECONDS;
      more.disabled = revealValue >= partyRoom.MAX_REVEAL_SECONDS;
    }
    $("rulesIcon").textContent = MODE_ICON[view.mode];
    $("rulesMode").textContent = t("party.mode." + view.mode);
    $("rulesList").replaceChildren(...ruleLines().map((line) => el("li", "", line)));
    renderRoster();
    const watching = view.watchers.map((w) => w.name);
    $("watchersLine").hidden = watching.length === 0;
    $("watchersLine").textContent = t("party.watchers", { names: watching.join("、") });

    $("lobbyNote").textContent = lobbyNote();
    $("lobbyGo").hidden = !isHost;
    $("lobbyGo").disabled = !view.canStart;
  }

  async function run(button, action) {
    button.disabled = true;
    try {
      await action();
    } catch (error) {
      toast(t(errorKey(error)));
    }
    button.disabled = false;
    if (view) onView(view);
  }

  function startGame() {
    const questions = QQ.engine.bankFor(QQ.questions || [], view.settings.category);
    if (questions.length < QQ.engine.QUESTIONS_PER_GAME) return Promise.reject({ code: "few-questions" });
    return room.start({ bank: QQ.questions, seenIds: QQ.store.getSeen() });
  }

  async function copyLink(link) {
    try {
      await navigator.clipboard.writeText(link);
      return true;
    } catch (error) {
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
        await navigator.share({ title: t("title.home"), text: t("party.shareText", { code: view.code }), url: link });
        return;
      } catch (error) {
        if (error.name === "AbortError") return;
      }
    }
    toast(t((await copyLink(link)) ? "duel.copied" : "duel.copyFailed"));
  }

  // ---- 比賽 ----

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

  const guard = () => (guardUntil = performance.now() + TAP_GUARD_MS);
  const guarded = () => performance.now() < guardUntil;

  // 現在畫面該顯示什麼：scene = count（3、2、1）、soon（下一題快出現）、ask、reveal
  function derive() {
    const { id, state, showAt, countdownEndsAt, me } = view.game;
    const time = room.serverNow();
    const key = `${id}:${state.questionIndex}`;
    if (!pending || pending.key !== key) pending = { key, option: null };
    if (state.phase === "intro") return { key, scene: "count", count: Math.max(1, Math.min(3, Math.ceil((state.deadline - time) / 1000))) };
    if (state.phase === "reveal") return { key, scene: "reveal", endsAt: countdownEndsAt };
    if (time < showAt) return { key, scene: "soon" };
    const chosen = me && me.option !== null ? me.option : pending.option;
    const late = time >= countdownEndsAt;
    let role;
    if (!me) role = "watch";
    else if (me.role === "left") role = "left";
    else if (chosen !== null) role = "sent";
    else role = late ? "timeup" : "answer";
    const limit = party.timeLimitFor(state);
    const seconds = Math.max(0, Math.ceil((countdownEndsAt - time) / 1000));
    const lastSeconds = limit <= 10000 ? 3 : 5;
    const urgent = role === "answer" && seconds > 0 && seconds <= lastSeconds;
    return { key, scene: "ask", role, chosen, endsAt: countdownEndsAt, limit, urgent };
  }

  let now = null;
  const stageOf = (d) => JSON.stringify([d.key, d.scene, d.role, d.count, d.urgent, d.chosen]);
  let shownStage = "";

  function refreshPlay() {
    if (!view || !view.game) return;
    now = derive();
    keepAwake(true);
    const scene = `${now.key}:${now.scene}`;
    const changed = lastStage !== scene;
    const isFirst = lastStage === "";
    if (changed) guard();
    renderPlay();
    renderTimer();
    shownStage = stageOf(now);
    if (!changed) return;
    lastStage = scene;
    if (now.scene === "ask") {
      if (lastQuestionKey !== now.key) {
        lastQuestionKey = now.key;
        QQ.fx.replay($("bubble"), "enter");
        window.scrollTo(0, 0);
      }
      $("question").focus({ preventScroll: true });
    } else if (now.scene === "reveal") {
      lastQuestionKey = now.key;
      const { state, me } = view.game;
      QQ.store.addSeen([state.questions[state.questionIndex].id]);
      const mine = state.turn && state.turn.answers && gameSeat() ? state.turn.answers[gameSeat()] : null;
      if (!isFirst && mine) play(mine.correct ? "correct" : "wrong");
      void me;
    }
  }

  function requiredCount(state) {
    return Object.keys(state.players).filter((seat) => {
      const p = state.players[seat];
      return state.mode === "survival" ? p.out === undefined : !p.left;
    });
  }

  function renderPlay() {
    const { state, me, result, info } = view.game;
    const survival = state.mode === "survival";
    const showQuestion = now.scene === "ask" || now.scene === "reveal";
    $("number").textContent = survival ? t("party.numberOpen", { n: info.number }) : t("duel.number", { n: info.number, total: state.questions.length });

    // 身分提示
    $("watchBanner").hidden = Boolean(me);
    // 入座了卻不在這一局（房主按開始的同時才入座）：這一局觀戰，下一局一起玩
    $("watchBanner").textContent = t(view.seat && !view.inGame ? "party.watchingSeated" : "party.watching");
    const ghost = me && (me.role === "ghost" || me.role === "left");
    $("ghostBanner").hidden = !ghost;
    $("ghostBanner").textContent = me && me.role === "left" ? t("party.youLeft") : t("party.youGhost");

    renderHud(state, me, result);
    const shrink = survival && info.limitMs < QQ.engine.TIME_LIMIT_MS;
    $("limitTag").hidden = !shrink;
    $("limitTag").textContent = t("party.limit", { n: info.limitMs / 1000 });

    $("curtain").hidden = showQuestion;
    $("board").hidden = !showQuestion;
    $("dock").hidden = !showQuestion;
    $("clock").hidden = now.scene !== "ask";
    $("dock").dataset.scene = now.scene;
    if (showQuestion) {
      renderQuestion(state);
      renderDock(state, me, result);
    } else {
      $("question").textContent = "";
      optionButtons.forEach(({ text }) => (text.textContent = ""));
      $("curtain").dataset.scene = now.scene;
      if (now.scene === "count") {
        if ($("curtainBig").textContent !== String(now.count)) QQ.fx.replay($("curtainBig"), "beat");
        $("curtainBig").textContent = now.count;
        $("curtainSmall").textContent = t("duel.count");
      } else {
        $("curtainBig").textContent = $("number").textContent;
        $("curtainSmall").textContent = shrink ? t("party.limit", { n: info.limitMs / 1000 }) : "";
      }
    }
    say(liveText(state, result));
    QQ.partyReactions.decorate(); // 公布答案的排行重畫了，表情掛回去
  }

  function rankOf(result, seat) {
    const entry = result.standings.find((s) => s.seat === seat);
    return entry ? entry.rank : null;
  }

  function renderHud(state, me, result) {
    const survival = state.mode === "survival";
    let left = "";
    let right = "";
    if (survival) {
      const alive = requiredCount(state).length;
      left = t("party.alive", { n: alive, total: Object.keys(state.players).length });
      right = me ? t("party.role." + me.role) : t("party.role.watch");
    } else if (state.mode === "team" && result.teams) {
      left = t("party.teamAvg", { team: "A", n: result.teams.A.averageRounded });
      right = t("party.teamAvg", { team: "B", n: result.teams.B.averageRounded });
    } else if (me) {
      left = t("party.myScore", { n: state.players[me.seat].score });
      right = t("party.rank", { n: rankOf(result, me.seat), total: result.standings.length });
    } else {
      const top = result.standings[0];
      left = t("party.leader", { name: playerName(top.seat, state), n: top.score });
    }
    $("hudLeft").textContent = left;
    $("hudRight").textContent = right;
    $("hudRight").dataset.role = me ? me.role : "watch";
  }

  function renderQuestion(state) {
    const { id, options } = state.questions[state.questionIndex];
    const question = bank.get(id);
    $("category2").textContent = question ? t("cat." + question.category) : "";
    $("question").textContent = question ? pick(question.question) : t("duel.noQuestion");
    $("question").dataset.long = String($("question").textContent.length > LONG_QUESTION);
    const answers = (state.turn && state.turn.answers) || {};
    options.forEach((answerIndex, index) => {
      const label = question && question.answers[answerIndex] ? pick(question.answers[answerIndex]) : "";
      const { button, badge, text, status } = optionButtons[index];
      const pickers = Object.keys(answers).filter((seat) => answers[seat].option === index);
      let look = "";
      const note = [];
      if (now.scene === "reveal") {
        look = answerIndex === 0 ? "correct" : pickers.includes(gameSeat()) ? "wrong" : "rest";
        if (pickers.includes(gameSeat())) note.push(el("span", "chip mine", t("duel.you")));
        if (pickers.length) note.push(el("span", "", t("party.pickCount", { n: pickers.length })));
        if (answerIndex === 0) note.push(el("span", "", t("game.correct")));
      } else if (now.chosen === index) {
        look = "chosen";
        note.push(t("duel.pick"));
      } else if (now.role !== "answer") {
        look = "locked";
      }
      button.dataset.state = look;
      button.setAttribute("aria-disabled", String(now.role !== "answer"));
      text.textContent = label;
      badge.replaceChildren(look === "correct" ? icon("check") : look === "wrong" ? icon("cross") : String(index + 1));
      status.replaceChildren(...note);
    });
  }

  function statusText(state) {
    const required = requiredCount(state);
    // 房間直接看各人的作答紀錄算出的已作答座位（只有人數，不含選項），不必等房主寫回狀態
    const answered = Math.max(required.length - view.game.info.pending.length, (view.game.answered || []).length);
    const progress = t("party.answered", { n: answered, total: required.length });
    const lead = {
      answer: "party.say.answer",
      sent: "party.say.sent",
      timeup: "duel.say.timeup",
      watch: "party.say.watch",
      left: "party.say.left",
    }[now.role];
    const me = view.game.me;
    const ghostNote = me && me.role === "ghost" && now.role === "answer" ? t("party.say.ghost") : t(lead);
    return `${ghostNote}・${progress}`;
  }

  function renderDock(state, me, result) {
    const revealing = now.scene === "reveal";
    $("status").hidden = revealing;
    $("reveal").hidden = !revealing;
    if (!revealing) {
      $("status").textContent = statusText(state);
      return;
    }
    renderRound(state, me, result);
  }

  // 公布答案：這一題的結果（自己、淘汰名單或得分排行）
  function renderRound(state, me, result) {
    const index = state.questionIndex;
    const answers = (state.turn && state.turn.answers) || {};
    const lines = [];
    const mySeat = gameSeat();
    const mine = mySeat ? answers[mySeat] : null;
    if (state.mode === "survival") {
      const out = Object.keys(state.players).filter((seat) => state.players[seat].out === index && !state.players[seat].left);
      const left = Object.keys(state.players).filter((seat) => state.players[seat].out === index && state.players[seat].left);
      if (me && me.role !== "left") {
        const wasAlive = state.players[mySeat].out === undefined || state.players[mySeat].out === index;
        const key = !wasAlive ? (mine && mine.correct ? "party.res.ghostRight" : "party.res.ghost")
          : mine && mine.correct ? "party.res.survived" : mine ? "party.res.outWrong" : "party.res.outNone";
        lines.push(el("p", "round-me", t(key, { n: index + 1 })));
      }
      lines.push(el("p", "round-out", out.length ? t("party.res.eliminated", { names: out.map((s) => who(s, state)).join("、") }) : t("party.res.noneOut")));
      if (left.length) lines.push(el("p", "round-out", t("party.res.leftNames", { names: left.map((s) => who(s, state)).join("、") })));
    } else {
      if (me && mine) lines.push(el("p", "round-me", mine.correct ? t("party.res.points", { n: mine.points }) : t("duel.res.wrong")));
      else if (me && me.role !== "left") lines.push(el("p", "round-me", t("duel.res.none")));
      // 排行只列前 3 名，自己不在前 3 名時再加自己那一行，小手機才不會蓋住選項。
      const shown = result.standings.filter((entry, i) => i < 3 || entry.seat === mySeat);
      const board = el("ol", "mini-board");
      board.append(...shown.map((entry) => {
        const answerOf = answers[entry.seat];
        const row = el("li", "mini-row" + (entry.seat === mySeat ? " mine" : "") + (entry.team ? " team-" + entry.team : ""));
        row.dataset.reactFrom = entry.seat;
        row.dataset.reactGame = "1";
        row.append(
          el("span", "mini-rank", entry.rank),
          el("span", "mini-name", who(entry.seat, state)),
          el("span", "mini-gain", answerOf && answerOf.points ? `+${answerOf.points}` : ""),
          el("span", "mini-score", entry.score)
        );
        return row;
      }));
      lines.push(board);
    }
    $("roundBox").replaceChildren(...lines);
    const decided = view.game.info.decided;
    $("decided").hidden = !(decided && state.mode === "survival");
    if (decided && state.mode === "survival") {
      $("decided").textContent = state.wipeout ? t("party.wipeout") : t("party.winnerIs", { name: who(state.winner, state) });
      $("decided").dataset.tone = state.wipeout ? "wipeout" : state.winner === mySeat ? "win" : "other";
    }
  }

  function renderTimer() {
    const time = room.serverNow();
    const seconds = now.endsAt ? Math.max(0, Math.ceil((now.endsAt - time) / 1000)) : null;
    if (now.scene === "ask") {
      const left = Math.max(0, Math.min(1, (now.endsAt - time) / now.limit));
      $("clockTrack").style.setProperty("--left", now.role === "answer" || now.role === "watch" || now.role === "sent" ? left : 0);
      $("clockText").textContent = t("party.seconds", { n: seconds });
      $("clock").dataset.low = String(now.urgent);
      if (now.urgent && seconds !== lastSecond) tickSound();
      lastSecond = now.urgent ? seconds : null;
    } else if (now.scene === "reveal") {
      const decided = view.game.info.decided || view.game.state.played >= view.game.state.questions.length && view.game.state.mode !== "survival";
      $("nextNote").textContent = t(decided ? "party.next.end" : "party.next.auto", { n: seconds });
    }
  }

  function say(text) {
    if ($("live").textContent !== text) $("live").textContent = text;
  }

  function liveText(state, result) {
    if (now.scene === "count") return t("duel.count");
    if (now.scene === "soon") return "";
    if (now.scene === "ask") return statusText(state);
    const question = bank.get(state.questions[state.questionIndex].id);
    const parts = [];
    if (question) parts.push(t("game.answerIs", { answer: pick(question.answers[0]) }));
    parts.push($("roundBox").textContent);
    if (!$("decided").hidden) parts.push($("decided").textContent);
    void result;
    return parts.join(". ");
  }

  async function answer(index) {
    if (guarded() || !now || now.role !== "answer" || !room) return;
    const mine = pending;
    mine.option = index;
    refreshPlay();
    let failure = null;
    try {
      if (!(await room.answer(index))) failure = "duel.actionLate";
    } catch (error) {
      failure = errorKey(error);
    }
    if (!failure) return;
    if (pending === mine) {
      mine.option = null;
      toast(t(failure));
      if (screen === "play") refreshPlay();
    }
  }

  document.addEventListener("keydown", (event) => {
    if (screen !== "play" || $("leaveDialog").open || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
    if (/^[1-4]$/.test(event.key)) answer(Number(event.key) - 1);
  });

  // ---- 結算 ----

  // 結算標題：[外觀, 標題, 副標]。外觀依自己這一局的戰績（房間算好的 game.record）：win / lose / draw / wipeout / aborted；
  // 沒參加這一局的人（觀戰、結算後才坐進空位的人）用中性的外觀。
  const TONES = { win: "win", loss: "lose", draw: "draw", wipeout: "wipeout" };

  // 名字清單：「Amy、Ben」／"Amy and Ben"
  function listNames(names) {
    if (QQ.i18n.getLang() !== "en") return names.join("、");
    try {
      return new Intl.ListFormat(QQ.i18n.htmlLang(), { type: "conjunction" }).format(names);
    } catch (e) {
      return names.join("、");
    }
  }

  // 名次：「第 3 名」／"3rd place"
  function placeText(n) {
    if (QQ.i18n.getLang() !== "en") return t("party.end.place", { n });
    const suffix = { one: "st", two: "nd", few: "rd", other: "th" }[new Intl.PluralRules("en", { type: "ordinal" }).select(n)];
    return t("party.end.place", { n: n + suffix });
  }

  // 標題由 party.verdict 決定（計分混戰同分第一名時，不在並列第一的玩家看到自己的名次，外觀和戰績一致）。
  function verdict(result, state) {
    const ending = party.verdict(state, gameSeat(), room ? room.uid : undefined);
    const tone = ending.outcome ? TONES[ending.outcome] : "draw";
    const teamSub = () => t("party.end.teamSub", { a: result.teams.A.averageRounded, b: result.teams.B.averageRounded });
    const tiedSub = () => t("party.end.tiedTop", { names: listNames(ending.top.map((seat) => who(seat, state))) });
    switch (ending.title) {
      case "aborted": return ["aborted", t("party.end.aborted"), t("party.end.abortedSub")];
      case "noGame": return ["aborted", t("party.end.noGame"), t("party.end.noGameSub")];
      case "wipeout": return [tone, t("party.end.wipeout"), t("party.end.wipeoutSub", { n: result.questionsPlayed })];
      case "teamDraw": return [tone, t("party.end.teamDraw"), teamSub()];
      case "teamWin": return [tone, t("party.end.teamWin", { team: result.winnerTeam }), teamSub()];
      case "draw": return [tone, t("party.end.draw"), tiedSub()];
      case "place": return [tone, placeText(ending.rank), tiedSub()];
    }
    const title = ending.title === "youWin" ? t("party.end.youWin") : t("party.winnerIs", { name: playerName(result.winner, state) });
    const sub = result.mode === "survival" ? t("party.end.survivalSub", { n: result.questionsPlayed }) : t("party.end.scoredSub");
    return [tone, title, sub];
  }

  function cell(tag, className, text) {
    const node = el(tag, className, text);
    if (tag === "th") node.scope = "col";
    return node;
  }

  function renderStandings(result, state) {
    const survival = result.mode === "survival";
    const head = el("tr");
    head.append(cell("th", "rank", t("party.end.rank")), cell("th", "who", t("party.end.player")));
    if (survival) head.append(cell("th", "", t("party.end.survived")), cell("th", "", t("party.end.ghost")));
    else head.append(cell("th", "", t("party.end.score")), cell("th", "", t("party.end.correct")));
    $("standHead").replaceChildren(head);
    $("standBody").replaceChildren(...result.standings.map((entry) => {
      const row = el("tr", (entry.seat === gameSeat() ? "mine" : "") + (entry.team ? " team-" + entry.team : ""));
      const rank = el("td", "rank", entry.rank);
      const name = el("td", "who");
      name.dataset.reactFrom = entry.seat;
      name.dataset.reactGame = "1";
      const line = el("span", "stand-name", who(entry.seat, state));
      name.append(line);
      const notes = [];
      if (entry.team) notes.push(t("party.teamShort", { team: entry.team }));
      if (survival && entry.winner) notes.push(t("party.end.winnerTag"));
      if (survival && entry.eliminatedAt) notes.push(t("party.end.outAt", { n: entry.eliminatedAt }));
      if (entry.left) notes.push(t("party.end.left"));
      if (notes.length) name.append(el("span", "stand-note", notes.join("・")));
      row.append(rank, name);
      if (survival) row.append(el("td", "", entry.questionsSurvived), el("td", "", entry.ghostCorrect));
      else row.append(el("td", "", entry.score), el("td", "", entry.correctCount));
      return row;
    }));
    const teams = $("teamScores");
    teams.hidden = !result.teams;
    if (result.teams) {
      teams.replaceChildren(...party.TEAMS.map((team) => {
        const box = el("div", "team-score team-" + team + (result.winnerTeam === team ? " won" : ""));
        const info = result.teams[team];
        box.append(
          el("p", "team-name", t("party.teamShort", { team })),
          el("p", "team-average", info.averageRounded),
          el("p", "team-detail", t("party.end.teamDetail", { total: info.total, n: info.members.length }))
        );
        return box;
      }));
    }
  }

  function againState() {
    if (view.closedReason) {
      return { action: "new", note: t(view.closedReason === "host-gone" ? "party.again.hostGone" : "party.again.closed") };
    }
    if (view.isHost) return { action: view.connected ? "lobby" : "wait", note: t("party.again.host") };
    return { action: "wait", note: t(view.role === "watcher" ? "party.again.watcher" : "party.again.guest") };
  }

  function renderEnd() {
    const { result, state, key, record } = view.game;
    const [outcome, title, sub] = verdict(result, state);
    $("verdict").dataset.outcome = outcome;
    $("verdictTitle").textContent = title;
    $("verdictSub").textContent = sub;
    renderStandings(result, state);
    const { action, note } = againState();
    $("againNote").textContent = note;
    $("again").hidden = action === "wait";
    $("again").dataset.action = action;
    $("again").textContent = t(action === "new" ? "duel.newRoom" : "party.again");
    if (cheered !== key) {
      cheered = key;
      // 正常結束才記；觀戰、結算後才入座、中止、0 題的局 record 是 null。
      // 同一局（房號:第幾局:開始時間）只記一次，重新整理或重畫也不會重記。
      if (record) QQ.store.recordParty({ key, ...record });
      if (record) {
        if (outcome === "win") {
          QQ.ui.playStinger("win");
          requestAnimationFrame(() => QQ.fx.confetti());
        } else if (outcome === "lose") {
          QQ.ui.playStinger("lose");
        }
      }
    }
  }

  // ---- 斷線提示 ----

  function renderBanner() {
    const inRoom = Boolean(view) && !view.closedReason && ["lobby", "play", "end"].includes(screen);
    let text = "";
    if (inRoom && !view.connected) text = t("party.net.self");
    else if (inRoom && view.syncTrouble) text = t("party.net.sync");
    else if (inRoom && !view.isHost && !view.hostOnline) text = t("party.net.host");
    $("banner").hidden = !text;
    if ($("bannerText").textContent !== text) $("bannerText").textContent = text;
  }

  // ---- 離開 ----

  function renderLeaveBody() {
    let key = "party.leaveLobby";
    if (view && view.role === "watcher") key = "party.leaveWatch";
    else if (view && view.status === "playing") key = view.isHost ? "party.leaveHostPlaying" : "party.leavePlaying";
    else if (view && view.isHost) key = "party.leaveHost";
    $("leaveBody").textContent = t(key);
  }

  async function leaveRoom() {
    leaving = true;
    showBusy("party.busy.leave");
    renderBanner();
    if (room) await room.leave();
    leaving = false;
    room = null;
    view = null;
    lastSignature = "";
    QQ.partyReactions.reset();
  }

  $("back").addEventListener("click", (event) => {
    if (screen === "menu" || screen === "busy" || screen === "stopped") return;
    event.preventDefault();
    if (screen === "create" || screen === "join") {
      showScreen("menu");
    } else if (screen === "end") {
      leaveRoom().then(() => showScreen("menu"));
    } else {
      renderLeaveBody();
      $("leaveDialog").showModal();
    }
  });
  $("leaveNo").addEventListener("click", () => $("leaveDialog").close());
  $("leaveYes").addEventListener("click", async () => {
    $("leaveDialog").close();
    await leaveRoom();
    showScreen("menu");
  });
  $("endLeave").addEventListener("click", async () => {
    await leaveRoom();
    showScreen("menu");
  });

  // ---- 按鈕 ----

  document.querySelectorAll("[data-create]").forEach((button) => button.addEventListener("click", () => chooseMode(button.dataset.create)));
  $("lookupForm").addEventListener("submit", lookupRoom);
  $("createForm").addEventListener("submit", createRoom);
  $("joinForm").addEventListener("submit", joinRoom);
  $("otherCode").addEventListener("click", () => {
    $("code").value = "";
    invitedCode = null;
    formErrors.join = "";
    renderStatic();
    $("code").focus();
  });
  $("share").addEventListener("click", share);
  $("invite").querySelector("summary").addEventListener("click", () => ($("invite").dataset.manual = "1"));
  $("shuffle").addEventListener("click", () => run($("shuffle"), () => room.shuffleTeams()));
  $("lobbyGo").addEventListener("click", () => run($("lobbyGo"), startGame));
  $("again").addEventListener("click", async () => {
    const { action } = $("again").dataset;
    if (action === "new") {
      await leaveRoom();
      showScreen("create");
    } else if (action === "lobby") {
      run($("again"), () => room.backToLobby());
    }
  });
  $("stoppedRetry").addEventListener("click", () => stopped.retry());
  $("stoppedMenu").addEventListener("click", () => showScreen("menu"));

  QQ.i18n.onChange(() => {
    renderStatic();
    if (view && ["lobby", "play", "end"].includes(screen)) {
      lastStage = lastStage ? lastStage : "";
      onView(view);
    }
  });

  setInterval(() => {
    if (screen === "play" && view && view.game) {
      const latest = derive();
      if (stageOf(latest) !== shownStage) refreshPlay();
      else {
        now = latest;
        renderTimer();
      }
    }
    if (view && ["lobby", "play", "end"].includes(screen)) renderBanner();
  }, TICK_MS);

  // ---- 開啟頁面：先試著回到原本的房間 ----

  // 回傳 true：離開原本的房間、加入新的；false：留在原本的房間。
  function askSwitch(current) {
    const hosting = current.view().isHost;
    $("switchTitle").textContent = t("party.switch.title");
    $("switchBody").textContent = t(hosting ? "party.switch.host" : "party.switch.guest", { code: current.code });
    $("switchNo").textContent = t("party.switch.stay");
    $("switchYes").textContent = t("party.switch.go");
    return new Promise((resolve) => {
      const dialog = $("switchDialog");
      const done = (answer) => {
        $("switchNo").onclick = $("switchYes").onclick = dialog.oncancel = null;
        if (dialog.open) dialog.close();
        resolve(answer);
      };
      $("switchNo").onclick = () => done(false);
      $("switchYes").onclick = () => done(true);
      dialog.oncancel = (event) => {
        event.preventDefault();
        done(false);
      };
      dialog.showModal();
      $("switchNo").focus();
    });
  }

  async function resumeRoom() {
    if (!partyRoom.isConfigured()) {
      showStopped("online.heading", "party.err.not-configured", null);
      return;
    }
    showBusy("party.busy.resume");
    let resumed;
    try {
      resumed = await partyRoom.resume();
    } catch (error) {
      showStopped("duel.stop.failed", errorKey(error), resumeRoom);
      return;
    }
    if (resumed && invitedCode && resumed.code !== invitedCode) {
      // 開了別的房間的連結：先問，不要默默離開（房主離開會關掉整個房間）
      if (await askSwitch(resumed)) {
        await resumed.leave();
        resumed = null;
      } else {
        invitedCode = null;
      }
    }
    if (resumed) openRoom(resumed);
    else showScreen(invitedCode || formErrors.join ? "join" : "menu");
  }

  const linkCode = new URLSearchParams(location.search).get("room");
  if (linkCode !== null) {
    invitedCode = partyRoom.normalizeCode(linkCode);
    if (!invitedCode) {
      $("code").value = linkCode.slice(0, 9);
      formErrors.join = "duel.err.invalid-code";
    }
  }
  const settings = QQ.store.getSettings();
  $("createName").value = $("joinName").value = settings.name;
  buildModes();
  renderModeTexts();
  resumeRoom();
})();
