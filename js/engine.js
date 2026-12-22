// 遊戲規則：純邏輯，不碰 DOM 與 localStorage。
(function (root) {
  "use strict";

  const QUESTIONS_PER_GAME = 10;
  const POINTS = 10;
  const CORRECT_ANSWER = 0; // 題庫中第 0 個答案永遠是正解
  const REMOVE_COUNT = 2;
  const CATEGORIES = ["general", "science", "geography", "history", "animals"]; // 另有 "all"（綜合）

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

  function createSolo({ bank, seenIds = [], cardsEnabled = true, rng = Math.random }) {
    const questions = pickQuestions(bank, QUESTIONS_PER_GAME, seenIds, rng);
    const phase = questions.length > 0 ? "answering" : "finished";
    return soloGame({ questions, usedQuestionIds: [], history: [], options: [], cards: [], phase, cardsEnabled }, { bank, seenIds, rng });
  }

  // snapshot 來自 game.snapshot()。內容不合法或題目已不存在時回 null。
  function restoreSolo({ snapshot, bank, seenIds = [], rng = Math.random }) {
    const start = readSnapshot(snapshot, bank);
    return start && soloGame(start, { bank, seenIds, rng });
  }

  const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  const isUniqueStrings = (value) =>
    Array.isArray(value) && value.every((item) => typeof item === "string") && new Set(value).size === value.length;

  function readSnapshot(snapshot, bank) {
    if (!isObject(snapshot)) return null;
    const { questionIds, usedQuestionIds, history, options, cards, phase, cardsEnabled } = snapshot;
    const revealed = phase === "revealed";
    if (!revealed && phase !== "answering") return null;
    if (typeof cardsEnabled !== "boolean") return null;
    if (!isUniqueStrings(questionIds) || questionIds.length > QUESTIONS_PER_GAME || !isUniqueStrings(usedQuestionIds)) return null;

    const byId = new Map(bank.map((question) => [question.id, question]));
    const questions = questionIds.map((id) => byId.get(id));
    if (!questions.every(Boolean)) return null;

    const validHistory = Array.isArray(history) && history.every((entry, i) =>
      isObject(entry) && entry.questionId === questionIds[i] &&
      [0, 1, 2, 3].includes(entry.chosenAnswerIndex) &&
      entry.correct === (entry.chosenAnswerIndex === CORRECT_ANSWER) && Array.isArray(entry.cards));
    if (!validHistory || !Array.isArray(cards)) return null;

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

    return {
      questions,
      usedQuestionIds: usedQuestionIds.slice(),
      history: history.map(({ questionId, chosenAnswerIndex, correct, cards: used }) =>
        ({ questionId, chosenAnswerIndex, correct, cards: used.slice() })),
      options: options.map(({ answerIndex, removed: gone }) =>
        ({ answerIndex, text: questions[index].answers[answerIndex], removed: gone })),
      cards: cards.slice(),
      phase,
      cardsEnabled,
    };
  }

  function soloGame(start, { bank, seenIds, rng }) {
    const { questions, history, cardsEnabled } = start;
    const usedQuestionIds = start.usedQuestionIds; // 實際出現過的題目，包含被換掉的
    const total = questions.length;

    let { options, phase } = start;
    let cards = start.cards; // 本題使用的救援卡
    let index = history.length - (phase === "revealed" ? 1 : 0);
    const played = history.flatMap((entry) => entry.cards).concat(cards);
    const cardsUsed = { remove: played.includes("remove"), swap: played.includes("swap") }; // 每種每局各一次
    let score = 0;
    let correctCount = 0;
    let streak = 0;
    let bestStreak = 0;
    history.forEach((entry) => tally(entry.correct));

    function tally(correct) {
      if (!correct) {
        streak = 0;
        return;
      }
      score += POINTS;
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
        return { phase, score, correctCount, streak, bestStreak, cardUsed: anyCardUsed(), cardsUsed: { ...cardsUsed }, cardsEnabled };
      },

      useCard(type) {
        if (phase !== "answering" || !cardsEnabled || cardsUsed[type]) return false;
        const applied =
          type === "remove" ? removeWrongOptions() :
          type === "swap" ? swapQuestion() :
          false;
        if (applied) {
          cards.push(type);
          cardsUsed[type] = true;
        }
        return applied;
      },

      answer(optionIndex) {
        const chosen = options[optionIndex];
        if (phase !== "answering" || !chosen || chosen.removed) return null;

        const correct = chosen.answerIndex === CORRECT_ANSWER;
        tally(correct);
        history.push({
          questionId: questions[index].id,
          chosenAnswerIndex: chosen.answerIndex,
          correct,
          cards,
        });
        phase = "revealed";
        return {
          correct,
          correctIndex: options.findIndex((o) => o.answerIndex === CORRECT_ANSWER),
          points: correct ? POINTS : 0,
        };
      },

      next() {
        if (phase !== "revealed") return false;
        if (index + 1 >= total) {
          phase = "finished";
          return false;
        }
        index++;
        cards = [];
        showQuestion();
        phase = "answering";
        return true;
      },

      // 可以直接 JSON 化；文字不存，還原時從題庫取。
      snapshot() {
        return {
          questionIds: questions.map((q) => q.id),
          usedQuestionIds: usedQuestionIds.slice(),
          history: history.map((h) => ({ ...h, cards: h.cards.slice() })),
          options: options.map(({ answerIndex, removed }) => ({ answerIndex, removed })),
          cards: cards.slice(),
          phase,
          cardsEnabled,
        };
      },

      result() {
        return {
          score,
          correctCount,
          total,
          bestStreak,
          cardUsed: anyCardUsed(),
          usedQuestionIds: usedQuestionIds.slice(),
          history: history.map((h) => ({ ...h, cards: h.cards.slice() })),
        };
      },
    };
  }

  const engine = { QUESTIONS_PER_GAME, POINTS, CATEGORIES, shuffle, bankFor, pickQuestions, createSolo, restoreSolo };

  root.QQ = root.QQ || {};
  root.QQ.engine = engine;
  if (typeof module !== "undefined" && module.exports) module.exports = engine;
})(typeof window !== "undefined" ? window : globalThis);
