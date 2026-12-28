/* 多人表情：大廳、公布答案、結算時可以傳（題目作答中不行），玩家（含幽靈）與觀戰者都能傳。
   顯示在畫面上那份名單（大廳座位、公布答案的排行、結算成績）裡傳送者名字旁邊約 2 秒；
   觀戰者、或名字不在畫面上的人，改在表情按鈕下面的一行小條顯示「名字 表情」，最新的在前面，最多 3 個；
   這一行在按鈕列出現時就先留好高度，表情進出不會讓按鈕移動，也不會蓋住題目和選項。
   讀螢幕的播報有節流：同一個人 3 秒內只念一次，而且每 1.5 秒最多念一則（念最新的）。
   設定裡關掉「對戰表情」時不顯示按鈕，也不顯示別人的表情（和雙人對決一樣）。 */
(function () {
  "use strict";
  const QQ = window.QQ;
  const { el } = QQ.ui;
  const { t } = QQ.i18n;
  const { $, errorKey, toast } = QQ.duelCommon;

  const EMOJI = ["👍", "😂", "😱", "😭", "🔥", "👏"]; // 順序就是傳送的編號（和雙人對決相同）
  const SHOW_MS = 2000;
  const COOLDOWN_MS = 1000; // 規則：每人 800 毫秒最多一個
  const ANIMATION_MS = 350; // 畫面重畫時，已經彈出來的表情不再重播動畫
  const STRIP_MAX = 3;
  const LIVE_GAP_MS = 1500; // 播報：每則之間至少隔這麼久
  const LIVE_REPEAT_MS = 3000; // 播報：同一個人在這段時間內不重複念

  const enabled = QQ.store.getSettings().reactions !== false;
  let room = null;
  let view = null;
  let nameOf = (reaction) => reaction.name;
  const lastAt = new Map(); // 傳送者 → 最後一個表情的時間（同一個不重播）
  const active = new Map(); // 傳送者 → { reaction, started, timer }：正在顯示的
  const buttons = [];
  let coolingTimer = 0;
  let cooling = false;
  const slot = $("reactSlot"); // 包住下方小條、留好高度的那一行，跟著畫面上的按鈕列移動
  const liveSaid = new Map(); // 傳送者 → 最後一次播報的時間
  let livePending = null;
  let liveTimer = 0;
  let liveLast = -Infinity;
  document.body.classList.toggle("party-react-on", enabled);

  document.querySelectorAll("[data-party-reactions]").forEach((row) => {
    EMOJI.forEach((emoji, index) => {
      const button = el("button", "react", emoji);
      button.type = "button";
      button.addEventListener("mousedown", (event) => event.preventDefault());
      button.addEventListener("click", () => send(index));
      row.append(button);
      buttons.push({ button, index });
    });
  });

  function renderLabels() {
    buttons.forEach(({ button, index }) => button.setAttribute("aria-label", t("duel.react." + index)));
  }

  function cool(on) {
    clearTimeout(coolingTimer);
    cooling = on;
    buttons.forEach(({ button }) => button.setAttribute("aria-disabled", String(on)));
    if (on) coolingTimer = setTimeout(() => cool(false), COOLDOWN_MS);
  }

  async function send(index) {
    if (!room || !view || !view.canReact || cooling) return;
    cool(true);
    try {
      await room.react(index); // 自己的表情由房間馬上放進 view.reactions
    } catch (error) {
      if (view) toast(t(errorKey(error)));
    }
  }

  const allowed = () => enabled && Boolean(view) && view.canReact && !view.closedReason;

  // 畫面上（沒有被隱藏）的名字位置。比賽的名單（公布答案、結算）只認這一局的那位玩家，座位換了人就不算。
  function anchorFor(reaction) {
    if (!reaction.seat) return null;
    const nodes = document.querySelectorAll(`[data-react-from="${reaction.seat}"]`);
    for (const node of nodes) {
      if (node.closest("[hidden]")) continue;
      if (node.dataset.reactGame && !reaction.player) continue;
      return node;
    }
    return null;
  }

  // 把正在顯示的表情掛回名字旁邊（畫面重畫後也要呼叫），其餘的放到下方小條。
  function decorate() {
    document.querySelectorAll(".party-pop").forEach((node) => node.remove());
    const strip = $("reactStrip");
    const loose = [];
    const time = performance.now();
    for (const [, item] of active) {
      const anchor = anchorFor(item.reaction);
      if (!anchor) {
        loose.push(item);
        continue;
      }
      const pop = el("span", "party-pop" + (time - item.started > ANIMATION_MS ? " settled" : ""), EMOJI[item.reaction.emoji]);
      pop.setAttribute("aria-hidden", "true");
      anchor.append(pop);
    }
    const shown = loose.sort((a, b) => b.started - a.started).slice(0, STRIP_MAX);
    strip.replaceChildren(...shown.map((item) => {
      const chip = el("span", "strip-chip" + (time - item.started > ANIMATION_MS ? " settled" : ""));
      chip.append(el("span", "strip-name", nameOf(item.reaction)), el("span", "strip-emoji", EMOJI[item.reaction.emoji]));
      return chip;
    }));
    strip.hidden = shown.length === 0;
    placeSlot();
  }

  // 小條那一行放在畫面上看得到的按鈕列正下方；沒有按鈕列（作答中、設定關掉）就整行收起來。
  function placeSlot() {
    const row = [...document.querySelectorAll("[data-party-reactions]")].find((node) => !node.hidden && !node.closest("[hidden]"));
    if (row && row.nextElementSibling !== slot) row.after(slot);
    slot.hidden = !row;
  }

  function clearAll() {
    for (const [, item] of active) clearTimeout(item.timer);
    active.clear();
    decorate();
  }

  function activate(reaction) {
    const previous = active.get(reaction.from);
    if (previous) clearTimeout(previous.timer);
    const item = { reaction, started: performance.now(), timer: 0 };
    item.timer = setTimeout(() => {
      if (active.get(reaction.from) === item) active.delete(reaction.from);
      decorate();
    }, SHOW_MS);
    active.set(reaction.from, item);
    if (!reaction.isMe) announce(reaction);
  }

  function announce(reaction) {
    const now = performance.now();
    if (now - (liveSaid.get(reaction.from) ?? -Infinity) < LIVE_REPEAT_MS) return;
    livePending = { from: reaction.from, text: `${nameOf(reaction)}: ${t("duel.react." + reaction.emoji)}` };
    if (liveTimer) return;
    const wait = liveLast + LIVE_GAP_MS - now;
    if (wait <= 0) flushLive();
    else liveTimer = setTimeout(flushLive, wait);
  }

  function flushLive() {
    liveTimer = 0;
    if (!livePending) return;
    liveLast = performance.now();
    liveSaid.set(livePending.from, liveLast);
    $("reactLive").textContent = livePending.text;
    livePending = null;
  }

  // 每次房間狀態更新（以及畫面重畫後）呼叫。options.nameOf(reaction)：顯示用的名字。
  function show(nextRoom, nextView, options = {}) {
    if (room !== nextRoom) reset();
    room = nextRoom;
    view = nextView;
    if (options.nameOf) nameOf = options.nameOf;
    const can = allowed();
    document.querySelectorAll("[data-party-reactions]").forEach((row) => (row.hidden = !can));
    for (const reaction of view.reactions || []) {
      if (reaction.at <= (lastAt.get(reaction.from) || 0)) continue;
      lastAt.set(reaction.from, reaction.at);
      if (can) activate(reaction);
    }
    if (!can && active.size) clearAll();
    else decorate();
  }

  function reset() {
    for (const [, item] of active) clearTimeout(item.timer);
    active.clear();
    lastAt.clear();
    cool(false);
    room = null;
    view = null;
    $("reactStrip").replaceChildren();
    $("reactStrip").hidden = true;
    slot.hidden = true;
    clearTimeout(liveTimer);
    liveTimer = 0;
    livePending = null;
    liveSaid.clear();
    liveLast = -Infinity;
    $("reactLive").textContent = "";
  }

  QQ.i18n.onChange(renderLabels);
  renderLabels();
  cool(false);
  QQ.partyReactions = { show, decorate, reset, enabled };
})();
