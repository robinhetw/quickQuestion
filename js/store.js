// localStorage 與 sessionStorage 存取。儲存空間不可用或內容損壞時一律回傳預設值，不拋錯。
(function (root) {
  "use strict";

  const KEYS = {
    settings: "qq.settings",
    seen: "qq.seen",
    lastResult: "qq.lastResult",
    highScores: "highScores", // 舊版（不限時、滿分 100）的排行榜。練習模式不再寫入，紀錄頁唯讀顯示
    timedScores: "qq.timedScores", // 計時挑戰的排行榜（滿分 1000）
    game: "qq.game", // 進行中的個人遊戲，放在 sessionStorage：只屬於這個分頁
    stats: "qq.stats", // 紀錄頁：個人統計、雙人戰績、多人戰績、每日連續
    scoring: "qq.scoring", // 計時挑戰計分規則的版本，見 migrateScoring
  };
  const LANGS = ["zh", "en"];
  // 第一次來、還沒選過語言時，照瀏覽器的偏好語言決定：清單裡先出現中文就用中文，否則用英文。
  // 看不懂中文的人一進來就是英文，瀏覽器也就不會跳出翻譯。
  function browserLang() {
    const nav = root.navigator;
    const list = nav ? (nav.languages && nav.languages.length ? nav.languages : [nav.language]) : [];
    for (const tag of list) {
      const code = String(tag || "").toLowerCase();
      if (code.startsWith("zh")) return "zh";
      if (code.startsWith("en")) return "en";
    }
    return list.some(Boolean) ? "en" : "zh";
  }
  const DEFAULTS = { name: "", revealSeconds: 10, answerSeconds: 15, cards: true, autoNext: true, sound: true, music: true, musicVolume: 50, reactions: true, lang: browserLang(), category: "all" };
  const CATEGORIES = ["all", "taiwan", "general", "science", "geography", "history", "animals"];
  const MAX_NAME_LENGTH = 12;
  const MAX_HIGH_SCORES = 10;
  const POINTS = 10;
  const MAX_SCORE = 100;
  const MAX_TIMED_SCORE = 1000; // 10 題 × 最高 100 分（與 engine.MAX_TIMED_SCORE 相同）
  const MAX_TIMED_POINTS = 100; // 計時挑戰一題最多 100 分
  // 多人戰績裡 v9（有連對加成，最高 1340）記下的計分混戰／團隊對抗分數照樣保留，所以範圍放寬到舊的上限
  const MAX_PARTY_SCORE = 1500;
  const TIME_LIMIT_MS = 15000;
  const SCORING_VERSION = 2; // 2：v10 取消連對加成（滿分 1000）。沒有標記的是舊規則（滿分 1500）

  // 瀏覽器停用儲存時，連讀取 root.localStorage 都可能拋錯，所以放在 try 內。
  function read(key, area = "localStorage") {
    try {
      return JSON.parse(root[area].getItem(key));
    } catch (e) {
      return null;
    }
  }

  function write(key, value, area = "localStorage") {
    try {
      root[area].setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      return false;
    }
  }

  function isObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  // 接受數字與數字字串（表單值、舊版分數），其餘回 null。
  function toNumber(value) {
    if (typeof value === "string" ? value.trim() === "" : typeof value !== "number") return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  // 看不見、會改變文字方向或寬度為零的字元。ZWJ 與變體選擇符先留著，組合 emoji 需要。
  const HIDDEN_CHARS = /(?![\u200D\uFE0E\uFE0F])[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu;
  const EMOJI = "\\p{Extended_Pictographic}[\\uFE0E\\uFE0F\\p{Emoji_Modifier}]?";
  const EMOJI_SEQUENCE = `${EMOJI}(?:\\u200D${EMOJI})*`;
  const EMOJI_OR_JOINER = new RegExp(`(${EMOJI_SEQUENCE})|[\\u200D\\uFE0E\\uFE0F]`, "gu");
  const NAME_UNITS = new RegExp(`${EMOJI_SEQUENCE}|.`, "gu");

  function cleanName(value) {
    if (typeof value !== "string") return "";
    const text = value
      .replace(HIDDEN_CHARS, "")
      .replace(EMOJI_OR_JOINER, (match, emoji) => emoji || "") // 不在 emoji 裡的 ZWJ 拿掉
      .replace(/^[\s\p{M}]+/u, "")
      .replace(/(\p{M}{2})\p{M}+/gu, "$1"); // 疊太多附加符號會蓋到上下列
    let name = "";
    let length = 0;
    for (const unit of text.match(NAME_UNITS) || []) {
      length += Array.from(unit).length;
      if (length > MAX_NAME_LENGTH) break; // 組合 emoji 放不下就整個不要，不切一半
      name += unit;
    }
    return name.trim();
  }

  function cleanSeconds(value, min, max, fallback) {
    const number = toNumber(value);
    return number === null ? fallback : Math.min(max, Math.max(min, Math.round(number)));
  }

  // 合法的欄位採用 input，不合法或缺少的保留 base。
  function mergeSettings(base, input) {
    const source = isObject(input) ? input : {};
    const bool = (key) => (typeof source[key] === "boolean" ? source[key] : base[key]);
    return {
      name: typeof source.name === "string" ? cleanName(source.name) : base.name,
      revealSeconds: cleanSeconds(source.revealSeconds, 3, 30, base.revealSeconds),
      answerSeconds: cleanSeconds(source.answerSeconds, 5, 60, base.answerSeconds),
      cards: bool("cards"),
      autoNext: bool("autoNext"),
      sound: bool("sound"),
      music: bool("music"),
      musicVolume: cleanSeconds(source.musicVolume, 0, 100, base.musicVolume), // 0–100，取整並限制範圍
      reactions: bool("reactions"),
      lang: LANGS.includes(source.lang) ? source.lang : base.lang,
      category: CATEGORIES.includes(source.category) ? source.category : base.category,
    };
  }

  function getSettings() {
    return mergeSettings(DEFAULTS, read(KEYS.settings));
  }

  // 回傳是否真的存進去了
  function saveSettings(partial) {
    return write(KEYS.settings, mergeSettings(getSettings(), partial));
  }

  function cleanIds(ids) {
    return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
  }

  function getSeen() {
    return Array.from(new Set(cleanIds(read(KEYS.seen))));
  }

  function addSeen(ids) {
    write(KEYS.seen, Array.from(new Set(getSeen().concat(cleanIds(ids)))));
  }

  function isIntegerIn(value, min, max) {
    return Number.isInteger(value) && value >= min && value <= max;
  }

  function isScore(value) {
    return isIntegerIn(value, 0, MAX_SCORE) && value % POINTS === 0;
  }

  function isTimedScore(value) {
    return isIntegerIn(value, 0, MAX_TIMED_SCORE);
  }

  function isHistoryEntry(entry) {
    return isObject(entry) && typeof entry.questionId === "string" &&
      isIntegerIn(entry.chosenAnswerIndex, 0, 3) && typeof entry.correct === "boolean";
  }

  // 計時挑戰：多了用掉的毫秒數與這題分數；時間到的 chosenAnswerIndex 是 null
  function isTimedEntry(entry) {
    if (!isObject(entry) || typeof entry.questionId !== "string" || typeof entry.correct !== "boolean") return false;
    if (!isIntegerIn(entry.ms, 0, TIME_LIMIT_MS) || !isIntegerIn(entry.points, 0, MAX_TIMED_POINTS)) return false;
    if (entry.timedOut === true) return entry.chosenAnswerIndex === null && !entry.correct && entry.points === 0;
    return entry.timedOut === false && isIntegerIn(entry.chosenAnswerIndex, 0, 3) && (entry.correct || entry.points === 0);
  }

  function getLastResult() {
    const result = read(KEYS.lastResult);
    const timed = isObject(result) && result.mode === "timed";
    const history = isObject(result) && Array.isArray(result.history) ? result.history : [];
    const validScore = timed
      ? isTimedScore(result.score) && history.every(isTimedEntry) &&
        history.reduce((sum, entry) => sum + entry.points, 0) === result.score
      : isObject(result) && (result.mode === undefined || result.mode === "practice") && isScore(result.score) &&
        history.every(isHistoryEntry);
    const valid = validScore &&
      history.length > 0 &&
      result.total === result.history.length &&
      isIntegerIn(result.correctCount, 0, result.total) &&
      isIntegerIn(result.bestStreak, 0, result.correctCount) &&
      typeof result.cardUsed === "boolean";
    return valid ? result : null;
  }

  // 回傳是否真的存進去了；失敗時舊的結果還留在儲存空間裡
  function setLastResult(result) {
    return write(KEYS.lastResult, result === undefined ? null : result);
  }

  // 內容由 engine.restoreSolo 檢查
  // 練習與計時挑戰各有一格，開一種模式不會蓋掉另一種模式還沒打完的那局
  const gameKey = (mode) => (mode === "timed" ? KEYS.game + ".timed" : KEYS.game);
  const getGame = (mode) => read(gameKey(mode), "sessionStorage");
  const setGame = (game, mode) => write(gameKey(mode), game, "sessionStorage");

  function cleanCategory(value) {
    return CATEGORIES.includes(value) ? value : "all";
  }

  function rankScores(entries) {
    // sort 是穩定排序：同分時先達成的排前面。
    return entries.sort((a, b) => b.score - a.score).slice(0, MAX_HIGH_SCORES);
  }

  // 兩個排行榜格式相同，只有 key 與分數範圍不同
  function readBoard(key, valid) {
    const stored = read(key);
    if (!Array.isArray(stored)) return [];
    const entries = [];
    stored.forEach((item, index) => {
      const score = isObject(item) ? toNumber(item.score) : null;
      if (!valid(score)) return;
      entries.push({
        id: typeof item.id === "string" && item.id ? item.id : "legacy-" + index,
        name: cleanName(item.name),
        score,
        noCard: item.noCard === true,
        category: cleanCategory(item.category),
        date: typeof item.date === "string" ? item.date : null,
      });
    });
    return rankScores(entries);
  }

  // 舊版排行榜（練習模式以前的成績），只讀
  const getHighScores = () => readBoard(KEYS.highScores, isScore);
  const getTimedScores = () => readBoard(KEYS.timedScores, isTimedScore);

  // 存進計時挑戰排行榜。回傳 { id, rank }；沒進前 10 名或寫入失敗時 rank 是 null
  function addTimedScore({ name, score, noCard, category }) {
    const id = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
    const value = toNumber(score);
    if (!isTimedScore(value)) return { id, rank: null };

    const entry = {
      id,
      name: cleanName(name),
      score: value,
      noCard: noCard === true,
      category: cleanCategory(category),
      date: new Date().toISOString(),
    };
    const ranked = rankScores(getTimedScores().concat(entry));
    const position = ranked.indexOf(entry);
    if (position === -1 || !write(KEYS.timedScores, ranked)) return { id, rank: null };
    return { id, rank: position + 1 };
  }

  /* ---- 紀錄（qq.stats）：個人統計、雙人戰績、每日連續。格式不對的欄位歸零，不拋錯。 ----
     {
       solo: { games, answered, correct, bestStreak, timedBest, categories: { general: { answered, correct }, … }, lastKey },
       duel: { wins, losses, draws, recent: [{ opponent, opponentSeat, me, them, outcome, forfeit, date }], keys: [] },
       party: { games, wins, modes: { survival, scored, team }, survivalBest,
                recent: [{ mode, rank, players, outcome, survived | score, date }], keys: [] },
       days: { last: "YYYY-MM-DD"（本地日期）, current, best }
     }
     solo 包含練習與計時挑戰；timedBest 是計時挑戰的最高分。solo.lastKey、duel.keys、party.keys 用來避免同一局記兩次。
     party 是多人連線對戰（生存淘汰戰、計分混戰、團隊對抗）：outcome 是 win / loss / draw / wipeout（全軍覆沒），
     survivalBest 是生存戰撐過最多的題數；recent 的生存戰記 survived（撐過的題數），其他玩法記 score。
     舊資料缺少的分類（例如後來加的 taiwan）、欄位或整個 party 視為 0。 */
  const STAT_CATEGORIES = CATEGORIES.filter((name) => name !== "all");
  const OUTCOMES = ["win", "loss", "draw"];
  const MAX_RECENT_DUELS = 10;
  const MAX_DUEL_KEYS = 30;
  const DAY_FORMAT = /^\d{4}-\d{2}-\d{2}$/;
  const PARTY_MODES = ["survival", "scored", "team"];
  const PARTY_OUTCOMES = ["win", "loss", "draw", "wipeout"];
  const MAX_RECENT_PARTIES = 10;
  const MAX_PARTY_KEYS = 30;
  const MAX_PARTY_PLAYERS = 8;
  const MAX_SURVIVED = 9999;

  const count = (value) => (Number.isInteger(value) && value >= 0 ? value : 0);
  const objectOr = (value) => (isObject(value) ? value : {});

  function cleanTally(input) {
    const source = objectOr(input);
    const answered = count(source.answered);
    return { answered, correct: Math.min(count(source.correct), answered) };
  }

  function cleanDuelEntry(entry) {
    if (!isObject(entry) || !OUTCOMES.includes(entry.outcome)) return null;
    return {
      opponent: cleanName(entry.opponent), // 空字串代表對手沒填名字，顯示時換成「玩家 1／2」
      opponentSeat: entry.opponentSeat === "p1" ? "p1" : "p2",
      me: count(entry.me),
      them: count(entry.them),
      outcome: entry.outcome,
      forfeit: entry.forfeit === true,
      date: typeof entry.date === "string" ? entry.date : null,
    };
  }

  function cleanPartyEntry(entry) {
    if (!isObject(entry) || !PARTY_MODES.includes(entry.mode) || !PARTY_OUTCOMES.includes(entry.outcome)) return null;
    if (!isIntegerIn(entry.players, 2, MAX_PARTY_PLAYERS) || !isIntegerIn(entry.rank, 1, entry.players)) return null;
    const clean = { mode: entry.mode, rank: entry.rank, players: entry.players, outcome: entry.outcome };
    if (entry.mode === "survival") {
      if (!isIntegerIn(entry.survived, 0, MAX_SURVIVED) || (entry.outcome !== "win" && entry.outcome !== "loss" && entry.outcome !== "wipeout")) return null;
      clean.survived = entry.survived;
    } else {
      if (!isIntegerIn(entry.score, 0, MAX_PARTY_SCORE) || entry.outcome === "wipeout") return null;
      clean.score = entry.score;
    }
    clean.date = typeof entry.date === "string" ? entry.date : null;
    return clean;
  }

  function cleanParty(input) {
    const source = objectOr(input);
    const modes = objectOr(source.modes);
    const byMode = Object.fromEntries(PARTY_MODES.map((mode) => [mode, count(modes[mode])]));
    const games = Math.max(count(source.games), PARTY_MODES.reduce((sum, mode) => sum + byMode[mode], 0));
    return {
      games,
      wins: Math.min(count(source.wins), games),
      modes: byMode,
      survivalBest: Math.min(count(source.survivalBest), MAX_SURVIVED),
      recent: (Array.isArray(source.recent) ? source.recent : []).map(cleanPartyEntry).filter(Boolean).slice(0, MAX_RECENT_PARTIES),
      keys: cleanIds(source.keys).slice(-MAX_PARTY_KEYS),
    };
  }

  function cleanStats(input) {
    const source = objectOr(input);
    const solo = objectOr(source.solo);
    const duel = objectOr(source.duel);
    const days = objectOr(source.days);
    const categories = objectOr(solo.categories);
    const last = typeof days.last === "string" && DAY_FORMAT.test(days.last) ? days.last : null;
    const current = last ? count(days.current) : 0;
    return {
      solo: {
        games: count(solo.games),
        ...cleanTally(solo),
        bestStreak: count(solo.bestStreak),
        timedBest: Math.min(count(solo.timedBest), MAX_TIMED_SCORE),
        categories: Object.fromEntries(STAT_CATEGORIES.map((name) => [name, cleanTally(categories[name])])),
        lastKey: typeof solo.lastKey === "string" ? solo.lastKey : "",
      },
      duel: {
        wins: count(duel.wins),
        losses: count(duel.losses),
        draws: count(duel.draws),
        recent: (Array.isArray(duel.recent) ? duel.recent : []).map(cleanDuelEntry).filter(Boolean).slice(0, MAX_RECENT_DUELS),
        keys: cleanIds(duel.keys).slice(-MAX_DUEL_KEYS),
      },
      party: cleanParty(source.party),
      days: { last, current, best: Math.max(count(days.best), current) },
    };
  }

  // 本地日曆的日期，例如 "2026-12-23"
  function dayKey(date) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  const yesterdayOf = (date) => dayKey(new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1));

  // 今天完成了一局：同一天只算一次，隔天接著玩加一，中間漏掉一天就從 1 重來
  function playedOn(days, now) {
    const today = dayKey(now);
    if (days.last === today) return;
    days.current = days.last === yesterdayOf(now) ? days.current + 1 : 1;
    days.last = today;
    days.best = Math.max(days.best, days.current);
  }

  // 目前的連續天數：昨天之前就斷了的算 0（今天還沒玩不算斷）
  function currentStreak(stats, now = new Date()) {
    const { last, current } = stats.days;
    return last === dayKey(now) || last === yesterdayOf(now) ? current : 0;
  }

  function getStats() {
    return cleanStats(read(KEYS.stats));
  }

  const totalGames = (stats) => stats.solo.games + stats.duel.wins + stats.duel.losses + stats.duel.draws + stats.party.games;

  // answers：[{ correct, category }]；key 是這一局的識別，相同就不再記。timedScore：計時挑戰的總分（練習不給）。
  // 回傳是否記下並存進去了。
  function recordSolo({ answers, bestStreak, key, timedScore }, now = new Date()) {
    if (!Array.isArray(answers) || answers.length === 0) return false;
    const stats = getStats();
    if (key && stats.solo.lastKey === key) return false;
    const { solo } = stats;
    solo.games += 1;
    answers.forEach(({ correct, category }) => {
      const right = correct === true ? 1 : 0;
      solo.answered += 1;
      solo.correct += right;
      if (STAT_CATEGORIES.includes(category)) {
        solo.categories[category].answered += 1;
        solo.categories[category].correct += right;
      }
    });
    solo.bestStreak = Math.max(solo.bestStreak, count(bestStreak));
    if (isTimedScore(timedScore)) solo.timedBest = Math.max(solo.timedBest, timedScore);
    solo.lastKey = typeof key === "string" ? key : "";
    playedOn(stats.days, now);
    return write(KEYS.stats, stats);
  }

  // 雙方各記自己的角度。key 已經記過（重新整理、重畫）就不再記。回傳是否記下並存進去了。
  function recordDuel({ key, opponent, opponentSeat, me, them, outcome, forfeit }, now = new Date()) {
    if (typeof key !== "string" || !key) return false;
    const entry = cleanDuelEntry({ opponent, opponentSeat, me, them, outcome, forfeit, date: now.toISOString() });
    const stats = getStats();
    if (!entry || stats.duel.keys.includes(key)) return false;
    const { duel } = stats;
    duel[{ win: "wins", loss: "losses", draw: "draws" }[entry.outcome]] += 1;
    duel.recent = [entry].concat(duel.recent).slice(0, MAX_RECENT_DUELS);
    duel.keys = duel.keys.concat(key).slice(-MAX_DUEL_KEYS);
    playedOn(stats.days, now);
    return write(KEYS.stats, stats);
  }

  // 多人連線對戰：每支手機記自己的角度（party.recordFor 的結果加上 key）。key（房號:第幾局:開始時間）記過就不再記。
  // 回傳是否記下並存進去了。
  function recordParty({ key, mode, outcome, rank, players, survived, score }, now = new Date()) {
    if (typeof key !== "string" || !key) return false;
    const entry = cleanPartyEntry({ mode, outcome, rank, players, survived, score, date: now.toISOString() });
    const stats = getStats();
    if (!entry || stats.party.keys.includes(key)) return false;
    const { party } = stats;
    party.games += 1;
    if (entry.outcome === "win") party.wins += 1;
    party.modes[entry.mode] += 1;
    if (entry.mode === "survival") party.survivalBest = Math.max(party.survivalBest, entry.survived);
    party.recent = [entry].concat(party.recent).slice(0, MAX_RECENT_PARTIES);
    party.keys = party.keys.concat(key).slice(-MAX_PARTY_KEYS);
    playedOn(stats.days, now);
    return write(KEYS.stats, stats);
  }

  /* v10 取消連對加成：舊規則的計時挑戰排行榜（qq.timedScores）與計時挑戰最高分（qq.stats 的 solo.timedBest）
     不能和新分數比，只清一次。清完寫下 qq.scoring = 2，之後新規則的成績不會再被清。
     舊版不限時排行榜（highScores）、其他統計、多人與雙人戰績都不動。回傳這次有沒有清。 */
  function migrateScoring() {
    if (read(KEYS.scoring) === SCORING_VERSION) return false;
    try {
      root.localStorage.removeItem(KEYS.timedScores);
    } catch (e) { /* 儲存空間不可用：本來就讀不到舊排行榜 */ }
    const stored = read(KEYS.stats);
    if (isObject(stored) && isObject(stored.solo) && stored.solo.timedBest !== undefined) {
      stored.solo.timedBest = 0;
      write(KEYS.stats, stored);
    }
    const last = read(KEYS.lastResult);
    if (isObject(last) && last.mode === "timed") write(KEYS.lastResult, null); // 舊規則的成績不能再存進新排行榜
    write(KEYS.scoring, SCORING_VERSION);
    return true;
  }

  migrateScoring();

  const store = {
    cleanName,
    getSettings, saveSettings,
    getSeen, addSeen,
    getLastResult, setLastResult,
    getGame, setGame,
    getHighScores, getTimedScores, addTimedScore,
    getStats, recordSolo, recordDuel, recordParty, currentStreak, totalGames, dayKey, migrateScoring,
    STAT_CATEGORIES, MAX_TIMED_SCORE,
  };

  root.QQ = root.QQ || {};
  root.QQ.store = store;
  if (typeof module !== "undefined" && module.exports) module.exports = store;
})(typeof window !== "undefined" ? window : globalThis);
