// 多人房間（2–8 人）：房號、大廳、分隊、觀戰、斷線、裁判。畫面只跟這支溝通，不必知道 Firebase。
//
// 和雙人房間（room.js）一樣由房主（p1）的手機當裁判：依伺服器收到的先後把各玩家的作答交給
// QQ.party.reduce（now 用伺服器收到的時間），截止時間到了送 tick，再把結果寫回房間。
// 其他人只能寫自己的座位、連線狀態、觀戰登記與作答（由 database.rules.json 的 parties 規則強制）。
// 房主消失（離開或斷線超過 10 秒）時房間結束，沒有換房主：還沒分出勝負就是「中止」，已分出就照常結束。
//
// 資料配置（parties/{房號}）：
//   touchedAt               房主在線時定期更新；超過 ROOM_TTL_MS 沒更新就算過期，房號可被重用
//   config                  { mode, settings: { category, revealMs }, version? }，房主在大廳可以改
//   stage                   "lobby" 大廳 | "playing" 比賽中 | "done" 這一局結束（看成績）
//   seats/{p1…p8}           { uid, name, team?, version? }；p1 是房主。比賽中不能入座
//   presence/{座位}         { session, online, seen, left? }，seen 是伺服器時間
//   watchers/{uid}          { name, seen }：觀戰者（比賽中才進來的人）。登記後才能讀房間；
//                            房間回到大廳或結算時自己入座，同時刪掉這一筆。觀戰中每 BEAT_MS 更新 seen，
//                            房主在大廳把 WATCHER_GONE_MS 沒更新的人刪掉
//   game                    { id: 第幾局, state: party 狀態的 JSON 字串 }，只有房主寫。狀態裡記著開始時每個座位的 uid：
//                            結算後座位可能換人（有人離座、新來的人坐進去），換了人的座位不算這一局的玩家（只能看、不記戰績）
//   events/{座位}/{題號}    房客的作答 { game, option, elapsedMs, at }，at 是伺服器時間；每題一筆、不能改
//   reactions/{uid}         表情 { emoji: 0–5, at }，每人只留最後一個。玩家（含幽靈）與觀戰者都能傳，
//                            只能寫自己的、每人 800 毫秒最多一個（規則），大廳、公布答案、結算時才傳（畫面與這支檢查，規則看不到題目階段）。
//                            房主在大廳或結算時把已經不在房間裡的人的表情刪掉
(function (root) {
  "use strict";

  const isNode = typeof module !== "undefined" && module.exports;
  const party = isNode ? require("./party.js") : root.QQ.party;
  const room = isNode ? require("./room.js") : root.QQ.room;
  const { RoomError, normalizeCode, cleanName } = room;

  // 以下幾個時間與 database.rules.json 內的數字必須一致：ROOM_TTL_MS。
  const ROOM_TTL_MS = 60 * 60 * 1000;
  const BEAT_MS = 5000; // 每隔多久回報一次「我還在」
  const STALE_MS = 12000; // 這麼久沒回報就先顯示為斷線
  const PLAYER_GONE_MS = 15000; // 比賽中玩家斷線這麼久，房主就讓他離開這一局
  const HOST_GONE_MS = 10000; // 比賽中房主斷線這麼久，房間結束
  const LOBBY_GONE_MS = 30000; // 大廳裡斷線這麼久就讓出座位（房主則是房間結束）
  const LEAD_MS = 400; // 題目寫入後，大家約好同時顯示的緩衝
  const TICK_SLACK_MS = 150; // 截止後稍等，讓已送達伺服器的作答先到裁判手上
  // 房主重新連上（或重新開啟頁面）時，伺服器上自己上次回報到現在超過 HOST_GONE_MS - HOST_MARGIN_MS 就結束這一局。
  // 寧可比房客早一點判定：房主結束會寫進房間，房客照著做；反過來房客先結束，房主那邊就收不到了。
  const HOST_MARGIN_MS = 2000;
  const WATCHER_GONE_MS = 60000; // 觀戰者這麼久沒回報，房主在大廳把他刪掉
  const SAVE_TROUBLE = 2; // 比賽資料連續寫入失敗幾次就提示房主
  const CLAIM_RETRY_MS = 1000;
  const TIMEOUT_MS = 10000;
  const LEAVE_TIMEOUT_MS = 3000;
  const CODE_ATTEMPTS = 5;
  const STORAGE_KEY = "qq.party";
  const MIN_REVEAL_SECONDS = 3;
  const MAX_REVEAL_SECONDS = 30;
  const DEFAULT_REVEAL_SECONDS = 5;
  const REACTION_COUNT = 6;
  const REACTION_INTERVAL_MS = 1000; // 規則放寬到 800，容許網路快慢不一
  const REACTION_STALE_MS = 5000; // 太久以前的表情不再顯示（重新整理、斷線回來時不補播）

  const TIMESTAMP = { ".sv": "timestamp" };
  const SEATS = party.SEATS;
  const GUEST_SEATS = SEATS.slice(1);
  const TEAMS = party.TEAMS;
  const MODES = party.MODES;
  const STAGES = ["lobby", "playing", "done"];
  const PHASES = ["intro", "question", "reveal", "finished", "aborted"];
  const CATEGORIES = room.CATEGORIES;
  const LOCAL_HOST = /^(localhost|127(\.\d+){3}|\[::1\])$/;

  const isDenied = (error) => error instanceof RoomError && error.code === "denied";
  const partyPath = (code) => `parties/${code}`;
  const hasOwn = (object, key) => Boolean(object) && Object.prototype.hasOwnProperty.call(object, key);

  // ---- 輸入整理 ----

  const cleanCategory = (category) => (CATEGORIES.includes(category) ? category : "all");
  const cleanMode = (mode) => (MODES.includes(mode) ? mode : "survival");

  function cleanRevealMs(seconds) {
    const value = Number.isFinite(seconds) ? Math.round(seconds) : DEFAULT_REVEAL_SECONDS;
    return Math.min(MAX_REVEAL_SECONDS, Math.max(MIN_REVEAL_SECONDS, value)) * 1000;
  }

  function cleanSettings(settings) {
    const { category, revealSeconds } = settings || {};
    return { category: cleanCategory(category), revealMs: cleanRevealMs(revealSeconds) };
  }

  function pageVersion() {
    const version = root.QQ && root.QQ.version;
    return typeof version === "string" && version.length >= 1 && version.length <= 16 ? version : undefined;
  }

  function randomId() {
    return Array.from(root.crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, "0")).join("");
  }

  // 狀態來自房主的手機，形狀不對就不要交給規則與畫面。
  function parseState(text) {
    try {
      const state = JSON.parse(text);
      const players = state.players && typeof state.players === "object" ? Object.entries(state.players) : [];
      const valid =
        MODES.includes(state.mode) && PHASES.includes(state.phase) &&
        players.length >= party.MIN_PLAYERS &&
        players.every(([seat, p]) => SEATS.includes(seat) && typeof p.name === "string" && (p.uid === undefined || typeof p.uid === "string")) &&
        Array.isArray(state.questions) && state.questions.length > 0 &&
        state.questions.every((q) => typeof q.id === "string" && Array.isArray(q.options) && q.options.length > 0 && q.options.every(Number.isInteger)) &&
        Number.isInteger(state.questionIndex) && state.questionIndex >= 0 && state.questionIndex < state.questions.length &&
        Number.isInteger(state.played) && state.settings && Number.isFinite(state.settings.revealMs) &&
        (party.isOver(state) || Number.isFinite(state.deadline)) &&
        (state.phase !== "question" || (state.turn && Number.isFinite(state.turn.startedAt)));
      if (valid) party.result(state); // 形狀不對時會在這裡拋錯，不會等到結算畫面
      return valid ? state : null;
    } catch (e) {
      return null;
    }
  }

  // 這一題已作答的座位（只看有沒有作答，不含選項）：房主寫回的狀態裡的作答，加上房間資料裡房客的作答紀錄
  // （events，房主還沒處理、還沒寫回狀態的也算），只算這一局（gameId）、這一題、還要作答的人（幽靈、離開的人不算，和「M」一致）。
  // skip(seat) 為 true 的座位不看 events（座位換了人）。events 讀不到（沒有這個欄位）時只看狀態。
  function answeredSeats(state, gameId, events, skip = () => false) {
    if (!state || state.phase !== "question") return [];
    const answers = (state.turn && state.turn.answers) || {};
    const index = state.questionIndex;
    return party.requiredSeats(state).filter((seat) => {
      if (answers[seat] !== undefined) return true;
      if (!GUEST_SEATS.includes(seat) || skip(seat)) return false;
      const byQuestion = events && typeof events === "object" ? events[seat] : null;
      const event = byQuestion && typeof byQuestion === "object" ? byQuestion[index] : null;
      return Boolean(event) && typeof event === "object" && event.game === gameId;
    });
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
        // 不能儲存時只是無法自動回房
      }
    },
  };

  // 假伺服器模式：同一個瀏覽器的分頁代表不同手機，房號記在各分頁自己的 sessionStorage。
  const tabStorage = {
    get() {
      try {
        return root.sessionStorage.getItem(STORAGE_KEY);
      } catch (e) {
        return null;
      }
    },
    set(code) {
      try {
        if (code) root.sessionStorage.setItem(STORAGE_KEY, code);
        else root.sessionStorage.removeItem(STORAGE_KEY);
      } catch (e) { /* 同上 */ }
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
    const fake = !options.backend && !isNode && fakeEnabled();
    return {
      backend: options.backend || defaultBackend(),
      storage: options.storage || (fake ? tabStorage : browserStorage),
      bank: options.bank,
    };
  }

  const onlinePresence = (session) => ({ session, online: true, seen: TIMESTAMP });
  const seatOf = (raw, uid) => SEATS.find((seat) => raw.seats && raw.seats[seat] && raw.seats[seat].uid === uid) || null;
  const isWatcher = (raw, uid) => Boolean(raw && raw.watchers && raw.watchers[uid]);

  // 房主上次的回報（伺服器上的 presence/p1）到 time 已經超過房客判定房主消失的時間（留一點餘裕）。
  // 和 openParty 的 isGone 用同樣的算法：在線的回報要再加一次回報間隔。
  function hostAwayTooLong(presence, time) {
    if (!presence || !Number.isFinite(presence.seen)) return false;
    const silentSince = presence.online ? presence.seen + BEAT_MS : presence.seen;
    return time >= silentSince + HOST_GONE_MS - HOST_MARGIN_MS;
  }

  // 人數較少的一隊（一樣多時是 A）。
  function smallerTeam(seats) {
    const count = (team) => Object.values(seats || {}).filter((entry) => entry.team === team).length;
    return count("B") < count("A") ? "B" : "A";
  }

  // 自己是成員時回傳 "p1"… 或 "watcher"，否則 null（規則也不讓外人讀）。
  async function findMe(backend, code, uid) {
    try {
      const raw = await withTimeout(backend, backend.get(partyPath(code)));
      if (!raw || !raw.seats) return null;
      return seatOf(raw, uid) || (isWatcher(raw, uid) ? "watcher" : null);
    } catch (error) {
      if (isDenied(error)) return null;
      throw error;
    }
  }

  // options：{ mode, name, settings: { category, revealSeconds }, backend?, storage?, bank?, randomCode? }
  async function create(options = {}) {
    const { backend, storage, bank } = environment(options);
    const { uid } = await backend.connect();

    // 開新房前先刪掉自己上次當房主留下的房間；上次是房客或觀戰就只忘掉房號，不能刪別人的房間。
    // 讀不到（離線、逾時、被拒）時寧可不刪，反正房間會過期。
    const previous = normalizeCode(storage.get());
    if (previous) {
      const me = await findMe(backend, previous, uid).catch(() => null);
      if (me === "p1") await withTimeout(backend, backend.set(partyPath(previous), null)).catch(() => {});
      storage.set(null);
    }

    const tab = randomId();
    const version = pageVersion();
    const data = {
      touchedAt: TIMESTAMP,
      config: { mode: cleanMode(options.mode), settings: cleanSettings(options.settings), ...(version && { version }) },
      stage: "lobby",
      seats: { p1: { uid, name: cleanName(options.name, "P1"), team: "A", ...(version && { version }) } },
      presence: { p1: onlinePresence(`${tab}.0`) },
    };
    for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt++) {
      const code = (options.randomCode || room.randomCode)();
      try {
        await withTimeout(backend, backend.set(partyPath(code), data));
      } catch (error) {
        if (isDenied(error)) continue; // 房號使用中，換一個
        throw error;
      }
      return openParty({ backend, storage, bank, uid, code, tab, role: "p1" });
    }
    throw new RoomError("denied");
  }

  // 加入：先登記成觀戰者（才讀得到房間），不在比賽中就找空位入座；比賽中就留下來觀戰。
  async function join(options = {}) {
    const code = normalizeCode(options.code);
    if (!code) throw new RoomError("invalid-code");
    const { backend, storage, bank } = environment(options);
    const { uid } = await backend.connect();
    const tab = randomId();
    const path = partyPath(code);
    const name = cleanName(options.name, "P");

    const me = await findMe(backend, code, uid);
    if (me) return openParty({ backend, storage, bank, uid, code, tab, role: me });

    const touchedAt = await withTimeout(backend, backend.get(`${path}/touchedAt`)).catch((error) => {
      throw isDenied(error) ? new RoomError("room-not-found") : error;
    });
    if (touchedAt === null) throw new RoomError("room-not-found");
    if (touchedAt < backend.serverNow() - ROOM_TTL_MS) {
      await withTimeout(backend, backend.set(path, null)).catch(() => {});
      throw new RoomError("room-expired");
    }

    try {
      await withTimeout(backend, backend.set(`${path}/watchers/${uid}`, { name, seen: TIMESTAMP }));
    } catch (error) {
      throw isDenied(error) ? new RoomError("room-not-found") : error;
    }
    const raw = await withTimeout(backend, backend.get(path));
    if (!raw || !raw.seats) throw new RoomError("room-not-found");
    let role = "watcher";
    if (raw.stage !== "playing") {
      role = await claimSeat({ backend, path, uid, name, raw, session: `${tab}.0` });
      if (!role) {
        await withTimeout(backend, backend.set(`${path}/watchers/${uid}`, null)).catch(() => {});
        throw new RoomError("room-full");
      }
    }
    return openParty({ backend, storage, bank, uid, code, tab, role });
  }

  // 依序試空位；被別人搶先（規則拒絕）就試下一個。成功回傳座位。
  async function claimSeat({ backend, path, uid, name, raw, session }) {
    const version = pageVersion();
    const seats = { ...(raw.seats || {}) };
    for (const seat of GUEST_SEATS) {
      if (seats[seat]) continue;
      const entry = { uid, name, team: smallerTeam(seats), ...(version && { version }) };
      try {
        await withTimeout(backend, backend.update(path, {
          [`seats/${seat}`]: entry,
          [`presence/${seat}`]: onlinePresence(session),
          [`watchers/${uid}`]: null,
        }));
        return seat;
      } catch (error) {
        if (!isDenied(error)) throw error;
        seats[seat] = { team: "?" }; // 已經有人，換下一個
      }
    }
    return null;
  }

  // 重新整理後回到原本的座位或觀戰；沒有房間可回時回傳 null。
  async function resume(options = {}) {
    const storage = options.storage || (!options.backend && !isNode && fakeEnabled() ? tabStorage : browserStorage);
    const code = normalizeCode(storage.get());
    if (!code) return null;
    const { backend, bank } = environment(options);
    const { uid } = await backend.connect();
    const role = await findMe(backend, code, uid);
    if (!role) {
      storage.set(null);
      return null;
    }
    return openParty({ backend, storage, bank, uid, code, tab: randomId(), role });
  }

  // 「輸入房號加入」：房號可能是多人房間或雙人對決（rooms/），回傳 "party" 或 "duel"。
  // 兩邊的規則都讓登入的人讀 touchedAt（雙人房已滿時會被拒絕，代表房間存在）。都找不到時拋 room-not-found（多人房過期時 room-expired）。
  async function lookup(options = {}) {
    const code = normalizeCode(options.code);
    if (!code) throw new RoomError("invalid-code");
    const { backend } = environment(options);
    await backend.connect();
    const read = (target) => withTimeout(backend, backend.get(target)).catch((error) => {
      if (isDenied(error)) return undefined; // 讀不到但不代表不存在
      throw error;
    });
    const touchedAt = await read(`${partyPath(code)}/touchedAt`);
    if (Number.isFinite(touchedAt) && touchedAt >= backend.serverNow() - ROOM_TTL_MS) return "party";
    const duel = await read(`rooms/${code}/touchedAt`);
    if (duel === null) throw new RoomError(Number.isFinite(touchedAt) ? "room-expired" : "room-not-found");
    return "duel";
  }

  // ---- 房間 ----

  // role：開啟時的身分，"p1"…"p8" 或 "watcher"（之後以房間資料為準，觀戰者可能入座）。
  async function openParty({ backend, storage, bank, uid, code, tab, role }) {
    const path = partyPath(code);
    const at = (child) => `${path}/${child}`;
    const myVersion = pageVersion();

    let raw = null; // 伺服器上的房間（關閉後保留最後一份）
    let game = null; // { id, state }；房主以自己這份為準，其他人取自 raw
    let connected = false;
    let live = false;
    let liveSince = 0;
    let hostWasAway = false; // 房主剛連上時發現自己離開太久：下一次裁判時結束進行中的一局
    let lastTick = null; // { before, after, now }：最近一次截止公布前後的狀態，晚到但準時的作答用來重算
    let saving = 0;
    let unsaved = false; // 最近一次寫入比賽資料失敗，下次裁判時重寫
    let saveFailures = 0;
    let connection = 0;
    let presenceSeat = null; // 已登記斷線通知的座位
    let goingLive = null; // 正在登記的座位（避免寫入時的快照又觸發一次）
    let starting = false;
    let leaving = false;
    let claiming = false;
    let claimAfter = 0;
    let doneWritten = 0; // 房主已把 stage 改成 done 的局
    let closedReason = null;
    let handled = new Set();
    let shown = { key: null, at: 0 };
    let answeredSeen = { key: null, seats: new Set() }; // 這一題看過已作答的座位（只增不減，換題重來）
    let opened = false;
    let beatTimer = null;
    let wakeTimer = null;
    let lastEmitted = "";
    let myReaction = null; // 自己最後一個表情（馬上顯示，不等伺服器）
    const openedAt = backend.serverNow(); // 開啟房間前留下的表情不重播
    const listeners = new Set();
    const unsubscribers = [];
    let settleOpening = null;

    const now = () => backend.serverNow();
    const mySeat = () => (raw ? seatOf(raw, uid) : null);
    const isHost = () => mySeat() === "p1";
    const stage = () => (raw && STAGES.includes(raw.stage) ? raw.stage : "lobby");
    const isOver = () => Boolean(game) && party.isOver(game.state);
    const isPlaying = () => stage() === "playing" && Boolean(game) && !isOver();
    const holderOf = (seat) => (raw && raw.seats && raw.seats[seat] ? raw.seats[seat].uid : undefined);
    // 座位現在有人、但不是 state 這一局的那位玩家（局中或結算後換了人）。
    const seatChanged = (state, seat) => holderOf(seat) !== undefined && !party.isParticipant(state, seat, holderOf(seat));
    const questionBank = () => bank || (root.QQ && root.QQ.questions) || [];
    const seenIds = () => {
      try {
        return root.QQ && root.QQ.store ? root.QQ.store.getSeen() : [];
      } catch (e) {
        return [];
      }
    };

    // ---- 誰還在 ----

    function presenceOf(seat) {
      const presence = raw && raw.presence && raw.presence[seat];
      if (!raw || !raw.seats[seat]) return { seated: false, online: false, left: true, silentSince: -Infinity, seen: 0 };
      if (!presence) return { seated: true, online: false, left: false, silentSince: -Infinity, seen: 0 };
      return {
        seated: true,
        online: Boolean(presence.online) && now() < presence.seen + STALE_MS,
        left: Boolean(presence.left),
        // 斷線通知可能很晚才到（手機直接沒訊號），所以同時看最後一次回報的時間。
        silentSince: presence.online ? presence.seen + BEAT_MS : presence.seen,
        seen: presence.seen,
      };
    }

    // 已經斷線 ms 毫秒（自己剛連上時不能馬上判別人出局，很可能是大家一起斷線）。
    const goneAt = (seat, ms) => Math.max(presenceOf(seat).silentSince, liveSince) + ms;
    function isGone(seat, ms) {
      const p = presenceOf(seat);
      return !p.seated || p.left || (!p.online && now() >= goneAt(seat, ms));
    }

    // ---- 裁判（只有房主）----

    function adoptRawGame() {
      if (!raw.game || (game && raw.game.id <= game.id)) return;
      const state = parseState(raw.game.state);
      if (state) {
        game = { id: raw.game.id, state };
        handled = new Set();
      }
    }

    // 這一局還沒處理過的房客作答（filter 可再篩選），依伺服器收到的先後排好。
    function guestEvents(filter = () => true) {
      const list = [];
      for (const [seat, byQuestion] of Object.entries((raw && raw.events) || {})) {
        if (!GUEST_SEATS.includes(seat) || !byQuestion || typeof byQuestion !== "object" || seatChanged(game.state, seat)) continue;
        for (const [index, event] of Object.entries(byQuestion)) {
          const key = `${seat}-${index}@${event && event.at}`;
          if (!event || event.game !== game.id || handled.has(key)) continue;
          const item = { key, seat, index: Number(index), event };
          if (filter(item)) list.push(item);
        }
      }
      return list.sort((a, b) => a.event.at - b.event.at);
    }

    // 處理過的再出現也不會重算（handled）。
    function applyEvents(state, list) {
      for (const { key, seat, index, event } of list) {
        handled.add(key);
        state = party.reduce(state, {
          type: "answer", player: seat, questionIndex: index, option: event.option, elapsedMs: event.elapsedMs, now: event.at,
        });
      }
      return state;
    }

    // 截止後才到裁判手上、但伺服器在截止前就收到的作答：剛公布的這題回到截止前的狀態，補上作答再公布一次。
    // 公布後狀態又變過（例如有人離開）就不重算，免得蓋掉別的變化。
    // 回傳 { before: 補上作答、還沒公布的狀態, state: 重新公布後的狀態 }，沒有要重算時回傳 null。
    function lateAnswers() {
      const tick = lastTick;
      const state = game.state;
      if (!tick || state !== tick.after || state.phase !== "reveal" || state.questionIndex !== tick.before.questionIndex) return null;
      const late = guestEvents(({ index, event }) => index === tick.before.questionIndex && event.at < tick.before.deadline);
      if (!late.length) return null;
      const before = applyEvents(tick.before, late);
      return { before, state: before.phase === "question" ? party.reduce(before, { type: "tick", now: tick.now }) : before };
    }

    function referee() {
      if (!live || starting) return;
      adoptRawGame();
      if (hostWasAway) {
        hostWasAway = false;
        // 房主自己離線太久：房客那邊已經（或馬上會）結束這一局，這邊也結束，結果一致。
        if (stage() === "playing" && game && !isOver()) commit(party.reduce(game.state, { type: "abort", now: now() }));
      }
      if (stage() !== "playing" || !game) {
        lobbyCleanup();
        return;
      }
      if (isOver()) {
        if (doneWritten !== game.id) persist(); // 結果已在本機算好，補寫 stage
        return;
      }
      if (unsaved && !saving) persist();
      let state = game.state;
      let ticked = null; // 這次寫入的是截止公布的結果時：{ before, now }
      const late = lateAnswers();
      if (late) {
        state = late.state;
        ticked = { before: late.before, now: lastTick.now };
      }
      state = applyEvents(state, guestEvents());
      if (!party.isOver(state) && now() >= state.deadline + TICK_SLACK_MS) {
        const before = state;
        state = party.reduce(state, { type: "tick", now: now() });
        if (state !== before) ticked = before.phase === "question" ? { before, now: now() } : null;
      }
      for (const seat of Object.keys(state.players)) {
        if (seat === "p1" || state.players[seat].left || party.isOver(state)) continue;
        if (isGone(seat, PLAYER_GONE_MS) || seatChanged(state, seat)) {
          state = party.reduce(state, { type: "leave", player: seat, now: now() });
          ticked = null; // 狀態又變了，不再重算這次公布
        }
      }
      if (state !== game.state) {
        commit(state);
        if (ticked) lastTick = { ...ticked, after: game.state };
      }
    }

    // 大廳或看成績時：斷線太久的人讓出座位，太久沒回報的觀戰者刪掉。
    function lobbyCleanup() {
      // 比賽中規則不准讓座位離座：混在同一次寫入裡會讓整筆（包括觀戰者清理）被拒絕。
      if (stage() === "playing") return;
      const write = {};
      for (const seat of GUEST_SEATS) {
        if (raw.seats[seat] && isGone(seat, LOBBY_GONE_MS)) {
          write[`seats/${seat}`] = null;
          write[`presence/${seat}`] = null;
        }
      }
      for (const [id, entry] of Object.entries(raw.watchers || {})) {
        const seen = entry && Number.isFinite(entry.seen) ? entry.seen : 0;
        if (now() >= Math.max(seen, liveSince) + WATCHER_GONE_MS) write[`watchers/${id}`] = null;
      }
      // 已經離開（或這次被清掉）的人留下的表情
      for (const id of Object.keys(raw.reactions || {})) {
        if (id === uid) continue;
        const seat = seatOf(raw, id);
        const stays = (seat && !hasOwn(write, `seats/${seat}`)) || (isWatcher(raw, id) && !hasOwn(write, `watchers/${id}`));
        if (!stays) write[`reactions/${id}`] = null;
      }
      if (Object.keys(write).length) backend.update(path, write).catch(() => {});
    }

    function saveGame() {
      const over = party.isOver(game.state);
      const write = { game: { id: game.id, state: JSON.stringify(game.state) } };
      if (over) write.stage = "done";
      const id = game.id;
      if (over) doneWritten = id;
      return backend.update(path, write).catch((error) => {
        if (over && doneWritten === id) doneWritten = 0; // 下一次再試
        throw error;
      });
    }

    // 寫入比賽資料；失敗時記下來，下次裁判（最晚下一次回報）重寫，連續失敗就讓畫面提示房主。
    function persist() {
      saving++;
      withTimeout(backend, saveGame()).then(() => {
        unsaved = false;
        saveFailures = 0;
      }, () => {
        unsaved = true;
        saveFailures++;
      }).finally(() => {
        saving--;
        emit();
      });
    }

    // 生存戰快沒題目時先補題再寫入（party.extend 不需要時回傳同一個狀態）。
    function commit(state) {
      game = { ...game, state: party.extend(state, { bank: questionBank(), seenIds: seenIds() }) };
      persist();
    }

    // ---- 其他人 ----

    function followHost() {
      if (raw.game) {
        const state = parseState(raw.game.state);
        if (state && (!game || raw.game.id >= game.id)) game = { id: raw.game.id, state };
      } else {
        game = null;
      }
      if (!live) return;
      if (isPlaying() && isGone("p1", HOST_GONE_MS)) {
        close("host-gone");
        return;
      }
      if (!isPlaying() && isGone("p1", LOBBY_GONE_MS)) {
        close("host-gone");
        return;
      }
      if (!mySeat() && isWatcher(raw, uid) && stage() !== "playing") takeFreeSeat();
    }

    // 觀戰者在大廳或看成績時自己入座。
    async function takeFreeSeat() {
      if (claiming || leaving || now() < claimAfter || !GUEST_SEATS.some((seat) => !raw.seats[seat])) return;
      claiming = true;
      const name = cleanName(raw.watchers[uid].name, "P");
      try {
        const seat = await claimSeat({ backend, path, uid, name, raw, session: `${tab}.${connection}` });
        if (!seat) claimAfter = now() + CLAIM_RETRY_MS;
      } catch (error) {
        claimAfter = now() + CLAIM_RETRY_MS;
      } finally {
        claiming = false;
      }
    }

    // ---- 主迴圈 ----

    function pump() {
      if (closedReason || leaving || !raw) return;
      if (live && mySeat() && presenceSeat !== mySeat() && goingLive !== mySeat()) goLive(); // 剛從觀戰入座
      if (isHost()) referee();
      else followHost();
      if (closedReason) return;
      noteQuestion();
      scheduleWake();
      emit();
    }

    function scheduleWake() {
      backend.clearTimeout(wakeTimer);
      const times = [];
      if (live && game && isPlaying()) {
        if (isHost()) times.push(game.state.deadline + TICK_SLACK_MS);
        if (now() < showAt()) times.push(showAt());
      }
      if (live) {
        for (const seat of SEATS) {
          if (!raw.seats[seat] || seat === mySeat()) continue;
          const p = presenceOf(seat);
          times.push(p.seen + STALE_MS, goneAt(seat, PLAYER_GONE_MS), goneAt(seat, HOST_GONE_MS), goneAt(seat, LOBBY_GONE_MS));
        }
        if (claimAfter) times.push(claimAfter);
      }
      const upcoming = times.filter((time) => Number.isFinite(time) && time > now());
      if (upcoming.length) wakeTimer = backend.setTimeout(pump, Math.min(...upcoming) - now() + 1);
    }

    // ---- 題目時間 ----

    const isAnswering = () => Boolean(game) && game.state.phase === "question" && Boolean(game.state.turn);
    const showAt = () => (isAnswering() ? game.state.turn.startedAt + LEAD_MS : 0);

    function noteQuestion() {
      if (!isAnswering()) return;
      const key = `${game.id}:${game.state.questionIndex}`;
      if (shown.key === key) return;
      // 重新整理後不能重新計時；否則以題目真正到達這支手機的時間為準。
      shown = { key, at: opened ? Math.max(showAt(), now()) : showAt() };
    }

    function elapsedMs() {
      return isAnswering() ? Math.max(0, Math.round(now() - shown.at)) : 0;
    }

    function countdownEndsAt() {
      const { state } = game;
      if (party.isOver(state)) return null;
      if (state.phase !== "question") return state.deadline;
      const limit = party.timeLimitFor(state);
      return Math.min(shown.at + limit, state.turn.startedAt + limit + party.GRACE_MS);
    }

    // ---- 給畫面的資料 ----

    // 這一題已作答的人（每支手機直接看房客的作答紀錄，不必等房主寫回狀態）。同一題只增不減。
    function liveAnswered() {
      if (!game || game.state.phase !== "question") return [];
      const key = `${game.id}:${game.state.questionIndex}`;
      if (answeredSeen.key !== key) answeredSeen = { key, seats: new Set() };
      const seen = answeredSeats(game.state, game.id, raw && raw.events, (seat) => seatChanged(game.state, seat));
      for (const seat of seen) answeredSeen.seats.add(seat);
      return party.requiredSeats(game.state).filter((seat) => answeredSeen.seats.has(seat));
    }

    function startBlock(seats) {
      if (seats.length < party.MIN_PLAYERS) return "players";
      if (seats.some((s) => !s.online)) return "offline";
      if (seats.some((s) => s.version !== (raw.config.version || null))) return "version";
      if (raw.config.mode === "team" && !TEAMS.every((team) => seats.some((s) => s.team === team))) return "teams";
      return null;
    }

    // ---- 表情 ----

    // 大廳、公布答案、結算時可以傳表情；題目開放作答（和 3、2、1 倒數）時不行。
    function reactable() {
      if (closedReason || leaving || !raw || !(mySeat() || isWatcher(raw, uid))) return false;
      if (stage() !== "playing") return true;
      return Boolean(game) && (isOver() || game.state.phase === "reveal");
    }

    // 最近的表情，每人一個，依時間排好：{ from: 座位或 "w:"+uid, seat, name, emoji, at, isMe, player }。
    // 作答時不給；開啟房間前、超過 REACTION_STALE_MS 的不給；已經不在房間裡的人不給。自己的用本機那一份。
    function recentReactions() {
      if (!reactable()) return [];
      const entries = { ...(raw.reactions || {}) };
      delete entries[uid];
      if (myReaction) entries[uid] = myReaction;
      const time = now();
      const list = [];
      for (const [id, entry] of Object.entries(entries)) {
        if (!entry || !Number.isInteger(entry.emoji) || entry.emoji < 0 || entry.emoji >= REACTION_COUNT || !Number.isFinite(entry.at)) continue;
        if (entry.at < openedAt || time - entry.at > REACTION_STALE_MS) continue;
        const seat = seatOf(raw, id);
        if (!seat && !isWatcher(raw, id)) continue;
        const name = seat ? cleanName(raw.seats[seat].name, seat.toUpperCase()) : cleanName(raw.watchers[id].name, "?");
        // player：傳送者就是目前這一局那個座位的玩家（比賽名單上的名字是他）
        const player = Boolean(seat && game && party.isParticipant(game.state, seat, id));
        list.push({ from: seat || `w:${id}`, seat, name, emoji: entry.emoji, at: entry.at, isMe: id === uid, player });
      }
      return list.sort((a, b) => a.at - b.at);
    }

    function view() {
      const seat = mySeat();
      const host = seat === "p1";
      const over = isOver();
      let status;
      if (closedReason) status = game && over && stage() !== "lobby" ? "finished" : "closed";
      else if (stage() === "lobby" || !game) status = "lobby";
      else status = over ? "finished" : "playing";

      const seats = SEATS.filter((s) => raw.seats[s]).map((s) => {
        const entry = raw.seats[s];
        const p = presenceOf(s);
        return {
          seat: s,
          name: cleanName(entry.name, s.toUpperCase()),
          team: TEAMS.includes(entry.team) ? entry.team : null,
          online: s === seat ? live : p.online,
          isMe: s === seat,
          version: entry.version || null,
        };
      });
      const watchers = Object.entries(raw.watchers || {}).map(([id, entry]) => ({ name: cleanName(entry && entry.name, "?"), isMe: id === uid }));
      const block = startBlock(seats);
      const host1 = presenceOf("p1");
      const answering = isAnswering();
      // 自己是這一局的玩家（座位相同而且開始時坐的就是自己）。座位是結算後才坐進來的就只是觀看。
      const inGame = Boolean(seat && game && party.isParticipant(game.state, seat, uid));
      let gameView = null;
      if (game) {
        const me = inGame ? party.view(game.state, seat) : null;
        gameView = {
          id: game.id,
          // 自己在這一局的座位（不是這一局的玩家時 null）、要記的戰績（不能記時 null）、
          // 去重用的 key（房號＋第幾局＋開始時間，房號被重用也不會撞到舊的一局）
          seat: inGame ? seat : null,
          record: inGame ? party.recordFor(game.state, seat, uid) : null,
          key: `${code}:${game.id}:${game.state.startedAt !== undefined ? game.state.startedAt : game.state.questions[0].id}`,
          state: game.state,
          info: party.phaseInfo(game.state),
          // 這一題已作答的座位（只有座位，不含選項）
          answered: liveAnswered(),
          result: party.result(game.state),
          me,
          showAt: answering ? showAt() : null,
          countdownEndsAt: countdownEndsAt(),
        };
      }
      return {
        code,
        seat,
        isHost: host,
        role: seat ? "player" : "watcher",
        status,
        stage: stage(),
        closedReason,
        connected: live,
        mode: cleanMode(raw.config.mode),
        settings: { category: cleanCategory(raw.config.settings.category), revealMs: raw.config.settings.revealMs },
        seats,
        watchers,
        free: GUEST_SEATS.filter((s) => !raw.seats[s]).length,
        hostOnline: seat === "p1" ? live : host1.online,
        startBlock: block,
        canStart: host && live && !closedReason && stage() !== "playing" && !block && !starting,
        // 入座了但不在這一局裡（例如房主按開始的同時才入座）：這一局只能觀戰，下一局一起玩
        inGame,
        // 房主：比賽資料連續寫入失敗，其他人看不到最新進度
        syncTrouble: host && !closedReason && saveFailures >= SAVE_TROUBLE,
        // 現在可以傳表情（大廳、公布答案、結算）與最近的表情
        canReact: reactable(),
        reactions: recentReactions(),
        game: gameView,
      };
    }

    function emit() {
      if (!opened) return;
      const current = view();
      const text = JSON.stringify(current);
      if (text === lastEmitted) return;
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

    // 每次連上都用新的 session；規則規定離線通知的 session 要相符，舊連線遲到的通知不會蓋掉新的。
    async function goLive() {
      const attempt = ++connection;
      const session = `${tab}.${attempt}`;
      const seat = raw ? mySeat() : role === "watcher" ? null : role;
      goingLive = seat;
      try {
        if (seat) {
          const presence = at(`presence/${seat}`);
          // 房主：先看伺服器上自己上次的回報（重新開啟頁面或斷線期間，斷線通知可能已經改掉），
          // 寫入後的時間（不早於伺服器收到的時間）若已離開太久，這一局要結束，和房客判斷一致。
          const previous = seat === "p1" ? await backend.get(presence) : null;
          await backend.set(presence, onlinePresence(session));
          if (seat === "p1" && hostAwayTooLong(previous, now())) hostWasAway = true; // 連線成功後的第一次裁判時處理
          await backend.onDisconnectSet(presence, { session, online: false, seen: TIMESTAMP });
        } else {
          // 觀戰者：更新自己那一筆，確認連線（寫入確認時，最新的房間資料也已收到）。
          await backend.set(at(`watchers/${uid}/seen`), TIMESTAMP);
        }
      } catch (error) {
        if (attempt === connection) goingLive = null;
        return; // 下一次回報時再試；座位若已不在，快照會關閉房間
      }
      if (attempt === connection) goingLive = null;
      if (attempt !== connection || !connected || closedReason || leaving) return;
      presenceSeat = seat || null;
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
      const seat = mySeat();
      if (seat) backend.set(at(`presence/${seat}`), onlinePresence(`${tab}.${connection}`)).catch(() => {});
      else if (isWatcher(raw, uid)) backend.set(at(`watchers/${uid}/seen`), TIMESTAMP).catch(() => {});
      if (seat === "p1" && raw.touchedAt < now() - ROOM_TTL_MS / 4) backend.set(at("touchedAt"), TIMESTAMP).catch(() => {});
      pump();
    }

    function onSnapshot(value) {
      if (closedReason || leaving) return;
      if (!value || !value.config || !value.seats || !value.seats.p1 || !(seatOf(value, uid) || isWatcher(value, uid))) {
        close("room-closed"); // 房間被刪除（房主離開），或座位已讓出
        return;
      }
      raw = value;
      const seat = seatOf(raw, uid);
      const mine = seat && raw.presence && raw.presence[seat];
      // 同一人在另一個分頁開了同一間房：以新的為準，避免兩個裁判。
      if (live && mine && mine.online && !String(mine.session).startsWith(`${tab}.`)) {
        close("replaced");
        return;
      }
      pump();
      finishOpening();
    }

    function finishOpening() {
      if (!settleOpening || !raw || !live) return;
      opened = true;
      settleOpening.resolve();
      settleOpening = null;
      emit();
    }

    function close(reason) {
      if (closedReason) return;
      // 比賽中房主不見了：用最後收到的狀態結束這一局（勝負已定就照常結束，否則中止），和房主那邊一致。
      if ((reason === "room-closed" || reason === "host-gone") && game && !party.isOver(game.state) && stage() === "playing") {
        game = { ...game, state: party.reduce(game.state, { type: "abort", now: now() }) };
      }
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

    function assertHostInLobby() {
      assertLive();
      if (!isHost() || stage() === "playing") throw new RoomError("not-ready");
    }

    const write = (values) => withTimeout(backend, backend.update(path, values)).catch((error) => {
      throw isDenied(error) ? new RoomError("not-ready") : error;
    });

    // 房主在大廳改玩法、分類、公布秒數：{ mode?, category?, revealSeconds? }
    async function setConfig({ mode, category, revealSeconds } = {}) {
      assertHostInLobby();
      const values = {};
      if (mode !== undefined) values["config/mode"] = cleanMode(mode);
      if (category !== undefined) values["config/settings/category"] = cleanCategory(category);
      if (revealSeconds !== undefined) values["config/settings/revealMs"] = cleanRevealMs(revealSeconds);
      if (Object.keys(values).length) await write(values);
    }

    // 選隊：自己的座位；房主可以調任何人。
    async function setTeam(seat, team) {
      assertLive();
      if (!TEAMS.includes(team) || !raw.seats[seat] || stage() === "playing") throw new RoomError("not-ready");
      if (seat !== mySeat() && !isHost()) throw new RoomError("not-ready");
      await write({ [`seats/${seat}/team`]: team });
    }

    // 房主按「隨機分隊」：打亂後輪流分到 A、B，人數最多差一人。
    async function shuffleTeams(rng = Math.random) {
      assertHostInLobby();
      const seats = SEATS.filter((s) => raw.seats[s]);
      for (let i = seats.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [seats[i], seats[j]] = [seats[j], seats[i]];
      }
      const first = rng() < 0.5 ? 0 : 1;
      const values = {};
      seats.forEach((seat, i) => { values[`seats/${seat}/team`] = TEAMS[(i + first) % 2]; });
      await write(values);
    }

    // 開始新的一局（第一局與再來一局都用這個）。bank 省略時用整個題庫，會依分類過濾。
    async function start({ bank: startBank, seenIds: seen, rng } = {}) {
      assertLive();
      const current = view();
      if (starting || !current.canStart) throw new RoomError("not-ready");
      const { mode, settings } = raw.config;
      const players = current.seats.map(({ seat, name, team }) => {
        const holder = raw.seats[seat].uid;
        return { seat, name, ...(mode === "team" && { team }), ...(typeof holder === "string" && holder && { uid: holder }) };
      });
      let state;
      try {
        state = party.create({
          mode, players, bank: startBank || questionBank(), seenIds: seen || seenIds(), settings: { category: cleanCategory(settings.category), revealMs: settings.revealMs }, rng, now: now(),
        });
      } catch (error) {
        throw new RoomError(error.code === "not-enough-questions" ? "few-questions" : "not-ready", error);
      }
      const id = (raw.game ? raw.game.id : 0) + 1;
      starting = true;
      try {
        await write({ stage: "playing", game: { id, state: JSON.stringify(state) }, events: null });
      } finally {
        starting = false;
      }
      if (!game || game.id < id) {
        game = { id, state };
        handled = new Set();
      }
      pump();
    }

    // 看完成績回到大廳（房主），可以改玩法、分隊，觀戰的人也已入座。
    async function backToLobby() {
      assertHostInLobby();
      await write({ stage: "lobby" });
    }

    // 作答。不合法或太晚（已作答、題目還沒顯示、截止）時回傳 false。
    async function answer(option) {
      assertLive();
      const seat = mySeat();
      if (!game || !seat || !party.isParticipant(game.state, seat, uid) || !isAnswering() || now() < showAt()) return false;
      const event = { type: "answer", player: seat, questionIndex: game.state.questionIndex, option, elapsedMs: elapsedMs(), now: now() };
      const next = party.reduce(game.state, event);
      if (next === game.state) return false;
      if (isHost()) {
        commit(next);
        pump();
        return true;
      }
      const { deadline } = game.state;
      const target = at(`events/${seat}/${event.questionIndex}`);
      try {
        const value = { game: game.id, option, elapsedMs: event.elapsedMs, at: TIMESTAMP };
        await withTimeout(backend, backend.set(target, value));
        if (now() < deadline) return true;
        // 寫入確認時已過截止：裁判以伺服器收到的時間（at）為準，讀回來看有沒有趕上。
        const saved = await withTimeout(backend, backend.get(target)).catch(() => null);
        return Boolean(saved) && Number.isFinite(saved.at) && saved.at < deadline;
      } catch (error) {
        if (isDenied(error)) return false;
        throw error;
      }
    }

    // 傳表情（0–5）。不是大廳、公布答案或結算、太頻繁、編號不對時回傳 false。
    async function react(index) {
      assertLive();
      if (!Number.isInteger(index) || index < 0 || index >= REACTION_COUNT || !reactable()) return false;
      const previous = myReaction;
      if (previous && now() < previous.at + REACTION_INTERVAL_MS) return false;
      const mine = { emoji: index, at: now() };
      myReaction = mine;
      emit();
      try {
        await withTimeout(backend, backend.set(at(`reactions/${uid}`), { emoji: index, at: TIMESTAMP }));
        return true;
      } catch (error) {
        if (myReaction === mine) myReaction = previous;
        emit();
        if (isDenied(error)) return false;
        throw error;
      }
    }

    // 離開。房主離開會刪掉房間（比賽中：勝負未定算中止）。不會拋錯。
    async function leave() {
      if (closedReason || leaving) return;
      const seat = mySeat();
      leaving = true;
      try {
        let request;
        if (seat) {
          await withTimeout(backend, backend.cancelOnDisconnect(at(`presence/${seat}`)), LEAVE_TIMEOUT_MS);
          if (seat === "p1") {
            if (game && !party.isOver(game.state) && stage() === "playing") {
              game = { ...game, state: party.reduce(game.state, { type: "abort", now: now() }) };
            }
            request = backend.set(path, null);
          } else {
            request = backend.update(path, { [`seats/${seat}`]: null, [`presence/${seat}`]: null });
          }
        } else {
          request = backend.set(at(`watchers/${uid}`), null);
        }
        await withTimeout(backend, request, LEAVE_TIMEOUT_MS);
      } catch (error) {
        // 清理失敗沒關係：房間會過期，房主也會因為收不到回報而讓座位離開這一局。
      }
      leaving = false;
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
      uid,
      view,
      subscribe(listener) {
        listeners.add(listener);
        listener(view());
        return () => listeners.delete(listener);
      },
      setConfig,
      setTeam,
      shuffleTeams,
      start,
      backToLobby,
      answer,
      react,
      leave,
      elapsedMs,
      serverNow: now,
    };
  }

  // ---- 假伺服器的權限：database.rules.json 的 parties 規則的簡化版 ----

  const split = (path) => path.split("/").filter(Boolean);
  const getAt = (tree, path) => split(path).reduce((node, key) => (node && node[key] !== undefined ? node[key] : null), tree);
  const uidIn = (p, seat) => (p && p.seats && p.seats[seat] ? p.seats[seat].uid : null);
  const seatedUid = (p, uid) => Boolean(p && p.seats) && SEATS.some((seat) => uidIn(p, seat) === uid);

  function partyAccess({ uid, type, path, paths, before, after, now }) {
    if (!uid) return false;
    if (type === "read") {
      const keys = split(path);
      if (keys[0] !== "parties" || keys.length < 2) return false;
      if (keys.length === 3 && keys[2] === "touchedAt") return true;
      const p = getAt(before, `parties/${keys[1]}`);
      return Boolean(p) && (seatedUid(p, uid) || Boolean(p.watchers && p.watchers[uid]));
    }
    // 先檢查欄位，再一條一條檢查權限
    const codes = new Set(paths.map((target) => split(target)[1]));
    for (const code of codes) {
      const next = getAt(after, `parties/${code}`);
      if (next && !validParty(next, code)) return false;
    }
    return paths.every((target) => canWrite(uid, split(target), before, after, now));
  }

  const MAX_STATE_LENGTH = 100000; // 和 database.rules.json 的 game/state 一致
  const onlyKeys = (object, allowed) => Boolean(object) && typeof object === "object" && Object.keys(object).every((key) => allowed.includes(key));
  const isText = (value, max) => typeof value === "string" && value.length >= 1 && value.length <= max;

  function validParty(p, code) {
    const okSeat = (seat, s) => SEATS.includes(seat) && onlyKeys(s, ["uid", "name", "team", "version"]) && typeof s.uid === "string" &&
      isText(s.name, 12) && (s.team === undefined || TEAMS.includes(s.team)) && (s.version === undefined || isText(s.version, 16));
    const okPresence = (seat, x) => SEATS.includes(seat) && onlyKeys(x, ["session", "online", "seen", "left"]) && isText(x.session, 32) &&
      typeof x.online === "boolean" && Number.isFinite(x.seen) && (x.left === undefined || (x.left === true || x.left === false) && x.online === false);
    const okEvent = (e) => onlyKeys(e, ["game", "option", "elapsedMs", "at"]) && Number.isInteger(e.option) && e.option >= 0 && e.option <= 3 &&
      Number.isFinite(e.elapsedMs) && e.elapsedMs >= 0 && e.elapsedMs <= 600000 && Number.isFinite(e.at) && Boolean(p.game) && e.game === p.game.id;
    const config = p.config;
    return /^[1-9][0-9]{5}$/.test(code) &&
      onlyKeys(p, ["touchedAt", "config", "stage", "seats", "presence", "watchers", "game", "events", "reactions"]) && Number.isFinite(p.touchedAt) &&
      onlyKeys(config, ["mode", "settings", "version"]) && MODES.includes(config.mode) && (config.version === undefined || isText(config.version, 16)) &&
      onlyKeys(config.settings, ["category", "revealMs"]) && CATEGORIES.includes(config.settings.category) &&
      Number.isFinite(config.settings.revealMs) && config.settings.revealMs >= 3000 && config.settings.revealMs <= 30000 &&
      STAGES.includes(p.stage) && p.seats && p.seats.p1 && p.presence && p.presence.p1 &&
      Object.entries(p.seats).every(([seat, s]) => okSeat(seat, s)) &&
      Object.entries(p.presence).every(([seat, x]) => okPresence(seat, x)) &&
      (!p.game || (onlyKeys(p.game, ["id", "state"]) && Number.isFinite(p.game.id) && p.game.id >= 1 && p.game.id <= 999 &&
        typeof p.game.state === "string" && p.game.state.length <= MAX_STATE_LENGTH)) &&
      Object.entries(p.events || {}).every(([seat, list]) => GUEST_SEATS.includes(seat) &&
        Object.entries(list).every(([index, e]) => /^(0|[1-9][0-9]{0,2})$/.test(index) && okEvent(e))) &&
      Object.values(p.watchers || {}).every((w) => onlyKeys(w, ["name", "seen"]) && isText(w.name, 12) && Number.isFinite(w.seen)) &&
      Object.entries(p.reactions || {}).every(([id, r]) => id.length >= 1 && id.length <= 128 && onlyKeys(r, ["emoji", "at"]) &&
        Number.isInteger(r.emoji) && r.emoji >= 0 && r.emoji < REACTION_COUNT && Number.isFinite(r.at));
  }

  // 寫入的位置（rest，房間底下的路徑）涵蓋 target 時，target 的規則也要檢查（Firebase 檢查寫入範圍內的每個欄位）。
  const covers = (rest, target) => rest.length <= target.length && rest.every((key, i) => key === target[i]);

  // 寫入範圍內的時間欄位必須是伺服器時間，uid 欄位必須是自己。
  function fieldsOk(uid, rest, before, after, now) {
    const timed = [];
    if (after.touchedAt !== undefined) timed.push([["touchedAt"], after.touchedAt]);
    for (const [seat, x] of Object.entries(after.presence || {})) timed.push([["presence", seat, "seen"], x.seen]);
    for (const [id, w] of Object.entries(after.watchers || {})) timed.push([["watchers", id, "seen"], w.seen]);
    for (const [id, r] of Object.entries(after.reactions || {})) timed.push([["reactions", id, "at"], r.at]);
    for (const [seat, list] of Object.entries(after.events || {})) {
      for (const [index, e] of Object.entries(list)) timed.push([["events", seat, index, "at"], e.at]);
    }
    if (!timed.every(([target, value]) => !covers(rest, target) || value === now)) return false;
    if (!Object.entries(after.seats || {}).every(([seat, s]) => !covers(rest, ["seats", seat, "uid"]) || s.uid === uid)) return false;
    // 離線通知（online 不是 true）只能蓋掉同一個 session 的回報：舊分頁遲到的通知不能蓋掉新的
    return Object.entries(after.presence || {}).every(([seat, x]) => {
      const target = ["presence", seat];
      if (!covers(rest, target) && !covers(target, rest)) return true; // 這次沒寫到這個座位的回報
      const was = before && before.presence && before.presence[seat];
      return x.online === true || !was || was.session === x.session;
    });
  }

  function canWrite(uid, keys, beforeTree, afterTree, now) {
    if (keys[0] !== "parties" || keys.length < 2) return false;
    const code = keys[1];
    const before = getAt(beforeTree, `parties/${code}`);
    const after = getAt(afterTree, `parties/${code}`);
    const rest = keys.slice(2);
    const expired = !before || !(before.touchedAt >= now - ROOM_TTL_MS);
    const host = uidIn(before, "p1") === uid;
    if (after && !fieldsOk(uid, rest, before, after, now)) return false;
    if (rest.length === 0) {
      if (!after) return host || expired;
      const onlyHost = Object.keys(after.seats).length === 1 && uidIn(after, "p1") === uid;
      return expired && onlyHost && after.touchedAt === now && after.stage === "lobby" && !after.game && !after.events && !after.watchers && !after.reactions;
    }
    if (!before) return false;
    const playing = before.stage === "playing";
    const [section, child, grandchild] = rest;
    if (["touchedAt", "config", "stage", "game"].includes(section)) {
      if (!host || !after || after[section] === undefined) return false;
      if (section === "config") return !playing;
      return true;
    }
    if (section === "seats" && child) {
      const was = before.seats[child];
      const will = after && after.seats[child];
      if (!was) {
        // 同一個人不能一次占好幾個座位：以寫入後的資料檢查，跳過正在占的這個座位
        const elsewhere = SEATS.some((seat) => seat !== child && uidIn(after, seat) === uid);
        return child !== "p1" && Boolean(will) && will.uid === uid && !playing && !expired && !elsewhere;
      }
      if (was.uid === uid) return !will || (will.uid === uid && will.name === was.name && !playing);
      // 房主只能讓別人離座，或改別人的隊伍（不能整個重寫別人的座位）
      return host && !playing && (!will || (rest.length > 2 && will.uid === was.uid && will.name === was.name));
    }
    if (section === "presence" && child) {
      const will = after && after.presence && after.presence[child];
      if (will) return uidIn(after, child) === uid && Boolean(after.seats[child]);
      return !uidIn(after, child) && (uidIn(before, child) === uid || host);
    }
    if (section === "watchers" && child) {
      const will = after && after.watchers && after.watchers[child];
      if (will) return child === uid && !expired;
      return child === uid || host;
    }
    if (section === "reactions" && child) {
      // 自己的（玩家或觀戰者、房間沒過期、時間是伺服器時間、距離上一個至少 800 毫秒）；房主可以刪別人的
      const was = before.reactions && before.reactions[child];
      const will = after && after.reactions && after.reactions[child];
      if (will) {
        return child === uid && !expired && (seatedUid(before, uid) || isWatcher(before, uid)) && will.at === now && (!was || was.at <= now - 800);
      }
      return child !== uid && host;
    }
    if (section === "events") {
      if (!child) return host && !(after && after.events);
      if (!grandchild || rest.length !== 3) return false;
      const was = before.events && before.events[child] && before.events[child][grandchild];
      const will = after && after.events && after.events[child] && after.events[child][grandchild];
      return Boolean(will) && !was && uidIn(before, child) === uid && playing;
    }
    return false;
  }

  // ---- 本機測試用的假伺服器（只在 localhost 且網址帶 ?fake=1 時啟用，正式網站永遠用 Firebase）----
  //
  // 同一個瀏覽器的好幾個分頁共用一台假伺服器：用 navigator.locks 選出一個分頁當「伺服器」，
  // 資料放在它的記憶體（同時存進 localStorage，換人當伺服器時接著用），其他分頁經 BroadcastChannel 呼叫。
  // 每個分頁的 uid 存在 sessionStorage（重新整理不變，等於同一支手機）。

  const FAKE_FLAG = "qq.fake";
  const FAKE_DB = "qq.fakeDb";
  const FAKE_CHANNEL = "qq.fakeParty";
  let fakeClient = null;

  function fakeEnabled() {
    try {
      if (!root.location || !LOCAL_HOST.test(root.location.hostname)) return false;
      if (/[?&]fake=1(&|$)/.test(root.location.search)) root.sessionStorage.setItem(FAKE_FLAG, "1");
      return root.sessionStorage.getItem(FAKE_FLAG) === "1";
    } catch (e) {
      return false;
    }
  }

  function defaultBackend() {
    if (!isNode && fakeEnabled()) return fakeBackend();
    return room.createFirebaseBackend(root.QQ.firebaseConfig);
  }

  // 伺服器分頁：把其他分頁的呼叫交給每個 uid 各自的假連線。
  function startFakeHub() {
    let tree = {};
    try {
      tree = JSON.parse(root.localStorage.getItem(FAKE_DB) || "{}") || {};
    } catch (e) { /* 壞掉就從空的開始 */ }
    const store = {
      load: () => tree,
      save: (next) => {
        tree = next;
        try {
          root.localStorage.setItem(FAKE_DB, JSON.stringify(next));
        } catch (e) { /* 存不了只是換伺服器分頁時會遺失 */ }
      },
    };
    const server = room.createFakeServer({ latencyMs: 20, authorize: partyAccess, store });
    const channel = new root.BroadcastChannel(FAKE_CHANNEL);
    const clients = new Map();
    const post = (message) => channel.postMessage(message);
    const entryOf = (uid) => {
      if (!clients.has(uid)) clients.set(uid, { client: server.client(uid), subs: new Map() });
      return clients.get(uid);
    };
    channel.onmessage = ({ data }) => {
      if (!data || data.to !== "hub") return;
      const { uid, id, op, args = [] } = data;
      if (op === "ping") {
        post({ hub: "up" });
        return;
      }
      if (op === "kill") {
        const entry = clients.get(uid);
        if (entry) entry.client.kill();
        clients.delete(uid);
        return;
      }
      const entry = entryOf(uid);
      const reply = (body) => post({ to: uid, id, ...body });
      if (["get", "set", "update", "onDisconnectSet", "cancelOnDisconnect"].includes(op)) {
        entry.client[op](...args).then((value) => reply({ ok: true, value }), (error) => reply({ ok: false, code: error.code || "unavailable" }));
      } else if (op === "watch") {
        if (entry.subs.has(id)) entry.subs.get(id)();
        entry.subs.set(id, entry.client.watch(args[0], (value) => reply({ event: "value", value }), (error) => reply({ event: "error", code: error.code })));
      } else if (op === "connection") {
        if (entry.subs.has(id)) entry.subs.get(id)();
        entry.subs.set(id, entry.client.onConnection((value) => reply({ event: "connection", value })));
      } else if (op === "unsubscribe") {
        if (entry.subs.has(id)) entry.subs.get(id)();
        entry.subs.delete(id);
      } else if (op === "drop") {
        entry.client.drop({ silent: Boolean(args[0]) });
      } else if (op === "restore") {
        entry.client.restore();
      }
    };
    post({ hub: "up" });
  }

  function fakeBackend() {
    if (fakeClient) return fakeClient;
    let uid = root.sessionStorage.getItem("qq.fakeUid");
    if (!uid) {
      uid = `u${randomId()}`;
      root.sessionStorage.setItem("qq.fakeUid", uid);
    }
    if (root.navigator.locks) {
      root.navigator.locks.request("qq.fakeHub", () => new Promise(() => startFakeHub()));
    } else {
      startFakeHub();
    }
    const channel = new root.BroadcastChannel(FAKE_CHANNEL);
    let hubUp = false;
    let nextId = 1;
    const calls = new Map(); // id → { message, resolve, reject }
    const subs = new Map(); // id → { message, handle }
    const send = (message) => { if (hubUp) channel.postMessage(message); };
    channel.onmessage = ({ data }) => {
      if (!data) return;
      if (data.hub === "up") {
        hubUp = true; // 伺服器分頁換了：重新訂閱，沒回覆的呼叫重送
        subs.forEach(({ message }) => channel.postMessage(message));
        calls.forEach(({ message }) => channel.postMessage(message));
        return;
      }
      if (data.to !== uid) return;
      if (calls.has(data.id)) {
        const { resolve, reject } = calls.get(data.id);
        calls.delete(data.id);
        if (data.ok) resolve(data.value === undefined ? null : data.value);
        else reject(new RoomError(data.code));
      } else if (subs.has(data.id)) {
        subs.get(data.id).handle(data);
      }
    };
    channel.postMessage({ to: "hub", op: "ping" });
    const call = (op, ...args) => new Promise((resolve, reject) => {
      const id = nextId++;
      const message = { to: "hub", uid, id, op, args };
      calls.set(id, { message, resolve, reject });
      send(message);
    });
    const subscribe = (op, args, handle) => {
      const id = nextId++;
      const message = { to: "hub", uid, id, op, args };
      subs.set(id, { message, handle });
      send(message);
      return () => {
        subs.delete(id);
        send({ to: "hub", uid, id, op: "unsubscribe" });
      };
    };
    fakeClient = {
      setTimeout: (run, ms) => root.setTimeout(run, ms),
      clearTimeout: (timer) => root.clearTimeout(timer),
      serverNow: () => Date.now(),
      connect: async () => ({ uid }),
      get: (p) => call("get", p),
      set: (p, value) => call("set", p, value),
      update: (p, values) => call("update", p, values),
      onDisconnectSet: (p, value) => call("onDisconnectSet", p, value),
      cancelOnDisconnect: (p) => call("cancelOnDisconnect", p),
      watch: (p, onValue, onError) => subscribe("watch", [p], (data) => (data.event === "value" ? onValue(data.value) : onError(new RoomError(data.code)))),
      onConnection: (listener) => subscribe("connection", [], (data) => listener(data.value === true)),
      // 測試用：模擬斷線（silent：伺服器還沒發現）與恢復
      drop: (silent = false) => channel.postMessage({ to: "hub", uid, op: "drop", args: [silent] }),
      restore: () => channel.postMessage({ to: "hub", uid, op: "restore" }),
    };
    // 分頁關閉或重新整理＝斷線（伺服器執行斷線通知）
    root.addEventListener("pagehide", () => channel.postMessage({ to: "hub", uid, op: "kill" }));
    root.QQ.partyFake = { uid, client: fakeClient, reset: () => root.localStorage.removeItem(FAKE_DB) };
    return fakeClient;
  }

  const partyRoom = {
    create,
    join,
    resume,
    lookup,
    normalizeCode,
    isConfigured: () => fakeEnabled() || room.isConfigured(),
    partyAccess,
    parseState,
    answeredSeats,
    RoomError,
    CATEGORIES,
    ROOM_TTL_MS,
    BEAT_MS,
    LEAD_MS,
    PLAYER_GONE_MS,
    HOST_GONE_MS,
    LOBBY_GONE_MS,
    MIN_REVEAL_SECONDS,
    MAX_REVEAL_SECONDS,
    DEFAULT_REVEAL_SECONDS,
  };

  root.QQ = root.QQ || {};
  root.QQ.partyRoom = partyRoom;
  if (isNode) module.exports = partyRoom;
})(typeof window !== "undefined" ? window : globalThis);
