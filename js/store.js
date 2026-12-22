// localStorage 與 sessionStorage 存取。儲存空間不可用或內容損壞時一律回傳預設值，不拋錯。
(function (root) {
  "use strict";

  const KEYS = {
    settings: "qq.settings",
    seen: "qq.seen",
    lastResult: "qq.lastResult",
    highScores: "highScores", // 沿用舊版的 key，保留既有紀錄
    game: "qq.game", // 進行中的個人遊戲，放在 sessionStorage：只屬於這個分頁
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
  const DEFAULTS = { name: "", revealSeconds: 10, answerSeconds: 15, cards: true, sound: true, music: true, musicVolume: 50, reactions: true, lang: browserLang(), category: "all" };
  const CATEGORIES = ["all", "general", "science", "geography", "history", "animals"];
  const MAX_NAME_LENGTH = 12;
  const MAX_HIGH_SCORES = 10;
  const POINTS = 10;
  const MAX_SCORE = 100;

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

  function isHistoryEntry(entry) {
    return isObject(entry) && typeof entry.questionId === "string" &&
      isIntegerIn(entry.chosenAnswerIndex, 0, 3) && typeof entry.correct === "boolean";
  }

  function getLastResult() {
    const result = read(KEYS.lastResult);
    const valid = isObject(result) && isScore(result.score) &&
      Array.isArray(result.history) && result.history.length > 0 && result.history.every(isHistoryEntry) &&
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
  const getGame = () => read(KEYS.game, "sessionStorage");
  const setGame = (game) => write(KEYS.game, game, "sessionStorage");

  function cleanCategory(value) {
    return CATEGORIES.includes(value) ? value : "all";
  }

  function rankScores(entries) {
    // sort 是穩定排序：同分時先達成的排前面。
    return entries.sort((a, b) => b.score - a.score).slice(0, MAX_HIGH_SCORES);
  }

  function getHighScores() {
    const stored = read(KEYS.highScores);
    if (!Array.isArray(stored)) return [];
    const entries = [];
    stored.forEach((item, index) => {
      const score = isObject(item) ? toNumber(item.score) : null;
      if (!isScore(score)) return;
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

  function addHighScore({ name, score, noCard, category }) {
    const id = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
    const value = toNumber(score);
    if (!isScore(value)) return { id, rank: null };

    const entry = {
      id,
      name: cleanName(name),
      score: value,
      noCard: noCard === true,
      category: cleanCategory(category),
      date: new Date().toISOString(),
    };
    const ranked = rankScores(getHighScores().concat(entry));
    const position = ranked.indexOf(entry);
    if (position === -1 || !write(KEYS.highScores, ranked)) return { id, rank: null };
    return { id, rank: position + 1 };
  }

  const store = {
    cleanName,
    getSettings, saveSettings,
    getSeen, addSeen,
    getLastResult, setLastResult,
    getGame, setGame,
    getHighScores, addHighScore,
  };

  root.QQ = root.QQ || {};
  root.QQ.store = store;
  if (typeof module !== "undefined" && module.exports) module.exports = store;
})(typeof window !== "undefined" ? window : globalThis);
