// 雙人對戰規則：狀態 + 事件 → 新狀態。不碰 DOM、網路、計時器與系統時間。
//
// 狀態裡不放 null、undefined、空陣列或空物件（Firebase 會丟掉它們）：
// 還沒發生的事就是「沒有那個欄位」，例如第一題公布前沒有 history、未用卡的玩家沒有 cards。
(function (root) {
  "use strict";

  const engine = typeof module !== "undefined" && module.exports ? require("./engine.js") : root.QQ.engine;

  const { POINTS, QUESTIONS_PER_GAME } = engine;
  const OVERTIME_QUESTIONS = 3;
  const SPEED_BONUS = 5;
  const CORRECT_ANSWER = 0; // 題庫中第 0 個答案永遠是正解
  const REMOVE_COUNT = 2;
  const COMEBACK_DEFICIT = 20;
  const MAX_TITLES = 3;

  const INTRO_MS = 2000;
  const GRACE_MS = 1500; // 截止時間多留給網路傳輸的時間，畫面倒數要扣掉
  const BUZZ_COUNTDOWN_MS = 3000; // 題目出現後倒數 3、2、1 才開放搶答；搶答的 elapsedMs 從開放時起算
  const BUZZ_WINDOW_MS = 1000;
  const BUZZ_ANSWER_MS = 5000; // 搶到者與補答者的作答時間
  const EXTRA_TIME_MS = 10000;

  const PLAYERS = ["p1", "p2"];
  const CARDS = { sync: ["remove", "time", "double"], buzz: ["remove", "double"] };

  const opponent = (player) => (player === "p1" ? "p2" : "p1");
  const isDuration = (value) => Number.isFinite(value) && value >= 0;
  const historyOf = (state) => state.history || [];
  const turnOf = (state, player) => (state.turn && state.turn[player]) || {};
  const cardsOf = (state, player) => turnOf(state, player).cards || {}; // 本題用的卡
  const hasAnswered = (state, player) => turnOf(state, player).option !== undefined;
  const isFinalQuestion = (state) => state.questionIndex === state.regularCount - 1;

  function updateTurn(state, player, changes) {
    state.turn[player] = { ...turnOf(state, player), ...changes };
  }

  // ---- 時間 ----

  function answerLimitMs(state, player) {
    return state.settings.answerSeconds * 1000 + (cardsOf(state, player).time ? EXTRA_TIME_MS : 0);
  }

  const opensAt = (state) => state.turn.startedAt + (state.mode === "buzz" ? BUZZ_COUNTDOWN_MS : 0);
  const answerCutoff = (state, player) => opensAt(state) + answerLimitMs(state, player) + GRACE_MS;

  // 題目階段：玩家自己量的時間與裁判收到的時間都要在期限內。
  function inTime(state, event) {
    return event.elapsedMs <= answerLimitMs(state, event.player) && event.now < answerCutoff(state, event.player);
  }

  // ---- 階段轉換（只改已複製的 state）----

  function openQuestion(state, now) {
    state.phase = "question";
    state.turn = { startedAt: now };
    state.deadline = answerCutoff(state, "p1");
  }

  function beginQuestion(state, index, now) {
    state.questionIndex = index;
    delete state.turn;
    if (isFinalQuestion(state)) {
      state.phase = "intro";
      state.deadline = now + INTRO_MS;
    } else {
      openQuestion(state, now);
    }
  }

  function finish(state) {
    state.phase = "finished";
    delete state.turn;
    delete state.deadline;
  }

  function giveAnswerRight(state, phase, now) {
    state.phase = phase;
    state.deadline = now + BUZZ_ANSWER_MS + GRACE_MS;
  }

  // 結算本題並公布答案。
  function reveal(state, now) {
    const question = state.questions[state.questionIndex];
    const isCorrect = (p) => hasAnswered(state, p) && question.options[turnOf(state, p).option] === CORRECT_ANSWER;
    const bothCorrect = PLAYERS.every(isCorrect); // 搶答一題最多一人答對，不會有較快加分
    const multiplier = isFinalQuestion(state) ? 2 : 1;

    const round = { questionId: question.id };
    if (state.turn.buzzer) round.buzzer = state.turn.buzzer;
    for (const player of PLAYERS) {
      const { option, elapsedMs, cards } = turnOf(state, player);
      const { double, remove } = cardsOf(state, player);
      const correct = isCorrect(player);
      let points = correct ? POINTS * (double ? 2 : 1) : 0;
      if (bothCorrect && !remove && elapsedMs < turnOf(state, opponent(player)).elapsedMs) points += SPEED_BONUS;
      points *= multiplier;

      state.players[player].score += points;
      round[player] = { correct, points };
      if (option !== undefined) Object.assign(round[player], { option, elapsedMs });
      if (cards) round[player].cards = cards;
    }
    state.history = historyOf(state).concat(round);
    state.phase = "reveal";
    state.deadline = now + state.settings.revealSeconds * 1000;
  }

  function nextQuestion(state, now) {
    const next = state.questionIndex + 1;
    const tied = state.players.p1.score === state.players.p2.score;
    if (next >= state.questions.length || (next >= state.regularCount && !tied)) finish(state);
    else beginQuestion(state, next, now);
  }

  // ---- 事件：can 判斷是否合法，apply 修改已複製的 state ----

  const handlers = {
    tick: {
      can: (state, event) => event.now >= state.deadline,
      apply(state, { now }) {
        if (state.phase === "intro") openQuestion(state, now);
        else if (state.phase === "reveal") nextQuestion(state, now);
        else if (state.phase === "buzzed") giveAnswerRight(state, "steal", now);
        else if (state.phase === "question" && state.turn.buzzer) giveAnswerRight(state, "buzzed", now);
        else reveal(state, now);
      },
    },

    forfeit: {
      can: () => true,
      apply(state, { player }) {
        state.forfeit = player;
        finish(state);
      },
    },

    ready: {
      can: (state, { player }) => state.phase === "reveal" && !turnOf(state, player).ready,
      apply(state, { player, now }) {
        updateTurn(state, player, { ready: true });
        if (PLAYERS.every((p) => turnOf(state, p).ready)) nextQuestion(state, now);
      },
    },

    buzz: {
      can: (state, event) =>
        state.mode === "buzz" && state.phase === "question" && isDuration(event.elapsedMs) && event.now >= opensAt(state) &&
        event.elapsedMs <= answerLimitMs(state, event.player) && turnOf(state, event.player).buzzMs === undefined,
      apply(state, { player, elapsedMs, now }) {
        const { buzzer } = state.turn;
        if (!buzzer) state.deadline = now + BUZZ_WINDOW_MS;
        if (!buzzer || elapsedMs < turnOf(state, buzzer).buzzMs) state.turn.buzzer = player;
        updateTurn(state, player, { buzzMs: elapsedMs });
      },
    },

    pass: {
      can: (state, { player }) => state.phase === "steal" && player === opponent(state.turn.buzzer),
      apply: (state, { now }) => reveal(state, now),
    },

    card: {
      can(state, event) {
        const { player, card } = event;
        if (!state.settings.cards || !CARDS[state.mode].includes(card) || !isDuration(event.elapsedMs)) return false;
        if ((state.players[player].cards || {})[card]) return false; // 每種卡每局一次
        if (state.questionIndex >= state.regularCount) return false;
        if (card === "double" && isFinalQuestion(state)) return false;
        if (state.mode === "buzz") return state.phase === "buzzed" && player === state.turn.buzzer;
        return state.phase === "question" && !hasAnswered(state, player) && inTime(state, event);
      },
      apply(state, { player, card }) {
        state.players[player].cards = { ...state.players[player].cards, [card]: true };
        updateTurn(state, player, { cards: { ...cardsOf(state, player), [card]: true } });
        if (card === "remove") updateTurn(state, player, { removed: state.questions[state.questionIndex].removable.slice() });
        if (card === "time") state.deadline = Math.max(state.deadline, answerCutoff(state, player));
      },
    },

    answer: {
      can(state, event) {
        const { player, option } = event;
        const { options } = state.questions[state.questionIndex];
        if (!isDuration(event.elapsedMs) || !Number.isInteger(option) || option < 0 || option >= options.length) return false;
        if ((turnOf(state, player).removed || []).includes(option)) return false;
        if (state.phase === "buzzed") return player === state.turn.buzzer;
        if (state.phase === "steal") return player === opponent(state.turn.buzzer) && option !== state.turn.struck;
        return state.mode === "sync" && state.phase === "question" && !hasAnswered(state, player) && inTime(state, event);
      },
      apply(state, { player, option, elapsedMs, now }) {
        updateTurn(state, player, { option, elapsedMs });
        if (state.phase === "question") {
          // 只等還沒作答的人；對手若已超過自己的時限就不必再等。
          const waiting = PLAYERS.filter((p) => !hasAnswered(state, p) && now < answerCutoff(state, p));
          if (waiting.length) state.deadline = answerCutoff(state, waiting[0]);
          else reveal(state, now);
        } else if (state.phase === "buzzed" && state.questions[state.questionIndex].options[option] !== CORRECT_ANSWER) {
          state.turn.struck = option;
          giveAnswerRight(state, "steal", now);
        } else {
          reveal(state, now);
        }
      },
    },
  };

  function isAcceptable(state, event) {
    if (!event || state.phase === "finished" || !Number.isFinite(event.now)) return false;
    if (!Object.prototype.hasOwnProperty.call(handlers, event.type)) return false;
    if (event.type !== "tick" && !PLAYERS.includes(event.player)) return false;
    if (event.type !== "forfeit") { // 斷線與題號無關，永遠有效
      const indexOptional = event.type === "tick" && event.questionIndex === undefined;
      if (!indexOptional && event.questionIndex !== state.questionIndex) return false;
      // 截止後只有 tick 能推進，遲到的操作一律不算。
      if (event.type !== "tick" && event.now >= state.deadline) return false;
    }
    return handlers[event.type].can(state, event);
  }

  function reduce(state, event) {
    if (!isAcceptable(state, event)) return state;
    const next = JSON.parse(JSON.stringify(state));
    handlers[event.type].apply(next, event);
    return next;
  }

  function create({ mode, bank, seenIds = [], settings = {}, rng = Math.random, now }) {
    const questions = engine
      .pickQuestions(bank, QUESTIONS_PER_GAME + OVERTIME_QUESTIONS, seenIds, rng)
      .map((question) => {
        const options = engine.shuffle(question.answers.map((_, answerIndex) => answerIndex), rng);
        const wrong = options.map((_, i) => i).filter((i) => options[i] !== CORRECT_ANSWER);
        // 刪去卡會刪掉的選項先抽好，reduce 才不需要亂數。
        return { id: question.id, options, removable: engine.shuffle(wrong, rng).slice(0, REMOVE_COUNT) };
      });
    if (questions.length === 0) throw new Error("duel: empty question bank");

    const state = {
      mode,
      settings: {
        answerSeconds: settings.answerSeconds ?? 15,
        revealSeconds: settings.revealSeconds ?? 10,
        cards: settings.cards !== false,
      },
      questions,
      regularCount: Math.min(QUESTIONS_PER_GAME, questions.length),
      players: { p1: { score: 0 }, p2: { score: 0 } },
    };
    beginQuestion(state, 0, now);
    return state;
  }

  // ---- 結算 ----

  function playerStats(state, player) {
    const rounds = historyOf(state);
    let streak = 0;
    let bestStreak = 0;
    let deficit = 0;
    let worstDeficit = 0;
    let attempts = 0;
    let best = null;
    const correctMs = [];
    const answeredMs = [];

    for (const round of rounds) {
      const mine = round[player];
      const answered = mine.option !== undefined;
      if (answered) answeredMs.push(mine.elapsedMs);
      // 同步每題都算；搶答只算自己搶到或補答的題目。
      if (state.mode === "sync" || round.buzzer === player || answered) attempts++;
      if (mine.correct) {
        correctMs.push(mine.elapsedMs);
        streak++;
        bestStreak = Math.max(bestStreak, streak);
        const better = !best || mine.points > best.points || (mine.points === best.points && mine.elapsedMs < best.elapsedMs);
        if (better) best = { ...mine, questionId: round.questionId };
      } else {
        streak = 0;
      }
      deficit += round[opponent(player)].points - mine.points;
      worstDeficit = Math.max(worstDeficit, deficit);
    }

    return {
      score: state.players[player].score,
      correctCount: correctMs.length,
      bestStreak,
      fastestCorrectMs: correctMs.length ? Math.min(...correctMs) : null,
      averageMs: answeredMs.length ? Math.round(answeredMs.reduce((a, b) => a + b, 0) / answeredMs.length) : null,
      buzzWins: rounds.filter((r) => r.buzzer === player).length,
      cardUsed: Boolean(state.players[player].cards),
      bestQuestionId: best ? best.questionId : null,
      // 以下只用來決定稱號
      accuracy: attempts ? correctMs.length / attempts : 0,
      rescued: rounds.some((r) => r[player].cards && r[player].correct),
      worstDeficit,
    };
  }

  function titlesFor(mine, theirs, won) {
    const earned = []; // 順序就是超過上限時的保留順序
    if (won && mine.score > theirs.score && mine.worstDeficit >= COMEBACK_DEFICIT) earned.push("comeback");
    if (mine.rescued) earned.push("rescue");
    if (mine.bestStreak >= 2 && mine.bestStreak >= theirs.bestStreak) earned.push("streak");
    if (mine.fastestCorrectMs !== null && (theirs.fastestCorrectMs === null || mine.fastestCorrectMs <= theirs.fastestCorrectMs)) {
      earned.push("lightning");
    }
    if (mine.buzzWins > 0 && mine.buzzWins >= theirs.buzzWins) earned.push("buzzer");
    if (mine.accuracy > 0 && mine.accuracy >= theirs.accuracy) earned.push("accurate");
    return earned.length ? earned.slice(0, MAX_TITLES) : ["rising"];
  }

  // 還沒結束時回傳 null。
  function summary(state) {
    if (state.phase !== "finished") return null;
    const { p1, p2 } = state.players;
    let winner = null;
    let reason = "draw";
    if (state.forfeit) {
      winner = opponent(state.forfeit);
      reason = "forfeit";
    } else if (p1.score !== p2.score) {
      winner = p1.score > p2.score ? "p1" : "p2";
      reason = "score";
    }

    const stats = { p1: playerStats(state, "p1"), p2: playerStats(state, "p2") };
    const players = {};
    for (const player of PLAYERS) {
      const { accuracy, rescued, worstDeficit, ...shown } = stats[player];
      players[player] = { ...shown, titles: titlesFor(stats[player], stats[opponent(player)], winner === player) };
    }
    return { winner, reason, players };
  }

  const duel = { INTRO_MS, GRACE_MS, BUZZ_COUNTDOWN_MS, BUZZ_WINDOW_MS, BUZZ_ANSWER_MS, EXTRA_TIME_MS, create, reduce, summary };

  root.QQ = root.QQ || {};
  root.QQ.duel = duel;
  if (typeof module !== "undefined" && module.exports) module.exports = duel;
})(typeof window !== "undefined" ? window : globalThis);
