// 雙人房間：房號、準備、斷線重連、裁判。畫面只跟這支溝通，不必知道 Firebase。
//
// 房主（p1）的手機當裁判：依序把雙方操作交給 QQ.duel.reduce，再把結果寫回房間。
// 房客（p2）只能寫自己的座位、準備、連線狀態與操作（由 database.rules.json 強制）。
// 房主消失時沒有人能當裁判，因此規則允許房客在房主確實離線 30 秒後寫入 claim（宣告獲勝），
// 寫入後房主就不能再改這一局。雙方看到 claim 都會算成「房主斷線落敗」。
//
// 資料配置（rooms/{房號}）：
//   touchedAt            房主在線時會定期更新；超過 ROOM_TTL_MS 沒更新就算過期，房號可被重用
//   config               { mode, settings, version? }，開房時決定；version 是房主網頁的版本
//   seats/{p1|p2}        { uid, name, version? }，version 只有房客寫
//   presence/{p1|p2}     { session, online, seen, left? }，seen 是伺服器時間
//   ready/{p1|p2}        準備要玩的局數（1、2…），所以再來一局時不用歸零
//   game                 { id: 第幾局, state: duel 狀態的 JSON 字串 }
//   events/{題號-操作}   房客的操作，at 是伺服器時間；用卡是 {題號}-card-{卡片}
//   claim                { game, at }
//   reactions/{p1|p2}    { emoji: 0–5, at }，只留最後一個
(function (root) {
  "use strict";

  const isNode = typeof module !== "undefined" && module.exports;
  const duel = isNode ? require("./duel.js") : root.QQ.duel;
  const store = isNode ? require("./store.js") : root.QQ.store;

  // 以下幾個時間與 database.rules.json 內的數字必須一致：ROOM_TTL_MS、RETURN_MS、BEAT_MS。
  const ROOM_TTL_MS = 60 * 60 * 1000;
  const RETURN_MS = 30000; // 斷線後可以回來的時間
  const BEAT_MS = 5000; // 每隔多久回報一次「我還在」
  const STALE_MS = 12000; // 這麼久沒回報就先顯示為斷線
  const GONE_MARGIN_MS = 300; // 兩邊時鐘估計的誤差

  const LEAD_MS = 400; // 題目寫入後，兩邊約好同時顯示的緩衝
  const START_DELAY_MS = 3000; // 房主按開始到第一題，可用來倒數 3、2、1
  const TICK_SLACK_MS = 150; // 截止後稍等，讓已送達伺服器的操作先到裁判手上
  const TIMEOUT_MS = 10000;
  const LEAVE_TIMEOUT_MS = 3000;
  const CODE_ATTEMPTS = 5;
  const MAX_NAME_LENGTH = 12;
  const STORAGE_KEY = "qq.room";

  const TIMESTAMP = { ".sv": "timestamp" }; // Firebase 會換成伺服器時間
  const MODES = ["sync", "buzz"];
  // 與 database.rules.json 一致（新增分類時，Firebase console 的安全規則也要允許，否則建立房間會被拒絕）
  const CATEGORIES = ["all", "taiwan", "general", "science", "geography", "history", "animals"];
  const REACTION_COUNT = 6;
  const REACTION_INTERVAL_MS = 1000; // 規則放寬到 800，容許網路快慢不一
  const PRESS_WINDOW_MS = 1500; // 碰到選項到放開送出，最多可以往前算多久
  const EVENT_TYPES = ["answer", "buzz", "pass", "card", "ready"];
  const PHASES = ["intro", "question", "buzzed", "steal", "reveal", "finished"];

  // code：not-configured、offline、invalid-code、room-not-found、room-full、room-expired、
  //       not-ready、version-mismatch、closed、denied（安全規則拒絕，多半是規則還沒發布）、unavailable
  class RoomError extends Error {
    constructor(code, cause) {
      super(`room: ${code}`);
      this.name = "RoomError";
      this.code = code;
      if (cause) this.cause = cause;
    }
  }

  const isDenied = (error) => error instanceof RoomError && error.code === "denied";
  const otherSeat = (seat) => (seat === "p1" ? "p2" : "p1");
  // 同一題可以用好幾張不同的卡，所以每種卡各有自己的位置，不會互相蓋掉。
  const eventKey = ({ questionIndex, type, card }) => `${questionIndex}-${type === "card" ? `card-${card}` : type}`;
  const roomPath = (code) => `rooms/${code}`;

  // ---- 輸入整理 ----

  // 清理規則與個人設定相同（store.cleanName）。安全規則另以字串長度 12 為上限，而一個 emoji 的長度
  // 至少是 2，所以 emoji 太多時再從尾端整個拿掉，不切一半。
  function cleanName(value, fallback) {
    let name = "";
    for (const unit of graphemes(store.cleanName(value))) {
      if (name.length + unit.length > MAX_NAME_LENGTH) break;
      name += unit;
    }
    return name.trim() || fallback;
  }

  function graphemes(text) {
    if (typeof Intl === "undefined" || !Intl.Segmenter) return Array.from(text);
    return Array.from(new Intl.Segmenter().segment(text), ({ segment }) => segment);
  }

  function cleanSeconds(value, min, max, fallback) {
    return Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;
  }

  function cleanSettings(settings) {
    const { answerSeconds, revealSeconds, cards, category } = settings || {};
    return {
      answerSeconds: cleanSeconds(answerSeconds, 5, 60, 15),
      revealSeconds: cleanSeconds(revealSeconds, 3, 30, 10),
      cards: cards !== false,
      category: cleanCategory(category),
    };
  }

  const cleanCategory = (category) => (CATEGORIES.includes(category) ? category : "all");

  // js/version.js 沒載入時視為沒有版本，也就是舊網頁。
  function pageVersion() {
    const version = root.QQ && root.QQ.version;
    return typeof version === "string" && version.length >= 1 && version.length <= 16 ? version : undefined;
  }

  // 比較兩邊的版本：相同回傳 null，否則回傳較舊的座位；看不出來時是 "unknown"。
  function olderSeat(versions) {
    const { p1, p2 } = versions;
    if (p1 === p2) return null;
    if (p1 === undefined) return "p1";
    if (p2 === undefined) return "p2";
    if (![p1, p2].every((version) => /^[0-9]+$/.test(version)) || Number(p1) === Number(p2)) return "unknown";
    return Number(p1) < Number(p2) ? "p1" : "p2";
  }

  // 接受全形數字與空白；不是 6 位數回傳 null。
  function normalizeCode(value) {
    const code = String(value ?? "").normalize("NFKC").replace(/[\s-]/g, "");
    return /^[1-9][0-9]{5}$/.test(code) ? code : null;
  }

  function randomCode() {
    const range = 900000;
    const limit = Math.floor(2 ** 32 / range) * range; // 超過的重抽，避免機率不均
    const buffer = new Uint32Array(1);
    do root.crypto.getRandomValues(buffer);
    while (buffer[0] >= limit);
    return String(100000 + (buffer[0] % range));
  }

  function randomId() {
    return Array.from(root.crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, "0")).join("");
  }

  // 狀態來自另一支手機，形狀不對就不要交給規則與畫面。
  function parseState(text) {
    try {
      const state = JSON.parse(text);
      const question = (q) =>
        typeof q.id === "string" && q.options.length > 0 && q.options.every(Number.isInteger) && q.removable.every(Number.isInteger);
      const valid =
        PHASES.includes(state.phase) && MODES.includes(state.mode) && state.questions.every(question) &&
        Number.isInteger(state.questionIndex) && state.questionIndex >= 0 && state.questionIndex < state.questions.length &&
        ["p1", "p2"].every((p) => Number.isFinite(state.players[p].score)) &&
        Number.isFinite(state.settings.answerSeconds) && Array.isArray(state.history || []) &&
        (state.phase === "finished" || Number.isFinite(state.deadline)) &&
        (!["question", "buzzed", "steal"].includes(state.phase) || Number.isFinite(state.turn.startedAt));
      if (valid) duel.summary(state); // 紀錄格式不對時會在這裡拋錯，不會等到結算畫面
      return valid ? state : null;
    } catch (e) {
      return null;
    }
  }

  // ---- 記住目前房號，重新整理後可以回來 ----

  const browserStorage = {
    get() {
      try {
        return root.localStorage.getItem(STORAGE_KEY);
      } catch (e) {
        return null;
      }
    },
    set(code) {
      try {
        if (code) root.localStorage.setItem(STORAGE_KEY, code);
        else root.localStorage.removeItem(STORAGE_KEY);
      } catch (e) {
        // 不能儲存時只是無法自動回房，仍可手動輸入房號。
      }
    },
  };

  function withTimeout(backend, promise, ms = TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
      const timer = backend.setTimeout(() => reject(new RoomError("offline")), ms);
      promise.then(resolve, reject).finally(() => backend.clearTimeout(timer));
    });
  }

  // ---- 開房、加入、回房 ----

  function environment(options) {
    return {
      backend: options.backend || createFirebaseBackend(root.QQ.firebaseConfig),
      storage: options.storage || browserStorage,
    };
  }

  const onlinePresence = (session) => ({ session, online: true, seen: TIMESTAMP });

  const seatOf = (room, uid) => ["p1", "p2"].find((seat) => room.seats[seat] && room.seats[seat].uid === uid) || null;

  // 自己是成員時回傳座位，否則 null（規則也不讓外人讀）。
  async function findMySeat(backend, code, uid) {
    try {
      const room = await withTimeout(backend, backend.get(roomPath(code)));
      return room && room.seats ? seatOf(room, uid) : null;
    } catch (error) {
      if (isDenied(error)) return null;
      throw error;
    }
  }

  async function create(options = {}) {
    if (!MODES.includes(options.mode)) throw new TypeError("room: mode must be sync or buzz");
    const { backend, storage } = environment(options);
    const { uid } = await backend.connect();

    // 沒有伺服器幫忙清理，所以開新房前先刪掉自己上次留下的房間。
    // 只刪自己當房主（p1）的房間：上次若是房客，那間房是別人的，只要忘掉房號（openRoom 會換成新房號）。
    // 讀不到（離線、逾時、被拒）時寧可不刪，反正房間會過期。
    const previous = normalizeCode(storage.get());
    if (previous) {
      const seat = await findMySeat(backend, previous, uid).catch(() => null);
      if (seat === "p1") await withTimeout(backend, backend.set(roomPath(previous), null)).catch(() => {});
      else storage.set(null);
    }

    const tab = randomId();
    const version = pageVersion();
    const room = {
      touchedAt: TIMESTAMP,
      config: { mode: options.mode, settings: cleanSettings(options.settings), ...(version && { version }) },
      seats: { p1: { uid, name: cleanName(options.name, "P1") } },
      presence: { p1: onlinePresence(`${tab}.0`) },
    };
    for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt++) {
      const code = (options.randomCode || randomCode)();
      try {
        await withTimeout(backend, backend.set(roomPath(code), room));
      } catch (error) {
        if (isDenied(error)) continue; // 房號使用中，換一個
        throw error;
      }
      return openRoom({ backend, storage, uid, code, seat: "p1", tab });
    }
    throw new RoomError("denied");
  }

  async function join(options = {}) {
    const code = normalizeCode(options.code);
    if (!code) throw new RoomError("invalid-code");
    const { backend, storage } = environment(options);
    const { uid } = await backend.connect();
    const tab = randomId();
    const version = pageVersion();

    const mySeat = await findMySeat(backend, code, uid);
    if (mySeat) return openRoom({ backend, storage, uid, code, seat: mySeat, tab });

    let touchedAt;
    try {
      touchedAt = await withTimeout(backend, backend.get(`${roomPath(code)}/touchedAt`));
    } catch (error) {
      throw isDenied(error) ? new RoomError("room-full") : error;
    }
    if (touchedAt === null) throw new RoomError("room-not-found");
    if (touchedAt < backend.serverNow() - ROOM_TTL_MS) {
      await withTimeout(backend, backend.set(roomPath(code), null)).catch(() => {});
      throw new RoomError("room-expired");
    }

    try {
      await withTimeout(backend, backend.update(roomPath(code), {
        "seats/p2": { uid, name: cleanName(options.name, "P2"), ...(version && { version }) },
        "presence/p2": onlinePresence(`${tab}.0`),
        "ready/p2": null,
      }));
    } catch (error) {
      throw isDenied(error) ? new RoomError("room-full") : error;
    }
    return openRoom({ backend, storage, uid, code, seat: "p2", tab });
  }

  // 重新整理後回到原本的座位；沒有房間可回時回傳 null。
  async function resume(options = {}) {
    const storage = options.storage || browserStorage;
    const code = normalizeCode(storage.get());
    if (!code) return null;
    const { backend } = environment(options);
    const { uid } = await backend.connect();
    const seat = await findMySeat(backend, code, uid);
    if (!seat) {
      storage.set(null);
      return null;
    }
    return openRoom({ backend, storage, uid, code, seat, tab: randomId() });
  }

  // ---- 房間 ----

  async function openRoom({ backend, storage, uid, code, seat, tab }) {
    const isHost = seat === "p1";
    const rival = otherSeat(seat);
    const path = roomPath(code);
    const at = (child) => `${path}/${child}`;
    const myVersion = pageVersion();

    let raw = null; // 伺服器上的房間
    let game = null; // { id, state }；房主以自己這份為準，房客取自 raw
    let connected = false;
    let live = false; // 已連線且伺服器已確認我在座位上
    let liveSince = 0;
    let connection = 0; // 第幾次連上，避免舊連線的「斷線通知」蓋掉新的
    let starting = false;
    let leaving = false;
    let claimedAt = -Infinity;
    let closedReason = null;
    let handled = new Set(); // 房主已處理過的房客操作
    let shown = { key: null, at: 0 }; // 本題在這支手機上可以開始作答（搶答）的時間
    let opened = false;
    let openedAt = 0;
    let myReaction = null;
    let beatTimer = null;
    let wakeTimer = null;
    let lastEmitted = "";
    const listeners = new Set();
    const unsubscribers = [];
    let settleOpening = null;

    const now = () => backend.serverNow();
    const hasClaim = (id) => Boolean(raw && raw.claim && raw.claim.game === id);
    const isPlaying = () => Boolean(game) && game.state.phase !== "finished";
    const nextGameId = () => (raw && raw.game ? raw.game.id : 0) + 1;
    const forfeited = (state, player) => duel.reduce(state, { type: "forfeit", player, now: now() });

    // ---- 對手是否還在 ----

    // 斷線通知可能很晚才到（手機直接沒訊號），所以同時看最後一次回報的時間。
    function rivalPresence() {
      const seated = raw && raw.seats[rival];
      const presence = raw && raw.presence && raw.presence[rival];
      if (!seated || !presence) return null;
      const online = presence.online && now() < presence.seen + STALE_MS;
      const silentSince = presence.online ? presence.seen + BEAT_MS : presence.seen;
      // 自己剛回來時不能馬上判對手出局：很可能是兩人一起斷線。
      const returnBy = Math.max(silentSince, liveSince) + RETURN_MS;
      return {
        online,
        left: Boolean(presence.left),
        returnBy,
        staleAt: presence.seen + STALE_MS,
        gone: Boolean(presence.left) || now() >= returnBy + GONE_MARGIN_MS,
      };
    }

    // ---- 裁判（只有房主）----

    function saveGame(extra = {}) {
      const write = { game: { id: game.id, state: JSON.stringify(game.state) }, ...extra };
      return backend.update(path, write);
    }

    // 房客的操作依伺服器收到的先後處理；處理過的再送一次也不會有影響。
    function applyGuestEvents(state) {
      const pending = Object.entries(raw.events || {})
        .filter(([key, event]) => event.game === game.id && EVENT_TYPES.includes(event.type) && !handled.has(`${key}@${event.at}`))
        .sort((a, b) => a[1].at - b[1].at);
      for (const [key, event] of pending) {
        handled.add(`${key}@${event.at}`);
        const { type, questionIndex, elapsedMs, option, card, at: arrivedAt } = event;
        state = duel.reduce(state, { type, questionIndex, elapsedMs, option, card, player: "p2", now: arrivedAt });
      }
      return state;
    }

    function referee() {
      if (!live || starting) return;
      if (raw.game && (!game || raw.game.id > game.id)) {
        const state = parseState(raw.game.state);
        if (state) {
          game = { id: raw.game.id, state };
          handled = new Set();
        }
      }
      const guest = rivalPresence();
      if (!game) {
        // 還沒開始就離開太久的房客，把座位讓出來。
        if (guest && guest.gone) backend.update(path, { "seats/p2": null, "presence/p2": null, "ready/p2": null }).catch(() => {});
        return;
      }
      if (!isPlaying()) return;
      if (hasClaim(game.id)) {
        game = { ...game, state: forfeited(game.state, "p1") }; // 規則已不准再寫入，只更新自己的畫面
        return;
      }
      let state = applyGuestEvents(game.state);
      if (state.phase !== "finished" && now() >= state.deadline + TICK_SLACK_MS) {
        state = duel.reduce(state, { type: "tick", now: now() });
      }
      if (state.phase !== "finished" && guest && guest.gone) state = forfeited(state, "p2");
      if (state !== game.state) commit(state);
    }

    function commit(state) {
      game = { ...game, state };
      saveGame().catch(() => {}); // 被拒絕代表房客已宣告獲勝，下一次快照會帶來 claim
    }

    // ---- 房客 ----

    function followHost() {
      if (!raw.game) {
        game = null;
        return;
      }
      const state = parseState(raw.game.state);
      if (!state) return; // 保留上一個正常的狀態
      const claimed = hasClaim(raw.game.id);
      game = { id: raw.game.id, state: claimed ? forfeited(state, "p1") : state };
      const host = rivalPresence();
      if (live && isPlaying() && host && host.gone && now() >= claimedAt + 1000) {
        claimedAt = now();
        backend.set(at("claim"), { game: game.id, at: TIMESTAMP }).catch(() => {}); // 被拒絕代表房主剛回來
      }
    }

    // ---- 主迴圈 ----

    function pump() {
      if (closedReason || leaving || !raw) return;
      if (isHost) referee();
      else followHost();
      noteQuestion();
      scheduleWake();
      emit();
    }

    function scheduleWake() {
      backend.clearTimeout(wakeTimer);
      const times = [];
      if (isHost && live && isPlaying()) times.push(game.state.deadline + TICK_SLACK_MS);
      const other = rivalPresence();
      if (live && other) times.push(other.staleAt, other.returnBy + GONE_MARGIN_MS);
      if (game && isPlaying() && now() < showAt()) times.push(showAt());
      if (game && isPlaying() && now() < opensAt()) times.push(opensAt());
      const upcoming = times.filter((time) => time > now());
      if (upcoming.length) wakeTimer = backend.setTimeout(pump, Math.min(...upcoming) - now());
    }

    // ---- 題目時間 ----

    const isAnswering = () => Boolean(game && game.state.turn && ["question", "buzzed", "steal"].includes(game.state.phase));
    const showAt = () => (isAnswering() ? game.state.turn.startedAt + LEAD_MS : 0);
    // 搶答時題目先出現，倒數完才開放；兩邊用同一個時間點。
    const opensAt = () => (isAnswering() ? showAt() + (game.state.mode === "buzz" ? duel.BUZZ_COUNTDOWN_MS : 0) : 0);

    function noteQuestion() {
      if (!isAnswering()) return;
      const key = `${game.id}:${game.state.questionIndex}`;
      if (shown.key === key) return;
      // 重新整理後不能重新計時；否則以題目真正到達這支手機的時間為準。
      shown = { key, at: opened ? Math.max(opensAt(), now()) : opensAt() };
    }

    function elapsedMs() {
      return isAnswering() ? Math.max(0, Math.round(now() - shown.at)) : 0;
    }

    function countdownEndsAt() {
      const { state } = game;
      if (state.phase === "finished") return null;
      if (state.phase === "buzzed" || state.phase === "steal") return state.deadline - duel.GRACE_MS;
      if (state.phase !== "question") return state.deadline;
      const extra = state.turn[seat] && state.turn[seat].cards && state.turn[seat].cards.time ? duel.EXTRA_TIME_MS : 0;
      const limit = state.settings.answerSeconds * 1000 + extra;
      return Math.min(shown.at + limit, opensAt() - LEAD_MS + limit + duel.GRACE_MS);
    }

    // ---- 版本 ----

    const storedVersion = (who) => (who === "p1" ? raw.config.version : raw.seats.p2 && raw.seats.p2.version);

    // 對手還沒入座或版本相同時是 null。沒有版本的一邊是舊網頁。
    function versionMismatch() {
      if (!raw.seats[rival]) return null;
      const theirs = storedVersion(rival);
      const older = olderSeat({ [seat]: myVersion, [rival]: theirs });
      return older && { older, mine: myVersion || null, theirs: theirs || null };
    }

    // 重新整理後可能已換成新版網頁，要更新房間裡的紀錄，對方才知道版本已經一致。
    function publishVersion() {
      if (!myVersion || storedVersion(seat) === myVersion) return;
      backend.set(at(isHost ? "config/version" : "seats/p2/version"), myVersion).catch(() => {});
    }

    // ---- 表情 ----

    const canReact = () => Boolean(game) && (game.state.phase === "reveal" || game.state.phase === "finished");

    // 作答時不顯示，開啟房間前的舊表情也不重播。
    function reactions() {
      if (!canReact()) return {};
      const shownReactions = {};
      if (myReaction) shownReactions[seat] = { ...myReaction };
      const theirs = raw.reactions && raw.reactions[rival];
      if (theirs && theirs.at >= openedAt) shownReactions[rival] = { emoji: theirs.emoji, at: theirs.at };
      return shownReactions;
    }

    // ---- 給畫面的資料 ----

    function view() {
      const status = closedReason ? "closed" : !game ? "lobby" : isPlaying() ? "playing" : "finished";
      const other = rivalPresence();
      const isReady = (who) => Boolean(raw.ready && raw.ready[who] === nextGameId());
      const playerView = (who, online) =>
        raw.seats[who] ? { name: cleanName(raw.seats[who].name, who.toUpperCase()), online, ready: isReady(who) } : null;
      const players = { [seat]: playerView(seat, live), [rival]: playerView(rival, Boolean(other && other.online)) };
      const answering = isAnswering();
      const mismatch = versionMismatch();
      return {
        code,
        seat,
        isHost,
        status,
        closedReason,
        connected: live,
        mode: raw.config.mode,
        settings: { ...raw.config.settings, category: cleanCategory(raw.config.settings.category) },
        versionMismatch: mismatch,
        reactions: reactions(),
        players,
        opponent: other && {
          online: other.online,
          left: other.left,
          gone: other.gone,
          returnBy: live && !other.online && !other.left ? other.returnBy : null,
        },
        canStart: isHost && live && !closedReason && !isPlaying() && !mismatch && Boolean(other && other.online) && isReady(rival),
        game: game && {
          id: game.id,
          state: game.state,
          showAt: answering ? showAt() : null,
          opensAt: answering ? opensAt() : null,
          countdownEndsAt: countdownEndsAt(),
          summary: duel.summary(game.state),
        },
      };
    }

    function emit() {
      if (!opened) return;
      const current = view();
      const text = JSON.stringify(current);
      if (text === lastEmitted) return; // 只有「我還在」的更新不必重畫
      lastEmitted = text;
      for (const listener of listeners) {
        try {
          listener(current);
        } catch (error) {
          root.setTimeout(() => { throw error; }); // 畫面出錯不能讓裁判停下來
        }
      }
    }

    // ---- 連線 ----

    // 每次連上都用新的 session。規則規定離線通知的 session 要相符，
    // 所以舊連線遲到的通知不會把新連線標成離線。
    async function goLive() {
      const attempt = ++connection;
      const session = `${tab}.${attempt}`;
      const presence = at(`presence/${seat}`);
      try {
        await backend.set(presence, onlinePresence(session));
        await backend.onDisconnectSet(presence, { session, online: false, seen: TIMESTAMP });
      } catch (error) {
        return; // 下一次回報時再試；座位若已不在，快照會關閉房間
      }
      if (attempt !== connection || !connected || closedReason || leaving) return;
      // 寫入已確認，代表重新訂閱的最新房間資料也已收到，裁判可以繼續。
      live = true;
      liveSince = now();
      pump();
      finishOpening();
    }

    function onConnection(isConnected) {
      connected = isConnected;
      if (isConnected) {
        goLive();
      } else {
        live = false;
        pump();
      }
    }

    function beat() {
      beatTimer = backend.setTimeout(beat, BEAT_MS);
      if (!connected) return;
      if (!live) {
        goLive();
        return;
      }
      backend.set(at(`presence/${seat}`), onlinePresence(`${tab}.${connection}`)).catch(() => {});
      if (isHost && raw.touchedAt < now() - ROOM_TTL_MS / 4) backend.set(at("touchedAt"), TIMESTAMP).catch(() => {});
      pump();
    }

    function onSnapshot(value) {
      if (closedReason || leaving) return;
      if (!value || !value.config || !value.seats || !value.seats[seat] || value.seats[seat].uid !== uid) {
        close("room-closed"); // 房間被刪除，或座位已讓出
        return;
      }
      raw = value;
      const mine = raw.presence && raw.presence[seat];
      // 同一人在另一個分頁開了同一間房：以新的為準，避免兩個裁判。
      if (live && mine && mine.online && !mine.session.startsWith(`${tab}.`)) {
        close("replaced");
        return;
      }
      pump();
      finishOpening();
    }

    function finishOpening() {
      if (!settleOpening || !raw || !live) return;
      opened = true;
      openedAt = now();
      settleOpening.resolve();
      settleOpening = null;
      publishVersion(); // 會立刻觸發新的快照，所以放在開啟完成之後
      emit();
    }

    function close(reason) {
      if (closedReason) return;
      closedReason = reason;
      live = false;
      backend.clearTimeout(beatTimer);
      backend.clearTimeout(wakeTimer);
      for (const unsubscribe of unsubscribers) unsubscribe();
      if (reason !== "replaced" && reason !== "offline") storage.set(null);
      if (settleOpening) {
        settleOpening.reject(new RoomError(reason === "offline" ? "offline" : "closed"));
        settleOpening = null;
      } else if (raw) {
        emit();
      }
      listeners.clear();
    }

    // ---- 公開操作 ----

    function assertLive() {
      if (closedReason || leaving) throw new RoomError("closed");
      if (!live) throw new RoomError("offline");
    }

    async function setReady(ready) {
      assertLive();
      if (isPlaying()) return;
      // 對方可能是不會檢查版本的舊網頁，所以房客這邊也要擋。
      if (ready && versionMismatch()) throw new RoomError("version-mismatch");
      await withTimeout(backend, backend.set(at(`ready/${seat}`), ready ? nextGameId() : null));
    }

    // 第一局與再來一局都用這個；對手要先準備好。bank 是已依 view().settings.category 過濾的題庫。
    async function start({ bank, seenIds, rng } = {}) {
      assertLive();
      if (versionMismatch()) throw new RoomError("version-mismatch");
      if (starting || !view().canStart) throw new RoomError("not-ready");
      const id = nextGameId();
      const { mode, settings } = raw.config;
      const state = duel.create({ mode, bank, seenIds, settings, rng, now: now() + START_DELAY_MS });
      starting = true; // 等伺服器確認才開始當裁判
      try {
        const write = { game: { id, state: JSON.stringify(state) }, events: null, "ready/p1": id };
        await withTimeout(backend, backend.update(path, write));
      } catch (error) {
        throw isDenied(error) ? new RoomError("not-ready") : error;
      } finally {
        starting = false;
      }
      if (!game || game.id < id) {
        game = { id, state };
        handled = new Set();
      }
      pump();
    }

    // 同步對戰以碰到選項的時間計分。搶答不適用，否則倒數時先按住就會變成 0 毫秒。
    function answeredMs(type, pressedMs) {
      const sentMs = elapsedMs();
      if (type !== "answer" || game.state.mode !== "sync" || !Number.isFinite(pressedMs)) return sentMs;
      const pressed = Math.round(pressedMs);
      return pressed >= 0 && pressed <= sentMs && pressed >= sentMs - PRESS_WINDOW_MS ? pressed : sentMs;
    }

    // 送出自己的操作：{ type, option?, card?, pressedMs? }。題號與經過時間由這裡填。
    // 不合法或太晚（例如已作答、題目還沒顯示）時回傳 false。
    async function send({ type, option, card, pressedMs }) {
      assertLive();
      if (!game || !EVENT_TYPES.includes(type)) return false;
      if (isAnswering() && now() < opensAt()) return false;
      const event = { type, questionIndex: game.state.questionIndex, elapsedMs: answeredMs(type, pressedMs) };
      if (type === "answer") event.option = option;
      if (type === "card") event.card = card;

      const state = duel.reduce(game.state, { ...event, player: seat, now: now() });
      if (state === game.state) return false;
      if (isHost) {
        commit(state);
        pump();
        return true;
      }
      try {
        const write = { ...event, game: game.id, at: TIMESTAMP };
        await withTimeout(backend, backend.set(at(`events/${eventKey(event)}`), write));
        return true;
      } catch (error) {
        if (isDenied(error)) return false;
        throw error;
      }
    }

    // 傳表情。不是公布答案或結算、太頻繁、編號不對時回傳 false。
    async function react(index) {
      assertLive();
      const previous = myReaction;
      if (!Number.isInteger(index) || index < 0 || index >= REACTION_COUNT || !canReact()) return false;
      if (previous && now() < previous.at + REACTION_INTERVAL_MS) return false;
      const mine = { emoji: index, at: now() };
      myReaction = mine;
      emit();
      try {
        await withTimeout(backend, backend.set(at(`reactions/${seat}`), { emoji: index, at: TIMESTAMP }));
        return true;
      } catch (error) {
        if (myReaction === mine) myReaction = previous;
        emit();
        if (isDenied(error)) return false;
        throw error;
      }
    }

    // 對戰中離開＝認輸。不會拋錯；離線時對手會在 30 秒後獲勝。
    async function leave() {
      if (closedReason || leaving) return;
      const wasPlaying = isPlaying();
      const other = rivalPresence();
      leaving = true;
      const left = { session: `${tab}.${connection}`, online: false, seen: TIMESTAMP, left: true };
      const presence = `presence/${seat}`;
      try {
        // 先取消斷線通知，否則它會蓋掉 left。
        await withTimeout(backend, backend.cancelOnDisconnect(at(presence)), LEAVE_TIMEOUT_MS);
        let write;
        if (isHost && wasPlaying) {
          game = { ...game, state: forfeited(game.state, "p1") };
          write = saveGame({ [presence]: left }); // 留著房間讓房客看到結果，由房客離開時刪除
        } else if (isHost || (other && other.left)) {
          write = backend.set(path, null);
        } else if (!game) {
          write = backend.update(path, { "seats/p2": null, "presence/p2": null, "ready/p2": null });
        } else {
          write = backend.set(at(presence), left);
        }
        await withTimeout(backend, write, LEAVE_TIMEOUT_MS);
      } catch (error) {
        // 清理失敗沒關係：房間會過期，對手也會因為收不到回報而獲勝。
      }
      close("left");
    }

    const opening = new Promise((resolve, reject) => { settleOpening = { resolve, reject }; });
    storage.set(code);
    unsubscribers.push(backend.watch(path, onSnapshot, () => close("room-closed")));
    unsubscribers.push(backend.onConnection(onConnection));
    beatTimer = backend.setTimeout(beat, BEAT_MS);
    const openingTimer = backend.setTimeout(() => { if (settleOpening) close("offline"); }, TIMEOUT_MS);
    try {
      await opening;
    } finally {
      backend.clearTimeout(openingTimer);
    }

    return {
      code,
      seat,
      isHost,
      view,
      subscribe(listener) {
        listeners.add(listener);
        listener(view());
        return () => listeners.delete(listener);
      },
      setReady,
      start,
      send,
      react,
      leave,
      elapsedMs,
      serverNow: now,
    };
  }

  // ---- Firebase（只有真的連線時才下載 SDK）----

  const SDK_BASE = "https://www.gstatic.com/firebasejs/12.19.0/";
  const SDK_FILES = [ // integrity：檔案內容若被更動，瀏覽器會拒絕執行
    ["firebase-app-compat.js", "sha384-aUtWR1iCiOCHS8pn1nKNXMZm3I/eDrV63IXWXgE+mHHqJfYTWYV+jGk0sCXz57+U"],
    ["firebase-auth-compat.js", "sha384-ZRqyA8Xkw0A6FmVya9A0Werzt9yjKKAp2TCzqVJjHK1O3oyb0z9jMxpkWPVoFtUm"],
    ["firebase-database-compat.js", "sha384-LXlcKfZa4dKRGTde8HcsjmxloF7wRHDvUWCV/UFqEsccZaCsOue3gUiDYzknmbW+"],
  ];
  let sdkLoading = null;

  function loadScript([file, integrity]) {
    return new Promise((resolve, reject) => {
      const script = root.document.createElement("script");
      script.src = SDK_BASE + file;
      script.integrity = integrity;
      script.crossOrigin = "anonymous";
      script.onload = resolve;
      script.onerror = () => {
        script.remove();
        reject(new RoomError("offline"));
      };
      root.document.head.appendChild(script);
    });
  }

  function loadSdk() {
    if (!sdkLoading) {
      sdkLoading = SDK_FILES.reduce((done, file) => done.then(() => loadScript(file)), Promise.resolve());
      sdkLoading.catch(() => { sdkLoading = null; }); // 下次可以重試
    }
    return sdkLoading;
  }

  function toRoomError(error) {
    if (error instanceof RoomError) return error;
    const text = `${error && error.code} ${error && error.message}`;
    if (/permission.denied/i.test(text)) return new RoomError("denied", error);
    if (/api.key|configuration-not-found|operation-not-allowed|admin-restricted|database url/i.test(text)) {
      return new RoomError("not-configured", error);
    }
    if (/network|offline|timeout/i.test(text)) return new RoomError("offline", error);
    return new RoomError("unavailable", error);
  }

  const isConfigured = (config = root.QQ.firebaseConfig) => Boolean(config && config.apiKey && config.databaseURL);

  function createFirebaseBackend(config) {
    let database = null;
    let offset = 0;
    const attempt = (run) => new Promise((resolve) => resolve(run())).catch((error) => { throw toRoomError(error); });

    const backend = {
      setTimeout: (run, ms) => root.setTimeout(run, ms),
      clearTimeout: (timer) => root.clearTimeout(timer),
      serverNow: () => Date.now() + offset,

      connect: () => attempt(async () => {
        if (!isConfigured(config)) throw new RoomError("not-configured");
        await withTimeout(backend, loadSdk());
        const { firebase } = root;
        const app = firebase.apps.length ? firebase.app() : firebase.initializeApp(config);
        const { user } = await withTimeout(backend, app.auth().signInAnonymously()); // 已登入過會沿用同一個 uid
        database = app.database();
        database.ref(".info/serverTimeOffset").on("value", (snapshot) => { offset = snapshot.val() || 0; });
        let stop = null;
        await withTimeout(backend, new Promise((resolve) => {
          stop = backend.onConnection((isConnected) => { if (isConnected) resolve(); });
        })).finally(() => stop());
        return { uid: user.uid };
      }),

      get: (path) => attempt(async () => (await database.ref(path).get()).val()),
      set: (path, value) => attempt(() => database.ref(path).set(value)),
      update: (path, values) => attempt(() => database.ref(path).update(values)),
      onDisconnectSet: (path, value) => attempt(() => database.ref(path).onDisconnect().set(value)),
      cancelOnDisconnect: (path) => attempt(() => database.ref(path).onDisconnect().cancel()),

      watch(path, onValue, onError) {
        const ref = database.ref(path);
        const handler = ref.on("value", (snapshot) => onValue(snapshot.val()), (error) => onError(toRoomError(error)));
        return () => ref.off("value", handler);
      },
      onConnection(listener) {
        const ref = database.ref(".info/connected");
        const handler = ref.on("value", (snapshot) => listener(snapshot.val() === true));
        return () => ref.off("value", handler);
      },
    };
    return backend;
  }

  // ---- 假伺服器：測試與本機畫面開發用，行為比照 Firebase ----

  const splitPath = (path) => path.split("/").filter(Boolean);
  const getAt = (tree, path) => splitPath(path).reduce((node, key) => (node && node[key] !== undefined ? node[key] : null), tree);
  const copy = (value) => (value === undefined ? null : JSON.parse(JSON.stringify(value)));

  // 回傳新的樹；和 Firebase 一樣丟掉 null 與空物件，並填入伺服器時間。
  function writeAt(tree, path, value, time) {
    const clean = (node) => {
      if (node === null || typeof node !== "object") return node;
      if (node[".sv"] === "timestamp") return time;
      const entries = Object.entries(node).map(([k, v]) => [k, clean(v)]).filter(([, v]) => v !== null && v !== undefined);
      return entries.length ? Object.fromEntries(entries) : null;
    };
    const next = copy(tree) || {};
    const keys = splitPath(path);
    let node = next;
    for (const key of keys.slice(0, -1)) node = node[key] = node[key] && typeof node[key] === "object" ? node[key] : {};
    node[keys[keys.length - 1]] = copy(value);
    return clean(next) || {};
  }

  // 沒有指定 authorize 時的簡化權限，讓「客滿」「房號重複」在本機開發時也會發生。
  // 完整規則在 database.rules.json，測試會套用那一份。
  function basicAccess({ uid, type, path, paths, before, now }) {
    const roomOf = (target) => getAt(before, splitPath(target).slice(0, 2).join("/"));
    const isMember = (room) => Boolean(room && room.seats && seatOf(room, uid));
    if (type === "read") {
      const room = roomOf(path);
      return isMember(room) || (path.endsWith("/touchedAt") && !(room && room.seats.p2));
    }
    return paths.every((target) => {
      const room = roomOf(target);
      return !room || isMember(room) || room.touchedAt < now - ROOM_TTL_MS || (!room.seats.p2 && splitPath(target).length > 2);
    });
  }

  // options：
  //   latencyMs  單程延遲
  //   timers     { now, setTimeout, clearTimeout }，測試可換成模擬時鐘
  //   authorize  ({ uid, type:"read"|"write", path, paths, before, after, now }) => boolean，預設為 basicAccess
  //   store      { load, save }，可換成跨分頁共用的儲存；外部變更後呼叫 server.refresh()
  function createFakeServer(options = {}) {
    const latencyMs = options.latencyMs ?? 40;
    const timers = options.timers || { now: () => Date.now(), setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (t) => clearTimeout(t) };
    const authorize = options.authorize || basicAccess;
    let memory = {};
    const store = options.store || { load: () => memory, save: (tree) => { memory = tree; } };
    const refreshers = new Set();
    const refresh = () => refreshers.forEach((run) => run());

    function commit(uid, base, values) {
      const now = timers.now();
      const before = store.load();
      const paths = Object.keys(values).map((child) => (child ? `${base}/${child}` : base));
      const after = Object.entries(values).reduce(
        (tree, [child, value]) => writeAt(tree, child ? `${base}/${child}` : base, value, now), before);
      if (!authorize({ uid, type: "write", paths, before, after, now })) return false;
      store.save(after);
      refresh();
      return true;
    }

    const canRead = (uid, path) =>
      authorize({ uid, type: "read", path, before: store.load(), after: store.load(), now: timers.now() });

    // uid 相同代表同一支手機；重新整理＝ kill() 舊的，再用同一個 uid 建新的。
    function client(uid) {
      let connected = true;
      let epoch = 0;
      let dead = false;
      let waiting = []; // 斷線期間等重新連線的請求
      const pending = new Set(); // 已在本機生效、伺服器尚未確認的寫入
      const watchers = new Set();
      const connectionListeners = new Set();
      const onDisconnect = new Map();

      const deliver = (watcher) => {
        if (!watcher.synced) return;
        const root = [...pending].reduce(
          (tree, { base, values }) => Object.entries(values).reduce(
            (t, [child, value]) => writeAt(t, child ? `${base}/${child}` : base, value, timers.now()), tree),
          writeAt({}, watcher.path, watcher.value, 0));
        const value = getAt(root, watcher.path);
        const text = JSON.stringify(value);
        if (text === watcher.last) return;
        watcher.last = text;
        watcher.onValue(copy(value));
      };

      function pull(watcher) {
        const allowed = canRead(uid, watcher.path);
        const value = allowed ? copy(getAt(store.load(), watcher.path)) : null;
        const sentIn = epoch;
        timers.setTimeout(() => {
          if (sentIn !== epoch || dead || !watchers.has(watcher)) return;
          if (!allowed) {
            watchers.delete(watcher);
            watcher.onError(new RoomError("denied"));
            return;
          }
          watcher.value = value;
          watcher.synced = true;
          deliver(watcher);
        }, latencyMs);
      }

      const refreshAll = () => { if (connected && !dead) watchers.forEach(pull); };
      refreshers.add(refreshAll);

      function request(run) {
        return new Promise((resolve, reject) => {
          const attempt = () => {
            if (dead) return;
            if (!connected) {
              waiting.push(attempt);
              return;
            }
            const sentIn = epoch;
            timers.setTimeout(() => {
              if (sentIn !== epoch) {
                attempt(); // 沒送到，重新連上後再送
                return;
              }
              const { allowed, value } = run();
              const reply = () => (allowed ? resolve(value) : reject(new RoomError("denied")));
              timers.setTimeout(() => (sentIn === epoch ? reply() : waiting.push(reply)), latencyMs);
            }, latencyMs);
          };
          attempt();
        });
      }

      function write(base, values) {
        const entry = { base, values };
        pending.add(entry);
        const result = request(() => ({ allowed: commit(uid, base, values) }));
        const settle = () => {
          pending.delete(entry);
          watchers.forEach(deliver);
        };
        result.then(settle, settle);
        watchers.forEach(deliver);
        return result;
      }

      function disconnect() {
        connected = false;
        epoch++;
        const operations = [...onDisconnect];
        onDisconnect.clear();
        return () => operations.forEach(([path, value]) => commit(uid, path, { "": value }));
      }

      return {
        setTimeout: (run, ms) => timers.setTimeout(() => { if (!dead) run(); }, ms),
        clearTimeout: (timer) => timers.clearTimeout(timer),
        serverNow: () => timers.now(),
        async connect() {
          if (!connected) throw new RoomError("offline");
          return { uid };
        },
        get: (path) => request(() => ({ allowed: canRead(uid, path), value: copy(getAt(store.load(), path)) })),
        set: (path, value) => write(path, { "": value }),
        update: (path, values) => write(path, values),
        onDisconnectSet: (path, value) => request(() => {
          const now = timers.now();
          const before = store.load();
          const allowed = authorize({ uid, type: "write", paths: [path], before, after: writeAt(before, path, value, now), now });
          if (allowed) onDisconnect.set(path, value);
          return { allowed };
        }),
        cancelOnDisconnect: (path) => request(() => {
          onDisconnect.delete(path);
          return { allowed: true };
        }),
        watch(path, onValue, onError) {
          const watcher = { path, onValue, onError, value: null, synced: false, last: undefined };
          watchers.add(watcher);
          if (connected) pull(watcher);
          return () => watchers.delete(watcher);
        },
        onConnection(listener) {
          connectionListeners.add(listener);
          timers.setTimeout(() => { if (!dead && connectionListeners.has(listener)) listener(connected); }, 0);
          return () => connectionListeners.delete(listener);
        },

        // ---- 模擬網路 ----

        // 斷線。silent：伺服器還沒發現（手機突然沒訊號），回傳的函式代表伺服器終於發現的那一刻。
        drop({ silent = false } = {}) {
          const notice = disconnect();
          connectionListeners.forEach((listener) => listener(false));
          if (!silent) notice();
          return notice;
        },
        restore() {
          connected = true;
          epoch++;
          refreshAll();
          const queue = waiting;
          waiting = [];
          queue.forEach((run) => run());
          connectionListeners.forEach((listener) => listener(true));
        },
        // 頁面關閉或重新整理：計時器與連線都停止。
        kill({ silent = false } = {}) {
          dead = true;
          refreshers.delete(refreshAll);
          const notice = disconnect();
          if (!silent) notice();
          return notice;
        },
      };
    }

    return { client, refresh, commit, read: (path) => copy(getAt(store.load(), path)) };
  }

  const room = {
    create,
    join,
    resume,
    isConfigured,
    normalizeCode,
    randomCode,
    RoomError,
    createFakeServer,
    // 多人房間（party-room.js）共用：同一套 Firebase 連線與名字清理
    createFirebaseBackend,
    cleanName,
    CATEGORIES,
    REACTION_COUNT,
    ROOM_TTL_MS,
    RETURN_MS,
    BEAT_MS,
    LEAD_MS,
    START_DELAY_MS,
  };

  root.QQ = root.QQ || {};
  root.QQ.room = room;
  if (isNode) module.exports = room;
})(typeof window !== "undefined" ? window : globalThis);
