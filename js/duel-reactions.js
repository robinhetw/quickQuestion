/* 對戰表情：公布答案與結算時可以傳，顯示在傳送者的分數旁邊約 2 秒。 */
(function () {
  "use strict";
  const QQ = window.QQ;
  const { el } = QQ.ui;
  const { t } = QQ.i18n;
  const { $, rivalOf, playerName, errorKey, toast } = QQ.duelCommon;

  const EMOJI = ["👍", "😂", "😱", "😭", "🔥", "👏"]; // 順序就是傳送的編號
  const SHOW_MS = 2000;
  const COOLDOWN_MS = 1000; // 與安全規則相同：每人每秒最多一個
  const STALE_MS = 5000; // 斷線回來時不補播太久以前的

  const enabled = QQ.store.getSettings().reactions !== false;
  let room = null;
  let view = null;
  let lastAt = 0; // 對手最後一個表情的時間
  let coolingTimer = 0;
  const hideTimers = {};
  const buttons = [];

  document.querySelectorAll("[data-reactions]").forEach((row) => {
    EMOJI.forEach((emoji, index) => {
      const button = el("button", "react", emoji);
      button.type = "button";
      button.addEventListener("mousedown", (event) => event.preventDefault()); // 焦點留在「下一題」，Enter 仍可用
      button.addEventListener("click", () => send(index));
      row.append(button);
      buttons.push({ button, index });
    });
  });

  function renderLabels() {
    buttons.forEach(({ button, index }) => button.setAttribute("aria-label", t("duel.react." + index)));
  }

  // 對戰與結算畫面各有一組位置，同時更新，切換畫面時不會中斷。
  function pop(seat, index) {
    document.querySelectorAll(`[data-pop="${seat}"]`).forEach((node) => {
      node.textContent = EMOJI[index];
      node.classList.remove("show");
      void node.offsetWidth; // 重新觸發動畫
      node.classList.add("show");
    });
    clearTimeout(hideTimers[seat]);
    hideTimers[seat] = setTimeout(() => clear(seat), SHOW_MS);
  }

  function clear(seat) {
    clearTimeout(hideTimers[seat]);
    document.querySelectorAll(`[data-pop="${seat}"]`).forEach((node) => {
      node.classList.remove("show");
      node.textContent = "";
    });
    if (view && seat !== view.seat) $("reactLive").textContent = "";
  }

  function cool(on) {
    clearTimeout(coolingTimer);
    buttons.forEach(({ button }) => button.setAttribute("aria-disabled", String(on)));
    if (on) coolingTimer = setTimeout(() => cool(false), COOLDOWN_MS);
  }

  async function send(index) {
    if (!room || buttons[0].button.getAttribute("aria-disabled") === "true") return;
    cool(true);
    pop(view.seat, index); // 自己的馬上顯示，不等伺服器
    try {
      await room.react(index);
    } catch (error) {
      if (view) toast(t(errorKey(error)));
    }
  }

  function show(nextRoom, nextView) {
    const isNewRoom = room !== nextRoom;
    room = nextRoom;
    view = nextView;
    const { opponent, closedReason } = view;
    const canSend = enabled && !closedReason && Boolean(opponent) && !opponent.left;
    document.querySelectorAll("[data-reactions]").forEach((row) => (row.hidden = !canSend));
    if (!enabled) return;

    const seat = rivalOf(view.seat);
    const latest = view.reactions && view.reactions[seat];
    if (!latest || latest.at <= lastAt) return;
    lastAt = latest.at;
    // 剛進房間（包含重新整理）時，房間裡留著的是以前的表情。
    if (isNewRoom || !EMOJI[latest.emoji] || room.serverNow() - latest.at > STALE_MS) return;
    pop(seat, latest.emoji);
    $("reactLive").textContent = `${playerName(view, seat)}: ${t("duel.react." + latest.emoji)}`;
  }

  function reset() {
    ["p1", "p2"].forEach(clear);
    cool(false);
    room = null;
    view = null;
    lastAt = 0;
  }

  QQ.i18n.onChange(renderLabels);
  renderLabels();
  cool(false);
  QQ.duelReactions = { show, reset };
})();
