// 多人連線對戰規則（2–8 人）：狀態 + 事件 → 新狀態。不碰 DOM、網路、計時器與系統時間。
//
// 和 duel.js 一樣由房主（p1）當裁判：房主依序把各玩家的操作交給 reduce，再把結果（JSON 字串）寫回房間。
// 狀態裡不放 null、undefined、空陣列或空物件（Firebase 會丟掉它們）：
// 還沒發生的事就是「沒有那個欄位」，例如還沒人作答時 turn 沒有 answers、還活著的玩家沒有 out。
//
// 三種玩法：
//   survival 生存淘汰戰：題目不限，答錯或時間到就淘汰；剩一人獲勝，這一題活著的人全錯則「全滅」沒有贏家。
//            被淘汰的人變「幽靈」，可以繼續作答（只記答對數），不影響勝負，裁判也不等他們。
//            第 11 題起每題少 1 秒，最少 5 秒。題目分批補：房主每次寫入前呼叫 extend（不需要時原樣回傳）。
//   scored   計分混戰：10 題、每題 15 秒，計分和個人計時挑戰相同（engine.timedPoints：50–100 分，越快越高，沒有連對加成，不用救援卡）。
//   team     團隊對抗：同 scored，分 A、B 兩隊，比隊員總分的平均。
//
// 階段：intro（第一題前準備）→ question（作答）→ reveal（公布）→ 下一題 question … → finished。
// 房主離開時送 abort（或 p1 的 leave）：勝負未定時階段變成 aborted，成績不列入紀錄；
// 勝負已定（生存戰已有贏家或全滅、計分玩法最後一題已公布）時照常結束（finished），照樣記錄。
// 房客發現房主不見時，對手上最後一個狀態套用 abort，得到的結果和房主那邊一致。
// 生存戰一題都沒出就結束（例如其他人都在準備階段離開）時，result.recordable 是 false。
//
// 座位會換人：一局結束後有人離座，新來的人（或觀戰者）可能坐進同一個座位。所以建立時可以記下每位玩家的 uid，
// 之後「這個座位的人是不是這一局的玩家」以 uid 為準（isParticipant），戰績（recordFor）也要帶 uid。
(function (root) {
  "use strict";

  const engine = typeof module !== "undefined" && module.exports ? require("./engine.js") : root.QQ.engine;

  const { QUESTIONS_PER_GAME, TIME_LIMIT_MS, CATEGORIES } = engine;
  const CORRECT_ANSWER = 0; // 題庫中第 0 個答案永遠是正解

  const MODES = ["survival", "scored", "team"];
  const SEATS = ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"]; // p1 是房主
  const TEAMS = ["A", "B"];
  const MIN_PLAYERS = 2;
  const MAX_PLAYERS = 8;
  const MAX_NAME_LENGTH = 12;
  const MAX_UID_LENGTH = 128;

  const INTRO_MS = 3000;
  const GRACE_MS = 1500; // 截止時間多留給網路傳輸的時間，畫面倒數要扣掉
  const REVEAL_MS = 5000;
  const MIN_REVEAL_MS = 3000;
  const MAX_REVEAL_MS = 30000;

  // 生存戰縮短時間：第 11 題（index 10）起每題少 1 秒，最少 5 秒
  const SPEEDUP_FROM = 10;
  const SPEEDUP_STEP_MS = 1000;
  const MIN_LIMIT_MS = 5000;

  // 生存戰題目分批：剩下沒出的題目少於 LOW_WATER 題時再補 BATCH 題
  const BATCH = 10;
  const LOW_WATER = 5;

  const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  const clone = (state) => JSON.parse(JSON.stringify(state));
  const isSurvival = (state) => state.mode === "survival";
  const seatsOf = (state) => SEATS.filter((seat) => hasOwn(state.players, seat));
  const answersOf = (state) => (state.turn && state.turn.answers) || {};
  const hasAnswered = (state, seat) => answersOf(state)[seat] !== undefined;
  const currentQuestion = (state) => state.questions[state.questionIndex];
  const isCorrectOption = (question, option) => question.options[option] === CORRECT_ANSWER;
  const isOver = (state) => state.phase === "finished" || state.phase === "aborted";

  function fail(code) {
    const error = new Error(`party: ${code}`);
    error.code = code;
    throw error;
  }

  // ---- 時間 ----

  function limitForIndex(index) {
    if (index < SPEEDUP_FROM) return TIME_LIMIT_MS;
    return Math.max(MIN_LIMIT_MS, TIME_LIMIT_MS - (index - SPEEDUP_FROM + 1) * SPEEDUP_STEP_MS);
  }

  // timeLimitFor(index)：生存戰第 index 題（從 0 起算）的秒數；
  // timeLimitFor(state[, index])：依玩法，scored / team 一律 15 秒。
  function timeLimitFor(stateOrIndex, index) {
    if (typeof stateOrIndex === "number") return limitForIndex(stateOrIndex);
    const state = stateOrIndex;
    return isSurvival(state) ? limitForIndex(index === undefined ? state.questionIndex : index) : TIME_LIMIT_MS;
  }

  // ---- 誰還要作答 ----

  // 生存戰：還活著的人（離開的人在 leave 時就有 out）。其他玩法：還在場的人。
  function requiredSeats(state) {
    return seatsOf(state).filter((seat) => {
      const player = state.players[seat];
      return isSurvival(state) ? player.out === undefined : !player.left;
    });
  }

  // 這一題還要等誰作答（只在 question 階段有人）；幽靈不必等。
  function pending(state) {
    if (state.phase !== "question") return [];
    return requiredSeats(state).filter((seat) => !hasAnswered(state, seat));
  }

  // 勝負已定：生存戰出現贏家或全滅；計分玩法 10 題都公布了。
  function isDecided(state) {
    if (isSurvival(state)) return state.winner !== undefined || state.wipeout === true;
    return state.played >= state.questions.length;
  }

  // ---- 階段轉換（只改已複製的 state）----

  function openQuestion(state, now) {
    state.phase = "question";
    state.turn = { startedAt: now };
    state.deadline = now + timeLimitFor(state) + GRACE_MS;
  }

  function finish(state, phase = "finished") {
    state.phase = phase;
    delete state.turn;
    delete state.deadline;
  }

  function decideSurvival(state) {
    const alive = requiredSeats(state);
    if (alive.length === 0) state.wipeout = true;
    else if (alive.length === 1) state.winner = alive[0];
  }

  // 結算本題並公布答案。
  function reveal(state, now) {
    const index = state.questionIndex;
    const question = currentQuestion(state);
    const answers = answersOf(state);
    const limit = timeLimitFor(state);

    for (const seat of seatsOf(state)) {
      const player = state.players[seat];
      const answer = answers[seat];
      const correct = Boolean(answer) && isCorrectOption(question, answer.option);
      if (answer) answer.correct = correct;

      if (isSurvival(state)) {
        if (player.out === undefined) {
          if (correct) player.ms += answer.elapsedMs;
          else player.out = index; // 答錯或沒作答
        } else if (correct && !player.left && player.out < index) {
          player.ghost++;
        }
      } else if (correct) {
        player.streak++; // 連對只用來算最長連對，不影響分數
        const points = engine.timedPoints(limit - answer.elapsedMs);
        answer.points = points;
        player.score += points;
        player.correct++;
        player.best = Math.max(player.best, player.streak);
        player.ms += answer.elapsedMs;
      } else {
        player.streak = 0;
      }
    }

    state.played = index + 1;
    if (isSurvival(state)) decideSurvival(state);
    state.phase = "reveal";
    state.deadline = now + state.settings.revealMs;
  }

  // 房主離開或中止：勝負已定就照常結束，否則中止。
  function endByHost(state) {
    finish(state, isDecided(state) ? "finished" : "aborted");
  }

  const hasNextQuestion = (state) => state.questionIndex + 1 < state.questions.length;

  function nextQuestion(state, now) {
    if (isDecided(state) || !hasNextQuestion(state)) {
      finish(state);
      return;
    }
    state.questionIndex++;
    openQuestion(state, now);
  }

  // ---- 事件：check 回傳拒絕原因（合法時 null），apply 修改已複製的 state ----

  const handlers = {
    tick: {
      check(state, event) {
        if (event.questionIndex !== undefined && event.questionIndex !== state.questionIndex) return "wrong-question";
        if (event.now < state.deadline) return "not-due";
        // 生存戰題目用完而房主還沒 extend：停在公布畫面，等補題後的下一次 tick。
        if (state.phase === "reveal" && isSurvival(state) && !isDecided(state) && !hasNextQuestion(state)) return "no-questions";
        return null;
      },
      apply(state, { now }) {
        if (state.phase === "intro") openQuestion(state, now);
        else if (state.phase === "question") reveal(state, now);
        else nextQuestion(state, now);
      },
    },

    answer: {
      check(state, event) {
        const { player, option, elapsedMs } = event;
        if (state.phase !== "question") return "not-answering";
        if (event.questionIndex !== state.questionIndex) return "wrong-question";
        if (state.players[player].left) return "left";
        if (hasAnswered(state, player)) return "already-answered";
        if (!Number.isInteger(option) || option < 0 || option >= currentQuestion(state).options.length) return "bad-option";
        if (!Number.isFinite(elapsedMs) || elapsedMs < 0 || elapsedMs > timeLimitFor(state) + GRACE_MS) return "bad-elapsed";
        if (event.now >= state.deadline) return "too-late"; // 截止後只有 tick 能推進
        return null;
      },
      apply(state, { player, option, elapsedMs, now }) {
        const clamped = Math.min(timeLimitFor(state), Math.max(0, Math.round(elapsedMs)));
        state.turn.answers = { ...answersOf(state), [player]: { option, elapsedMs: clamped } };
        if (pending(state).length === 0) reveal(state, now);
      },
    },

    // 玩家中途離開。房主（p1）離開等於 abort。
    leave: {
      check: (state, { player }) => (state.players[player].left ? "already-left" : null),
      apply(state, { player, now }) {
        if (player === "p1") {
          endByHost(state);
          return;
        }
        const leaver = state.players[player];
        leaver.left = true;
        const decided = isDecided(state);
        // 生存戰還活著的人：算在這一題淘汰（公布階段離開則算撐過了剛公布的那題）。
        if (isSurvival(state) && leaver.out === undefined && !decided) leaver.out = state.played;
        if (state.phase === "question") {
          if (pending(state).length === 0) reveal(state, now);
        } else if (isSurvival(state) && !decided) {
          decideSurvival(state);
          if (isDecided(state)) finish(state);
        }
      },
    },

    abort: {
      check: () => null,
      apply: (state) => endByHost(state),
    },
  };

  const PLAYER_EVENTS = ["answer", "leave"];

  // 事件不合法時回傳原因字串，合法時回傳 null。
  function validate(state, event) {
    if (!event || typeof event !== "object" || !Number.isFinite(event.now)) return "bad-event";
    if (isOver(state)) return "over";
    if (typeof event.type !== "string" || !hasOwn(handlers, event.type)) return "unknown-type";
    if (PLAYER_EVENTS.includes(event.type) && !(typeof event.player === "string" && hasOwn(state.players, event.player))) {
      return "unknown-player";
    }
    return handlers[event.type].check(state, event);
  }

  // 不合法的事件回傳同一個 state（呼叫端用 === 判斷有沒有被接受）。
  function reduce(state, event) {
    if (validate(state, event) !== null) return state;
    const next = clone(state);
    handlers[event.type].apply(next, event);
    return next;
  }

  // ---- 建立 ----

  function toEntry(question, rng) {
    return { id: question.id, options: engine.shuffle(question.answers.map((_, answerIndex) => answerIndex), rng) };
  }

  function readPlayers(mode, players) {
    if (!Array.isArray(players) || players.length < MIN_PLAYERS || players.length > MAX_PLAYERS) fail("player-count");
    const roster = {};
    for (const entry of players) {
      if (!entry || typeof entry !== "object") fail("bad-player");
      const { seat, name, team, uid } = entry;
      if (!SEATS.includes(seat)) fail("bad-seat");
      if (hasOwn(roster, seat)) fail("duplicate-seat");
      const trimmed = typeof name === "string" ? name.trim() : "";
      if (trimmed.length === 0 || Array.from(trimmed).length > MAX_NAME_LENGTH) fail("bad-name");
      const player = { name: trimmed };
      // uid 可省略；有給時必須是非空字串（狀態裡不放 null 或空字串），而且不能重複。
      if (uid !== undefined) {
        if (typeof uid !== "string" || uid.length === 0 || uid.length > MAX_UID_LENGTH) fail("bad-uid");
        if (Object.values(roster).some((other) => other.uid === uid)) fail("duplicate-uid");
        player.uid = uid;
      }
      if (mode === "team") {
        if (!TEAMS.includes(team)) fail("bad-team");
        player.team = team;
      }
      roster[seat] = player;
    }
    if (!hasOwn(roster, "p1")) fail("no-host");
    if (mode === "team" && !TEAMS.every((t) => Object.values(roster).some((p) => p.team === t))) fail("empty-team");

    const ordered = {};
    for (const seat of SEATS) {
      if (!hasOwn(roster, seat)) continue;
      const counters = mode === "survival" ? { ms: 0, ghost: 0 } : { score: 0, correct: 0, streak: 0, best: 0, ms: 0 };
      ordered[seat] = { ...roster[seat], ...counters };
    }
    return ordered;
  }

  function readSettings(settings) {
    const category = settings.category === undefined ? "all" : settings.category;
    if (category !== "all" && !CATEGORIES.includes(category)) fail("bad-category");
    const revealMs = settings.revealMs === undefined ? REVEAL_MS : settings.revealMs;
    if (!Number.isInteger(revealMs) || revealMs < MIN_REVEAL_MS || revealMs > MAX_REVEAL_MS) fail("bad-reveal");
    return { category, revealMs };
  }

  // players：[{ seat: "p1"…"p8", name, team?: "A" | "B", uid?: 坐在這個座位的人 }]，必須有 p1（房主）。
  // bank 可以是完整題庫，會依 settings.category 過濾；now 是第一題前準備階段的開始時間（存成 startedAt）。
  function create({ mode, players, bank, seenIds = [], settings = {}, rng = Math.random, now }) {
    if (!MODES.includes(mode)) fail("bad-mode");
    if (!Number.isFinite(now)) fail("bad-now");
    const roster = readPlayers(mode, players);
    const checkedSettings = readSettings(settings || {});
    if (!Array.isArray(bank)) fail("bad-bank");
    const pool = engine.bankFor(bank, checkedSettings.category);
    if (pool.length < QUESTIONS_PER_GAME) fail("not-enough-questions");

    return {
      mode,
      settings: checkedSettings,
      players: roster,
      questions: engine.pickQuestions(pool, QUESTIONS_PER_GAME, seenIds, rng).map((q) => toEntry(q, rng)),
      questionIndex: 0,
      played: 0, // 已公布的題數
      phase: "intro",
      startedAt: now, // 這一局建立的時間，不會再變（戰績去重用）
      deadline: now + INTRO_MS,
    };
  }

  // ---- 生存戰補題 ----

  function needsQuestions(state) {
    if (!isSurvival(state) || isOver(state) || isDecided(state)) return false;
    return state.questions.length - 1 - state.questionIndex < LOW_WATER;
  }

  // 本局出現次數最少的優先（沒出過的再以沒看過的優先）；不和上一題重複。
  function pickNext(questions, pool, seen, rng) {
    const uses = new Map();
    for (const { id } of questions) uses.set(id, (uses.get(id) || 0) + 1);
    const lastId = questions[questions.length - 1].id;
    let candidates = pool.filter((q) => q.id !== lastId);
    if (candidates.length === 0) candidates = pool;
    const min = Math.min(...candidates.map((q) => uses.get(q.id) || 0));
    let group = candidates.filter((q) => (uses.get(q.id) || 0) === min);
    if (min === 0) {
      const unseen = group.filter((q) => !seen.has(q.id));
      if (unseen.length) group = unseen;
    }
    return group[Math.floor(rng() * group.length)];
  }

  // 房主每次寫入前呼叫：生存戰快沒題目時補一批，否則回傳同一個 state。bank 同 create。
  function extend(state, { bank, seenIds = [], rng = Math.random } = {}) {
    if (!needsQuestions(state) || !Array.isArray(bank)) return state;
    const pool = engine.bankFor(bank, state.settings.category);
    if (pool.length === 0) return state;
    const next = clone(state);
    const seen = new Set(seenIds || []);
    for (let i = 0; i < BATCH; i++) next.questions.push(toEntry(pickNext(next.questions, pool, seen, rng), rng));
    return next;
  }

  // ---- 畫面用的資訊（不存進狀態，可以有 null）----

  // now 可省略；有給時算出本題剩下的毫秒數（不含 GRACE_MS）。
  function phaseInfo(state, now) {
    const info = {
      phase: state.phase,
      questionIndex: state.questionIndex,
      number: state.questionIndex + 1,
      limitMs: timeLimitFor(state),
      deadline: state.deadline === undefined ? null : state.deadline,
      endsAt: null,
      remainingMs: null,
      pending: pending(state),
      decided: isDecided(state),
    };
    if (state.phase === "question") {
      info.endsAt = state.turn.startedAt + info.limitMs;
      if (Number.isFinite(now)) info.remainingMs = Math.min(info.limitMs, Math.max(0, info.endsAt - now));
    }
    return info;
  }

  // 座位 seat 現在的人（uid）是不是這一局的那位玩家。建立時沒記 uid（舊狀態）就只看座位。
  function isParticipant(state, seat, uid) {
    if (!state || !state.players || typeof seat !== "string" || !hasOwn(state.players, seat)) return false;
    const stored = state.players[seat].uid;
    return stored === undefined || stored === uid;
  }

  // 某位玩家此刻的身分：survival 為 alive / ghost / left，其他玩法為 player / left。
  function view(state, seat) {
    const player = state.players[seat];
    if (!player) return null;
    const role = player.left ? "left" : isSurvival(state) ? (player.out === undefined ? "alive" : "ghost") : "player";
    const answer = answersOf(state)[seat];
    return {
      seat,
      name: player.name,
      team: player.team || null,
      role,
      answered: Boolean(answer),
      option: answer ? answer.option : null,
      canAnswer: state.phase === "question" && !player.left && !answer,
      mustAnswer: pending(state).includes(seat),
    };
  }

  // 同分同名次（1, 1, 3）。list 已排序，sameAs(a, b) 判斷是否同名次。
  function assignRanks(list, sameAs) {
    list.forEach((entry, i) => {
      entry.rank = i > 0 && sameAs(entry, list[i - 1]) ? list[i - 1].rank : i + 1;
    });
    return list;
  }

  const seatOrder = (a, b) => SEATS.indexOf(a.seat) - SEATS.indexOf(b.seat);

  function survivalResult(state, base, decided) {
    const winner = decided && state.winner !== undefined ? state.winner : null;
    const standings = seatsOf(state).map((seat) => {
      const p = state.players[seat];
      return {
        seat,
        name: p.name,
        winner: seat === winner,
        questionsSurvived: p.out === undefined ? state.played : p.out,
        eliminatedAt: p.out === undefined ? null : p.out + 1, // 第幾題淘汰（從 1 起算）
        ghostCorrect: p.ghost,
        correctMs: p.ms, // 撐過的題目的作答時間總和，只用來顯示
        left: Boolean(p.left),
      };
    });
    standings.sort((a, b) => b.winner - a.winner || b.questionsSurvived - a.questionsSurvived || seatOrder(a, b));
    assignRanks(standings, (a, b) => a.winner === b.winner && a.questionsSurvived === b.questionsSurvived);
    return { ...base, winner, wipeout: decided && state.wipeout === true, standings };
  }

  function scoredResult(state, base, decided) {
    const standings = seatsOf(state).map((seat) => {
      const p = state.players[seat];
      const entry = {
        seat,
        name: p.name,
        score: p.score,
        correctCount: p.correct,
        bestStreak: p.best,
        averageCorrectMs: p.correct ? Math.round(p.ms / p.correct) : null,
        left: Boolean(p.left),
      };
      if (p.team) entry.team = p.team;
      return entry;
    });
    standings.sort((a, b) => b.score - a.score || seatOrder(a, b));
    assignRanks(standings, (a, b) => a.score === b.score);
    const result = { ...base, standings };

    if (state.mode === "scored") {
      const top = standings.filter((entry) => entry.rank === 1);
      if (decided) {
        result.winner = top.length === 1 ? top[0].seat : null;
        result.draw = top.length > 1;
      }
      return result;
    }

    const teams = {};
    for (const team of TEAMS) {
      const members = standings.filter((entry) => entry.team === team);
      const total = members.reduce((sum, entry) => sum + entry.score, 0);
      const average = total / members.length;
      teams[team] = { members: members.map((entry) => entry.seat), total, average, averageRounded: Math.round(average) };
    }
    // 用交叉相乘比平均，避免小數誤差。
    const diff = teams.A.total * teams.B.members.length - teams.B.total * teams.A.members.length;
    result.teams = teams;
    result.winnerTeam = decided && diff !== 0 ? (diff > 0 ? "A" : "B") : null;
    if (decided) result.draw = diff === 0;
    return result;
  }

  // 任何時候都可以呼叫；勝負欄位（winner / wipeout / draw / winnerTeam）只有勝負已定且沒有中止時才有值。
  // recordable：正常結束、可以記進戰績。
  function result(state) {
    const aborted = state.phase === "aborted";
    const decided = !aborted && isDecided(state);
    const base = {
      mode: state.mode,
      phase: state.phase,
      over: isOver(state),
      aborted,
      // 生存戰一題都沒出就結束（對手全在準備階段離開）不算一場。
      recordable: state.phase === "finished" && !(isSurvival(state) && state.played === 0),
      decided,
      questionsPlayed: state.played,
      winner: null,
      wipeout: false,
      draw: false,
    };
    return isSurvival(state) ? survivalResult(state, base, decided) : scoredResult(state, base, decided);
  }

  // 某位玩家這一局要記進戰績的內容：
  //   { mode, outcome: "win" | "loss" | "draw" | "wipeout", rank, players, survived（生存戰撐過的題數）| score（其他玩法） }
  // 只有勝利算贏：計分混戰同分第一名是 draw、其他人 loss；團隊平手大家都是 draw；生存戰全滅是 wipeout。
  // uid：現在坐在 seat 的人；建立時有記 uid 的狀態一定要給，而且要相符（換了人的座位不能繼承前一個人的戰績）。
  // 不能記（中止、生存戰 0 題、沒參加這一局）時回傳 null。
  function recordFor(state, seat, uid) {
    if (!isParticipant(state, seat, uid)) return null;
    const summary = result(state);
    if (!summary.recordable) return null;
    const entry = summary.standings.find((item) => item.seat === seat);
    let outcome;
    if (summary.mode === "survival") outcome = summary.wipeout ? "wipeout" : summary.winner === seat ? "win" : "loss";
    else if (summary.mode === "team") outcome = summary.draw ? "draw" : state.players[seat].team === summary.winnerTeam ? "win" : "loss";
    else outcome = summary.winner === seat ? "win" : summary.draw && entry.rank === 1 ? "draw" : "loss";
    const base = { mode: summary.mode, outcome, rank: entry.rank, players: summary.standings.length };
    return summary.mode === "survival" ? { ...base, survived: entry.questionsSurvived } : { ...base, score: entry.score };
  }

  // 結算畫面的標題（給畫面用，不存進狀態）。seat：自己在這一局的座位（沒參加、只是觀看時 null），uid 同 recordFor。
  // 回傳 { outcome, title, rank, top }：
  //   outcome  自己的戰績（recordFor 的 outcome）；沒參加或不能記時 null，畫面用中性的外觀
  //   title    "aborted" | "noGame" | "wipeout" | "youWin" | "winner" | "draw" | "place" | "teamWin" | "teamDraw"
  //   rank     自己的名次（沒參加時 null）
  //   top      計分混戰同分第一名的座位（依座位順序）；沒有平手時是空陣列
  // 計分混戰同分第一名：並列第一的人和觀看的人看到「平手」，其他玩家看到自己的名次（戰績是 loss，外觀與標題一致）。
  function verdict(state, seat, uid) {
    const summary = result(state);
    const ending = { outcome: null, title: "", rank: null, top: [] };
    if (summary.aborted) return { ...ending, title: "aborted" };
    if (!summary.recordable) return { ...ending, title: "noGame" };
    const record = seat ? recordFor(state, seat, uid) : null;
    if (record) {
      ending.outcome = record.outcome;
      ending.rank = record.rank;
    }
    const won = Boolean(record) && record.outcome === "win";
    if (summary.mode === "survival") return { ...ending, title: summary.wipeout ? "wipeout" : won ? "youWin" : "winner" };
    if (summary.mode === "team") return { ...ending, title: summary.draw ? "teamDraw" : "teamWin" };
    if (!summary.draw) return { ...ending, title: won ? "youWin" : "winner" };
    // standings 已依分數、座位排好
    ending.top = summary.standings.filter((entry) => entry.rank === 1).map((entry) => entry.seat);
    return { ...ending, title: record && record.outcome !== "draw" ? "place" : "draw" };
  }

  const party = {
    MODES, SEATS, TEAMS, MIN_PLAYERS, MAX_PLAYERS, MAX_NAME_LENGTH, INTRO_MS, GRACE_MS,
    REVEAL_MS, MIN_REVEAL_MS, MAX_REVEAL_MS, MIN_LIMIT_MS, BATCH, LOW_WATER,
    create, reduce, validate, extend, needsQuestions, timeLimitFor, pending, requiredSeats, isOver, isDecided, phaseInfo, view, result,
    recordFor, verdict, isParticipant,
  };

  root.QQ = root.QQ || {};
  root.QQ.party = party;
  if (typeof module !== "undefined" && module.exports) module.exports = party;
})(typeof window !== "undefined" ? window : globalThis);
