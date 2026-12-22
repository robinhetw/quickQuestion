// 遊戲規則：純邏輯，不碰 DOM 與 localStorage。
(function (root) {
  "use strict";

  const QUESTIONS_PER_GAME = 10;
  const POINTS = 10;
  const CORRECT_ANSWER = 0; // 題庫中第 0 個答案永遠是正解
  const REMOVE_COUNT = 2;

  function shuffle(array, rng = Math.random) {
    const result = array.slice();
    for (let i = result.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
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
    const total = questions.length;
    const usedQuestionIds = []; // 實際出現過的題目，包含被換掉的
    const history = [];

    let index = 0;
    let phase = total > 0 ? "answering" : "finished";
    let options = [];
    let cards = []; // 本題使用的救援卡
    const cardsUsed = { remove: false, swap: false }; // 每種每局各一次
    let score = 0;
    let correctCount = 0;
    let streak = 0;
    let bestStreak = 0;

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

    if (total > 0) showQuestion();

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
        const points = correct ? POINTS : 0;
        score += points;
        if (correct) {
          correctCount++;
          streak++;
          bestStreak = Math.max(bestStreak, streak);
        } else {
          streak = 0;
        }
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
          points,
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

  const engine = { QUESTIONS_PER_GAME, POINTS, shuffle, pickQuestions, createSolo };

  root.QQ = root.QQ || {};
  root.QQ.engine = engine;
  if (typeof module !== "undefined" && module.exports) module.exports = engine;
})(typeof window !== "undefined" ? window : globalThis);
