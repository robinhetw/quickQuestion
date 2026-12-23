// 遊戲規則：純邏輯，不碰 DOM 與 localStorage。
(function (root) {
  "use strict";

  const QUESTIONS_PER_GAME = 10;
  const POINTS = 10;
  const CORRECT_ANSWER = 0; // 題庫中第 0 個答案永遠是正解
  const REMOVE_COUNT = 2;
  const CATEGORIES = ["taiwan", "general", "science", "geography", "history", "animals"]; // 另有 "all"（綜合）
  const MODES = ["practice", "timed"];

  /* 計時挑戰：每題 15 秒，答對得 50 + round(50 × 剩餘時間 / 15 秒)，也就是 50–100 分。
     連對加成看「含這一題」的連對數：3–4 題 ×1.2、5 題以上 ×1.5；這一題用了救援卡就沒有加成（連對照算）。
     答錯與時間到都是 0 分、連對歸零。截止時間用牆上時鐘（Date.now）記，切走分頁也照樣倒數。 */
  const TIME_LIMIT_MS = 15000;
  const TIMED_BASE = 50;
  const TIMED_SPEED = 50;
  const RESTORE_SLACK_MS = 1000; // 還原時容許的時鐘誤差

  const clampMs = (ms) => Math.min(TIME_LIMIT_MS, Math.max(0, Math.round(ms)));

  function streakMultiplier(streak, cardUsed) {
    if (cardUsed) return 1;
    return streak >= 5 ? 1.5 : streak >= 3 ? 1.2 : 1;
  }

  // remainingMs：作答當下剩下的毫秒數；streak：含這一題的連對數
  function timedPoints(remainingMs, streak, cardUsed) {
    const base = TIMED_BASE + Math.round((TIMED_SPEED * clampMs(remainingMs)) / TIME_LIMIT_MS);
    return Math.round(base * streakMultiplier(streak, cardUsed));
  }

  function shuffle(array, rng = Math.random) {
    const result = array.slice();
    for (let i = result.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  }

  // 不認得的分類視為 all。
  function bankFor(bank, category) {
    return CATEGORIES.includes(category) ? bank.filter((q) => q.category === category) : bank.slice();
  }

  // 沒看過的優先，不足時用看過的補；最後再洗牌，避免看過的題目總是排在後面。
  function pickQuestions(bank, count, seenIds, rng = Math.random) {
    const seen = new Set(seenIds || []);
    const unseen = shuffle(bank.filter((q) => !seen.has(q.id)), rng);
    const repeats = shuffle(bank.filter((q) => seen.has(q.id)), rng);
    return shuffle(unseen.concat(repeats).slice(0, count), rng);
  }

  // mode："practice"（不限時，預設）或 "timed"（計時挑戰）。now 是 Date.now() 的毫秒數，計時挑戰用來定截止時間。
  function createSolo({ bank, seenIds = [], cardsEnabled = true, rng = Math.random, mode = "practice", now = Date.now() }) {
    if (!MODES.includes(mode)) mode = "practice";
    const questions = pickQuestions(bank, QUESTIONS_PER_GAME, seenIds, rng);
    const phase = questions.length > 0 ? "answering" : "finished";
    const start = { questions, usedQuestionIds: [], history: [], options: [], cards: [], phase, cardsEnabled };
    if (mode === "timed") Object.assign(start, { mode, deadline: now + TIME_LIMIT_MS });
    return soloGame(start, { bank, seenIds, rng });
  }

  // snapshot 來自 game.snapshot()。內容不合法或題目已不存在時回 null。
  // 計時挑戰的截止時間不能比 now 晚超過一題的時間；已經過了的由畫面接著判定時間到。
  function restoreSolo({ snapshot, bank, seenIds = [], rng = Math.random, now = Date.now() }) {
    const start = readSnapshot(snapshot, bank, now);
    return start && soloGame(start, { bank, seenIds, rng });
  }

  const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  const isUniqueStrings = (value) =>
    Array.isArray(value) && value.every((item) => typeof item === "string") && new Set(value).size === value.length;

  // 計時挑戰的每一題：ms 是用掉的毫秒數，points 要和 ms、連對、救援卡算出來的一致
  function validTimedHistory(history) {
    let streak = 0;
    return history.every((entry) => {
      if (!Number.isInteger(entry.ms) || entry.ms < 0 || entry.ms > TIME_LIMIT_MS || typeof entry.timedOut !== "boolean") return false;
      if (entry.timedOut) {
        streak = 0;
        return entry.chosenAnswerIndex === null && entry.correct === false && entry.ms === TIME_LIMIT_MS && entry.points === 0;
      }
      if (!entry.correct) {
        streak = 0;
        return entry.points === 0;
      }
      streak++;
      return entry.points === timedPoints(TIME_LIMIT_MS - entry.ms, streak, entry.cards.length > 0);
    });
  }

  function readSnapshot(snapshot, bank, now) {
    if (!isObject(snapshot)) return null;
    const { questionIds, usedQuestionIds, history, options, cards, phase, cardsEnabled, mode, deadline } = snapshot;
    const timed = mode === "timed";
    if (mode !== undefined && !timed) return null;
    if (timed ? !(Number.isInteger(deadline) && deadline <= now + TIME_LIMIT_MS + RESTORE_SLACK_MS) : deadline !== undefined) return null;
    const revealed = phase === "revealed";
    if (!revealed && phase !== "answering") return null;
    if (typeof cardsEnabled !== "boolean") return null;
    if (!isUniqueStrings(questionIds) || questionIds.length > QUESTIONS_PER_GAME || !isUniqueStrings(usedQuestionIds)) return null;

    const byId = new Map(bank.map((question) => [question.id, question]));
    const questions = questionIds.map((id) => byId.get(id));
    if (!questions.every(Boolean)) return null;

    const validHistory = Array.isArray(history) && history.every((entry, i) =>
      isObject(entry) && entry.questionId === questionIds[i] &&
      ([0, 1, 2, 3].includes(entry.chosenAnswerIndex) || (timed && entry.timedOut === true && entry.chosenAnswerIndex === null)) &&
      entry.correct === (entry.chosenAnswerIndex === CORRECT_ANSWER) && Array.isArray(entry.cards));
    if (!validHistory || !Array.isArray(cards)) return null;
    if (timed && !validTimedHistory(history)) return null;

    // 每種卡整局最多一次
    const index = history.length - (revealed ? 1 : 0);
    const played = history.slice(0, index).flatMap((entry) => entry.cards).concat(cards);
    if (!played.every((card) => card === "remove" || card === "swap") || !isUniqueStrings(played)) return null;
    if (played.length > 0 && !cardsEnabled) return null;

    // 出現過的題目：到目前為止的每一題，加上被換掉的那題
    if (index < 0 || index >= questions.length) return null;
    if (usedQuestionIds.length !== index + 1 + (played.includes("swap") ? 1 : 0)) return null;
    if (!questionIds.slice(0, index + 1).every((id) => usedQuestionIds.includes(id))) return null;

    const validOptions = Array.isArray(options) && options.length === 4 &&
      options.every((option) => isObject(option) && typeof option.removed === "boolean") &&
      [0, 1, 2, 3].every((answerIndex) => options.some((option) => option.answerIndex === answerIndex));
    if (!validOptions) return null;
    const removed = options.filter((option) => option.removed).map((option) => option.answerIndex);
    // 先刪去再換題時，新題目沒有被刪掉的選項
    const expectRemoved = cards.includes("remove") && cards[cards.length - 1] === "remove" ? REMOVE_COUNT : 0;
    if (removed.length !== expectRemoved || removed.includes(CORRECT_ANSWER)) return null;
    if (revealed) {
      const last = history[index];
      if (removed.includes(last.chosenAnswerIndex) || last.cards.join() !== cards.join()) return null;
    }

    const start = {
      questions,
      usedQuestionIds: usedQuestionIds.slice(),
      history: history.map(({ questionId, chosenAnswerIndex, correct, cards: used, ms, points, timedOut }) =>
        timed
          ? { questionId, chosenAnswerIndex, correct, cards: used.slice(), ms, points, timedOut }
          : { questionId, chosenAnswerIndex, correct, cards: used.slice() }),
      options: options.map(({ answerIndex, removed: gone }) =>
        ({ answerIndex, text: questions[index].answers[answerIndex], removed: gone })),
      cards: cards.slice(),
      phase,
      cardsEnabled,
    };
    if (timed) Object.assign(start, { mode, deadline });
    return start;
  }

  function soloGame(start, { bank, seenIds, rng }) {
    const { questions, history, cardsEnabled } = start;
    const usedQuestionIds = start.usedQuestionIds; // 實際出現過的題目，包含被換掉的
    const total = questions.length;
    const timed = start.mode === "timed";
    let deadline = start.deadline; // 計時挑戰：這一題的截止時間（Date.now 毫秒）

    let { options, phase } = start;
    let cards = start.cards; // 本題使用的救援卡
    let index = history.length - (phase === "revealed" ? 1 : 0);
    const played = history.flatMap((entry) => entry.cards).concat(cards);
    const cardsUsed = { remove: played.includes("remove"), swap: played.includes("swap") }; // 每種每局各一次
    let score = 0;
    let correctCount = 0;
    let streak = 0;
    let bestStreak = 0;
    history.forEach((entry) => tally(entry.correct, entry.points));

    function tally(correct, points) {
      if (!correct) {
        streak = 0;
        return;
      }
      score += timed ? points : POINTS;
      correctCount++;
      streak++;
      bestStreak = Math.max(bestStreak, streak);
    }

    function showQuestion() {
      const question = questions[index];
      usedQuestionIds.push(question.id);
      options = shuffle(question.answers.map((text, answerIndex) => ({ answerIndex, text, removed: false })), rng);
    }

    function removeWrongOptions() {
      const wrong = options.filter((o) => o.answerIndex !== CORRECT_ANSWER);
      shuffle(wrong, rng).slice(0, REMOVE_COUNT).forEach((o) => { o.removed = true; });
      return true;
    }

    function swapQuestion() {
      // 已排入本局但還沒出現的題目也要排除，否則後面會重複。
      const taken = new Set(usedQuestionIds.concat(questions.map((q) => q.id)));
      const [replacement] = pickQuestions(bank.filter((q) => !taken.has(q.id)), 1, seenIds, rng);
      if (!replacement) return false;
      questions[index] = replacement;
      showQuestion();
      return true;
    }

    const anyCardUsed = () => cardsUsed.remove || cardsUsed.swap;
    const timeLeft = (now) => clampMs(deadline - now);
    const expired = (now) => timed && now > deadline;

    // 計時挑戰作答或時間到：記下用掉的時間與這一題的分數
    function record(chosen, now) {
      const correct = Boolean(chosen) && chosen.answerIndex === CORRECT_ANSWER;
      const entry = { questionId: questions[index].id, chosenAnswerIndex: chosen ? chosen.answerIndex : null, correct, cards };
      let points = correct ? POINTS : 0;
      let multiplier = 1;
      if (timed) {
        const remaining = chosen ? timeLeft(now) : 0;
        const nextStreak = correct ? streak + 1 : 0;
        multiplier = correct ? streakMultiplier(nextStreak, cards.length > 0) : 1;
        points = correct ? timedPoints(remaining, nextStreak, cards.length > 0) : 0;
        Object.assign(entry, { ms: TIME_LIMIT_MS - remaining, points, timedOut: !chosen });
      }
      tally(correct, points);
      history.push(entry);
      phase = "revealed";
      const outcome = { correct, correctIndex: options.findIndex((o) => o.answerIndex === CORRECT_ANSWER), points };
      if (timed) Object.assign(outcome, { timedOut: !chosen, multiplier, ms: entry.ms });
      return outcome;
    }

    if (total > 0 && options.length === 0) showQuestion();

    return {
      // 結束後仍回傳最後一題；只有題庫為空時是 null。
      current() {
        if (total === 0) return null;
        return {
          question: questions[index],
          options: options.map((o) => ({ ...o })),
          number: index + 1,
          total,
        };
      },

      state() {
        const state = { phase, score, correctCount, streak, bestStreak, cardUsed: anyCardUsed(), cardsUsed: { ...cardsUsed }, cardsEnabled };
        if (timed) Object.assign(state, { mode: "timed", deadline });
        return state;
      },

      // 計時挑戰：這一題還剩幾毫秒（0–15000）；不限時或已作答時是 null
      remaining(now = Date.now()) {
        return timed && phase === "answering" ? timeLeft(now) : null;
      },

      // 換題卡換來的新題目重新計時 15 秒；刪去卡不影響時間。時間到之後不能用卡。
      useCard(type, now = Date.now()) {
        if (phase !== "answering" || !cardsEnabled || cardsUsed[type] || expired(now)) return false;
        const applied =
          type === "remove" ? removeWrongOptions() :
          type === "swap" ? swapQuestion() :
          false;
        if (applied) {
          cards.push(type);
          cardsUsed[type] = true;
          if (timed && type === "swap") deadline = now + TIME_LIMIT_MS;
        }
        return applied;
      },

      // 回傳 { correct, correctIndex, points }；計時挑戰另有 timedOut、multiplier、ms。
      // 計時挑戰超過截止時間才作答，算時間到。
      answer(optionIndex, now = Date.now()) {
        const chosen = options[optionIndex];
        if (phase !== "answering" || !chosen || chosen.removed) return null;
        return record(expired(now) ? null : chosen, now);
      },

      // 計時挑戰：時間到（算答錯）。還沒到截止時間、或不是計時挑戰時回 null。
      timeout(now = Date.now()) {
        if (!timed || phase !== "answering" || now < deadline) return null;
        return record(null, now);
      },

      next(now = Date.now()) {
        if (phase !== "revealed") return false;
        if (index + 1 >= total) {
          phase = "finished";
          return false;
        }
        index++;
        cards = [];
        showQuestion();
        phase = "answering";
        if (timed) deadline = now + TIME_LIMIT_MS;
        return true;
      },

      // 可以直接 JSON 化；文字不存，還原時從題庫取。
      snapshot() {
        const snapshot = {
          questionIds: questions.map((q) => q.id),
          usedQuestionIds: usedQuestionIds.slice(),
          history: history.map((h) => ({ ...h, cards: h.cards.slice() })),
          options: options.map(({ answerIndex, removed }) => ({ answerIndex, removed })),
          cards: cards.slice(),
          phase,
          cardsEnabled,
        };
        if (timed) Object.assign(snapshot, { mode: "timed", deadline });
        return snapshot;
      },

      result() {
        const result = {
          score,
          correctCount,
          total,
          bestStreak,
          cardUsed: anyCardUsed(),
          usedQuestionIds: usedQuestionIds.slice(),
          history: history.map((h) => ({ ...h, cards: h.cards.slice() })),
        };
        if (timed) result.mode = "timed";
        return result;
      },
    };
  }

  const MAX_TIMED_SCORE = QUESTIONS_PER_GAME * timedPoints(TIME_LIMIT_MS, 5, false); // 1500

  const engine = {
    QUESTIONS_PER_GAME, POINTS, CATEGORIES, MODES, TIME_LIMIT_MS, MAX_TIMED_SCORE,
    shuffle, bankFor, pickQuestions, createSolo, restoreSolo, timedPoints, streakMultiplier,
  };

  root.QQ = root.QQ || {};
  root.QQ.engine = engine;
  if (typeof module !== "undefined" && module.exports) module.exports = engine;
})(typeof window !== "undefined" ? window : globalThis);
