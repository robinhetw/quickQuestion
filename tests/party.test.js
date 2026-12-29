// 多人對戰規則測試：node tests/party.test.js（不需要安裝任何套件，失敗時 exit code 非 0）
"use strict";

const assert = require("assert");
const path = require("path");
const party = require(path.join(__dirname, "..", "js", "party.js"));
const engine = require(path.join(__dirname, "..", "js", "engine.js"));
const BANK = require(path.join(__dirname, "..", "js", "questions.js"));

// ---- 小型測試框架 ----

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

// ---- 工具 ----

function seeded(seed) {
  let a = seed >>> 0;
  return function mulberry32() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function smallBank(count, category = "general") {
  return Array.from({ length: count }, (_, i) => ({
    id: `${category}-t${i}`,
    category,
    question: { zh: `題${i}`, en: `Q${i}` },
    answers: [{ zh: "對" }, { zh: "錯1" }, { zh: "錯2" }, { zh: "錯3" }],
  }));
}

function names(n, teams) {
  return Array.from({ length: n }, (_, i) => {
    const player = { seat: `p${i + 1}`, name: `玩家${i + 1}` };
    if (teams) player.team = teams[i];
    return player;
  });
}

const T0 = 1000000;

function make(mode, n = 3, extra = {}) {
  return party.create({ mode, players: names(n, extra.teams), bank: extra.bank || BANK, rng: seeded(extra.seed || 1), now: T0, settings: extra.settings || {}, seenIds: extra.seenIds || [] });
}

// 從 intro 進到第一題，開始時間 = deadline
function start(state) {
  const next = party.reduce(state, { type: "tick", now: state.deadline });
  assert.strictEqual(next.phase, "question");
  return next;
}

const right = (state) => state.questions[state.questionIndex].options.indexOf(0);
const wrong = (state) => state.questions[state.questionIndex].options.findIndex((o) => o !== 0);

function answer(state, player, correct, elapsedMs = 1000) {
  const option = correct ? right(state) : wrong(state);
  const now = state.turn.startedAt + elapsedMs;
  const next = party.reduce(state, { type: "answer", player, questionIndex: state.questionIndex, option, elapsedMs, now });
  assert.notStrictEqual(next, state, `answer from ${player} should be accepted (${party.validate(state, { type: "answer", player, questionIndex: state.questionIndex, option, elapsedMs, now })})`);
  return next;
}

// 公布階段推進到下一題（或結束）
function advance(state) {
  assert.strictEqual(state.phase, "reveal");
  return party.reduce(state, { type: "tick", now: state.deadline });
}

// 到截止時間
function timeout(state) {
  assert.strictEqual(state.phase, "question");
  const next = party.reduce(state, { type: "tick", now: state.deadline });
  assert.strictEqual(next.phase, "reveal");
  return next;
}

// 檢查沒有 null / undefined / 空陣列 / 空物件，且 JSON 來回不變
function assertFirebaseSafe(state, where = "state") {
  (function walk(value, at) {
    assert.ok(value !== null && value !== undefined, `${where}: ${at} is ${value}`);
    if (typeof value === "number") assert.ok(Number.isFinite(value), `${where}: ${at} not finite`);
    if (Array.isArray(value)) {
      assert.ok(value.length > 0, `${where}: ${at} is an empty array`);
      value.forEach((item, i) => walk(item, `${at}[${i}]`));
    } else if (typeof value === "object") {
      const keys = Object.keys(value);
      assert.ok(keys.length > 0, `${where}: ${at} is an empty object`);
      for (const key of keys) walk(value[key], `${at}.${key}`);
    }
  })(state, "state");
  assert.deepStrictEqual(JSON.parse(JSON.stringify(state)), state, `${where}: JSON round-trip changed state`);
}

// 依計畫玩一題：plan = { p1: true/false/"skip", ... }，沒列的人不作答。回傳公布後的 state。
function playRound(state, plan, elapsedMs = 1000) {
  let s = state;
  for (const [seat, correct] of Object.entries(plan)) {
    if (correct === "skip") continue;
    if (s.phase !== "question") break;
    s = answer(s, seat, correct, elapsedMs);
  }
  if (s.phase === "question") s = timeout(s);
  return s;
}

const rejected = (state, event, reason) => {
  assert.strictEqual(party.validate(state, event), reason);
  assert.strictEqual(party.reduce(state, event), state, `event should be rejected: ${reason}`);
};

// ---- 時間 ----

test("time-limit schedule", () => {
  for (let i = 0; i < 10; i++) assert.strictEqual(party.timeLimitFor(i), 15000, `Q${i + 1}`);
  assert.strictEqual(party.timeLimitFor(10), 14000); // Q11
  assert.strictEqual(party.timeLimitFor(11), 13000); // Q12
  assert.strictEqual(party.timeLimitFor(18), 6000); // Q19
  assert.strictEqual(party.timeLimitFor(19), 5000); // Q20
  assert.strictEqual(party.timeLimitFor(29), 5000); // Q30
  assert.strictEqual(party.timeLimitFor(99), 5000);
  const survival = make("survival");
  assert.strictEqual(party.timeLimitFor(survival, 10), 14000);
  assert.strictEqual(party.timeLimitFor(survival), 15000);
  const scored = make("scored");
  assert.strictEqual(party.timeLimitFor(scored, 25), 15000);
});

test("intro then question; deadline = start + limit + grace", () => {
  const s0 = make("scored");
  assert.strictEqual(s0.phase, "intro");
  assert.strictEqual(s0.deadline, T0 + party.INTRO_MS);
  rejected(s0, { type: "tick", now: T0 + party.INTRO_MS - 1 }, "not-due");
  const s1 = start(s0);
  assert.strictEqual(s1.turn.startedAt, T0 + party.INTRO_MS);
  assert.strictEqual(s1.deadline, s1.turn.startedAt + 15000 + party.GRACE_MS);
  const info = party.phaseInfo(s1, s1.turn.startedAt + 4000);
  assert.strictEqual(info.remainingMs, 11000);
  assert.strictEqual(info.endsAt, s1.turn.startedAt + 15000);
  assert.deepStrictEqual(info.pending, ["p1", "p2", "p3"]);
});

test("survival question deadlines shrink after Q10", () => {
  let s = start(make("survival", 2));
  for (let i = 0; i < 12; i++) {
    assert.strictEqual(s.deadline - s.turn.startedAt, party.timeLimitFor(i) + party.GRACE_MS, `Q${i + 1}`);
    s = advance(playRound(s, { p1: true, p2: true }));
    s = party.extend(s, { bank: BANK, rng: seeded(9) });
  }
});

// ---- 生存戰 ----

test("survival: elimination and last-one-standing win", () => {
  let s = start(make("survival", 4));
  s = playRound(s, { p1: true, p2: true, p3: false, p4: true });
  assert.strictEqual(s.players.p3.out, 0);
  assert.strictEqual(s.winner, undefined);
  s = advance(s);
  assert.deepStrictEqual(party.pending(s), ["p1", "p2", "p4"]);
  s = playRound(s, { p1: true, p2: false, p4: false });
  assert.strictEqual(s.winner, "p1");
  assert.strictEqual(s.phase, "reveal");
  assert.ok(party.isDecided(s));
  assert.ok(!party.isOver(s));
  s = advance(s);
  assert.strictEqual(s.phase, "finished");
  const r = party.result(s);
  assert.strictEqual(r.winner, "p1");
  assert.strictEqual(r.wipeout, false);
  assert.ok(r.recordable);
  assert.deepStrictEqual(r.standings.map((e) => [e.seat, e.rank, e.questionsSurvived, e.eliminatedAt]), [
    ["p1", 1, 2, null],
    ["p2", 2, 1, 2],
    ["p4", 2, 1, 2],
    ["p3", 4, 0, 1],
  ]);
  assertFirebaseSafe(s);
});

test("survival: 2 players, one right one wrong -> right one wins", () => {
  let s = start(make("survival", 2));
  s = playRound(s, { p1: false, p2: true });
  assert.strictEqual(s.winner, "p2");
  assert.strictEqual(party.result(s).standings[0].seat, "p2");
  assert.strictEqual(party.result(s).standings[0].rank, 1);
});

test("survival: wipeout when all alive answer wrong", () => {
  let s = start(make("survival", 3));
  s = playRound(s, { p1: true, p2: true, p3: false });
  s = advance(s);
  s = playRound(s, { p1: false, p2: false });
  assert.strictEqual(s.wipeout, true);
  assert.strictEqual(s.winner, undefined);
  s = advance(s);
  const r = party.result(s);
  assert.strictEqual(r.winner, null);
  assert.strictEqual(r.wipeout, true);
  assert.ok(r.standings.every((e) => !e.winner));
  assert.deepStrictEqual(r.standings.map((e) => [e.seat, e.rank, e.questionsSurvived]), [["p1", 1, 1], ["p2", 1, 1], ["p3", 3, 0]]);
  assertFirebaseSafe(s);
});

test("survival: wipeout when all alive time out", () => {
  let s = start(make("survival", 3));
  s = timeout(s);
  assert.strictEqual(s.wipeout, true);
  assert.deepStrictEqual(Object.values(s.players).map((p) => p.out), [0, 0, 0]);
  assert.strictEqual(advance(s).phase, "finished");
});

test("survival: one answers right, others time out -> winner", () => {
  let s = start(make("survival", 3));
  s = answer(s, "p2", true, 2000);
  assert.strictEqual(s.phase, "question");
  s = timeout(s);
  assert.strictEqual(s.winner, "p2");
  assert.strictEqual(s.players.p2.ms, 2000);
});

test("survival: ghosts answer, are counted, never block or change outcome", () => {
  let s = start(make("survival", 4));
  s = playRound(s, { p1: true, p2: true, p3: true, p4: false }); // p4 淘汰
  s = advance(s);
  // 幽靈先答：不算在 pending，題目不會提早結束
  s = answer(s, "p4", true);
  assert.strictEqual(s.phase, "question");
  assert.deepStrictEqual(party.pending(s), ["p1", "p2", "p3"]);
  assert.strictEqual(party.view(s, "p4").role, "ghost");
  assert.strictEqual(party.view(s, "p4").mustAnswer, false);
  s = answer(s, "p1", true);
  s = answer(s, "p2", true);
  s = answer(s, "p3", false);
  // 活著的都答了就公布，不等幽靈
  assert.strictEqual(s.phase, "reveal");
  assert.strictEqual(s.players.p4.ghost, 1);
  assert.strictEqual(s.players.p4.out, 0);
  s = advance(s);
  // 幽靈沒作答也不擋；幽靈答對、活人全錯 -> 全滅，幽靈不會贏
  s = answer(s, "p3", true); // p3 剛淘汰，現在是幽靈
  s = answer(s, "p4", true);
  assert.strictEqual(s.phase, "question");
  s = answer(s, "p1", false);
  s = answer(s, "p2", false);
  assert.strictEqual(s.wipeout, true);
  assert.strictEqual(s.players.p3.ghost, 1);
  assert.strictEqual(s.players.p4.ghost, 2);
  const r = party.result(advance(s));
  assert.strictEqual(r.winner, null);
  assert.deepStrictEqual(r.standings.map((e) => [e.seat, e.rank, e.ghostCorrect]), [["p1", 1, 0], ["p2", 1, 0], ["p3", 3, 1], ["p4", 4, 2]]);
});

test("survival: early resolve with ghosts still unanswered; ghost late answer rejected", () => {
  let s = start(make("survival", 3));
  s = playRound(s, { p1: true, p2: true, p3: false });
  s = advance(s);
  s = answer(s, "p1", true);
  s = answer(s, "p2", true);
  assert.strictEqual(s.phase, "reveal");
  rejected(s, { type: "answer", player: "p3", questionIndex: s.questionIndex, option: 0, elapsedMs: 3000, now: s.turn.startedAt + 3000 }, "not-answering");
});

test("survival: same-question eliminations share a rank", () => {
  let s = start(make("survival", 6));
  s = playRound(s, { p1: true, p2: true, p3: true, p4: false, p5: false, p6: true });
  s = advance(s);
  s = playRound(s, { p1: true, p2: false, p3: false, p6: true });
  s = advance(s);
  s = playRound(s, { p1: true, p6: false });
  const r = party.result(advance(s));
  assert.deepStrictEqual(r.standings.map((e) => [e.seat, e.rank]), [["p1", 1], ["p6", 2], ["p2", 3], ["p3", 3], ["p4", 5], ["p5", 5]]);
  assert.deepStrictEqual(r.standings.map((e) => e.eliminatedAt), [null, 3, 2, 2, 1, 1]);
});

test("survival: long game (70 questions) with small bank repeats, no back-to-back, state size", () => {
  const bank = smallBank(10);
  let s = start(make("survival", 8, { bank, seed: 7 }));
  const sizes = {};
  for (let i = 0; i < 70; i++) {
    const plan = {};
    for (const seat of party.SEATS) plan[seat] = seat === "p1" || seat === "p2" || i === 0 ? true : i % 2 === 0;
    // p3–p8 在第 2 題起陸續淘汰，之後當幽靈繼續作答
    if (i === 1) for (const seat of ["p3", "p4", "p5", "p6", "p7", "p8"]) plan[seat] = false;
    s = playRound(s, plan, 900);
    assertFirebaseSafe(s, `Q${i + 1} reveal`);
    sizes[i + 1] = JSON.stringify(s).length;
    s = advance(s);
    s = party.extend(s, { bank, rng: seeded(100 + i) });
    assertFirebaseSafe(s, `Q${i + 2} question`);
    assert.strictEqual(s.phase, "question");
  }
  assert.ok(s.questions.length >= 71);
  const ids = s.questions.map((q) => q.id);
  for (let i = 1; i < ids.length; i++) assert.notStrictEqual(ids[i], ids[i - 1], `back-to-back repeat at ${i}`);
  // 出現次數平均：每一輪把 10 題都用過一次才開始下一輪
  const counts = {};
  ids.forEach((id) => { counts[id] = (counts[id] || 0) + 1; });
  const values = Object.values(counts);
  assert.strictEqual(values.length, 10);
  assert.ok(Math.max(...values) - Math.min(...values) <= 1, `uneven repeats ${JSON.stringify(counts)}`);
  // 前 10 題不重複
  assert.strictEqual(new Set(ids.slice(0, 10)).size, 10);
  assert.ok(sizes[60] < 20000, `state too large: ${sizes[60]}`);
  report.push(`state size (8 players, small bank, real-length ids would be longer): Q1 ${sizes[1]} B, Q10 ${sizes[10]} B, Q60 ${sizes[60]} B, Q70 ${sizes[70]} B`);
});

test("survival: state size with real bank ids, 8 players, 60 questions", () => {
  let s = start(make("survival", 8, { seed: 3 }));
  let size60 = 0;
  let maxSize = 0;
  for (let i = 0; i < 60; i++) {
    const plan = {};
    for (const seat of party.SEATS) plan[seat] = true;
    s = playRound(s, plan, 4321);
    maxSize = Math.max(maxSize, JSON.stringify(s).length);
    if (i === 59) size60 = JSON.stringify(s).length;
    s = party.extend(advance(s), { bank: BANK, rng: seeded(i) });
    maxSize = Math.max(maxSize, JSON.stringify(s).length);
  }
  assert.strictEqual(new Set(s.questions.slice(0, 60).map((q) => q.id)).size, 60, "real bank: no repeats in first 60");
  assert.ok(maxSize < 20000);
  report.push(`state size (8 players, real "all" bank, all alive answering): Q60 reveal ${size60} B, max ${maxSize} B`);
});

test("survival: extend prefers unseen ids, is a no-op when not needed, picks within category", () => {
  const bank = smallBank(15, "science").concat(smallBank(15, "history"));
  const seenIds = bank.slice(0, 12).map((q) => q.id); // science-t0..t11 seen
  let s = start(make("survival", 2, { bank, seed: 5, settings: { category: "science" }, seenIds }));
  assert.ok(s.questions.every((q) => q.id.startsWith("science")));
  assert.strictEqual(party.extend(s, { bank, seenIds, rng: seeded(1) }), s, "not needed yet");
  assert.ok(!party.needsQuestions(s));
  for (let i = 0; i < 5; i++) s = advance(playRound(s, { p1: true, p2: true }));
  assert.ok(party.needsQuestions(s));
  const used = new Set(s.questions.map((q) => q.id));
  const before = s.questions.length;
  s = party.extend(s, { bank, seenIds, rng: seeded(2) });
  assert.strictEqual(s.questions.length, before + party.BATCH);
  const added = s.questions.slice(before).map((q) => q.id);
  assert.ok(added.every((id) => id.startsWith("science")));
  // 沒出過的優先
  const unused = bank.filter((q) => q.category === "science" && !used.has(q.id)).map((q) => q.id);
  assert.deepStrictEqual(added.slice(0, unused.length).sort(), unused.slice().sort());
  // 沒出過且沒看過的（t12–t14）應該最早
  const unseenUnused = unused.filter((id) => !seenIds.includes(id));
  assert.deepStrictEqual(added.slice(0, unseenUnused.length).sort(), unseenUnused.slice().sort());
});

test("survival: runs out of questions without extend -> holds in reveal", () => {
  let s = start(make("survival", 2, { bank: smallBank(10) }));
  for (let i = 0; i < 9; i++) s = advance(playRound(s, { p1: true, p2: true }));
  s = playRound(s, { p1: true, p2: true });
  assert.strictEqual(s.questionIndex, 9);
  rejected(s, { type: "tick", now: s.deadline }, "no-questions");
  s = party.extend(s, { bank: smallBank(10), rng: seeded(1) });
  s = advance(s);
  assert.strictEqual(s.phase, "question");
  assert.strictEqual(s.questionIndex, 10);
});

test("survival: questionsSurvived / correctMs stats", () => {
  let s = start(make("survival", 3));
  s = advance(playRound(s, { p1: true, p2: true, p3: true }, 2000));
  s = advance(playRound(s, { p1: true, p2: true, p3: false }, 3000));
  s = playRound(s, { p1: true, p2: false }, 4000);
  const r = party.result(advance(s));
  const p1 = r.standings.find((e) => e.seat === "p1");
  const p2 = r.standings.find((e) => e.seat === "p2");
  const p3 = r.standings.find((e) => e.seat === "p3");
  assert.deepStrictEqual([p1.questionsSurvived, p1.correctMs, p1.eliminatedAt], [3, 9000, null]);
  assert.deepStrictEqual([p2.questionsSurvived, p2.correctMs, p2.eliminatedAt], [2, 5000, 3]);
  assert.deepStrictEqual([p3.questionsSurvived, p3.correctMs, p3.eliminatedAt], [1, 2000, 2]);
  assert.strictEqual(r.questionsPlayed, 3);
});

// ---- 計分混戰 ----

test("scored: points match engine.timedPoints (no streak bonus)", () => {
  let s = start(make("scored", 2));
  const expected = [];
  let total = 0;
  const elapsed = [0, 3000, 7500, 15000, 1000, 16000, 2000, 500, 14999, 600];
  for (let i = 0; i < 10; i++) {
    s = answer(s, "p1", true, elapsed[i]);
    s = answer(s, "p2", false);
    const pts = engine.timedPoints(15000 - Math.min(15000, elapsed[i]));
    expected.push(pts);
    total += pts;
    assert.strictEqual(s.turn.answers.p1.points, pts, `Q${i + 1}`);
    assert.strictEqual(s.turn.answers.p1.correct, true);
    assert.strictEqual(s.turn.answers.p2.correct, false);
    assert.strictEqual(s.turn.answers.p2.points, undefined);
    s = advance(s);
  }
  // 明確數值：連對 10 題也沒有加成
  assert.deepStrictEqual(expected, [100, 90, 75, 50, 97, 50, 93, 98, 50, 98]); // 16000 被夾到 15000：50
  assert.ok(total <= 1000);
  assert.strictEqual(s.phase, "finished");
  const r = party.result(s);
  assert.strictEqual(r.standings[0].seat, "p1");
  assert.strictEqual(r.standings[0].score, total);
  assert.strictEqual(r.standings[0].bestStreak, 10);
  assert.strictEqual(r.standings[0].correctCount, 10);
  assert.strictEqual(r.standings[0].averageCorrectMs, Math.round(elapsed.reduce((a, b) => a + Math.min(b, 15000), 0) / 10));
  assert.strictEqual(r.standings[1].score, 0);
  assert.strictEqual(r.standings[1].averageCorrectMs, null);
  assert.strictEqual(r.winner, "p1");
  assert.strictEqual(r.draw, false);
  assert.strictEqual(r.questionsPlayed, 10);
});

test("scored: wrong or timeout resets streak", () => {
  let s = start(make("scored", 2));
  const plan = [true, true, false, true, true, true, "skip", true, true, true];
  for (const step of plan) {
    s = step === "skip" ? timeout(s) : answer(s, "p1", step, 0);
    if (s.phase === "question") s = timeout(s);
    s = advance(s);
  }
  const p1 = s.players.p1;
  // 每題答對都是 100，連對不加成
  assert.strictEqual(p1.score, 8 * 100);
  assert.strictEqual(p1.best, 3);
  assert.strictEqual(p1.correct, 8);
});

test("scored: ties share rank 1,1,3", () => {
  let s = start(make("scored", 4));
  for (let i = 0; i < 10; i++) {
    s = playRound(s, { p1: true, p2: true, p3: i < 5, p4: i < 5 }, 1500);
    s = advance(s);
  }
  const r = party.result(s);
  assert.deepStrictEqual(r.standings.map((e) => [e.seat, e.rank]), [["p1", 1], ["p2", 1], ["p3", 3], ["p4", 3]]);
  assert.strictEqual(r.winner, null);
  assert.strictEqual(r.draw, true);
});

test("scored: exactly 10 questions then finished", () => {
  let s = start(make("scored", 3));
  assert.strictEqual(s.questions.length, 10);
  assert.strictEqual(party.needsQuestions(s), false);
  for (let i = 0; i < 10; i++) {
    assert.ok(!party.isOver(s));
    s = advance(timeout(s));
  }
  assert.strictEqual(s.phase, "finished");
  assert.strictEqual(s.deadline, undefined);
  assertFirebaseSafe(s);
});

// ---- 團隊對抗 ----

test("team: uneven teams 3 vs 1 compare averages", () => {
  let s = start(make("team", 4, { teams: ["A", "A", "A", "B"] }));
  // A：p1 全對、p2 p3 全錯；B：p4 只對一半。A 平均 = p1/3。
  for (let i = 0; i < 10; i++) s = advance(playRound(s, { p1: true, p2: false, p3: false, p4: i < 5 }, 0));
  const r = party.result(s);
  const p1 = s.players.p1.score;
  const p4 = s.players.p4.score;
  assert.strictEqual(r.teams.A.total, p1);
  assert.strictEqual(r.teams.A.average, p1 / 3);
  assert.strictEqual(r.teams.A.averageRounded, Math.round(p1 / 3));
  assert.deepStrictEqual(r.teams.A.members, ["p1", "p2", "p3"]);
  assert.deepStrictEqual(r.teams.B.members, ["p4"]);
  assert.strictEqual(r.teams.B.average, p4);
  assert.strictEqual(r.winnerTeam, p4 > p1 / 3 ? "B" : "A");
  assert.strictEqual(r.winnerTeam, "B"); // 1 人隊伍 p4 平均較高
  assert.strictEqual(r.draw, false);
  assert.strictEqual(r.standings[0].seat, "p1"); // 個人排名照樣有
  assert.strictEqual(r.standings[0].team, "A");
});

test("team: draw on exactly equal averages (1v1 and 2v1)", () => {
  let s = start(make("team", 2, { teams: ["A", "B"] }));
  for (let i = 0; i < 10; i++) s = advance(playRound(s, { p1: true, p2: true }, 2000));
  let r = party.result(s);
  assert.strictEqual(r.draw, true);
  assert.strictEqual(r.winnerTeam, null);

  // 2v1：A 兩人一人全對、一人全錯（平均 = 一半）；B 一人只對… 用同一段讓平均剛好相同：
  // A = [x, x]、B = [x] 都全對、時間相同 → 平均相同
  s = start(make("team", 3, { teams: ["A", "B", "A"] }));
  for (let i = 0; i < 10; i++) s = advance(playRound(s, { p1: true, p2: true, p3: true }, 4000));
  r = party.result(s);
  assert.strictEqual(r.teams.A.average, r.teams.B.average);
  assert.strictEqual(r.draw, true);
});

test("team: exact average comparison not fooled by rounding", () => {
  // A = 3 人總分 301（平均 100.33）、B = 1 人 100 → A 勝；四捨五入後都是 100
  let s = start(make("team", 4, { teams: ["A", "A", "A", "B"] }));
  s.players.p1.score = 301; // 直接設定分數只為測試比較邏輯
  s.players.p4.score = 100;
  for (let i = 0; i < 10; i++) s = advance(timeout(s));
  const r = party.result(s);
  assert.strictEqual(r.teams.A.averageRounded, r.teams.B.averageRounded);
  assert.strictEqual(r.winnerTeam, "A");
  assert.strictEqual(r.draw, false);
});

test("team: invalid setups rejected", () => {
  const bad = (players, code) => assert.throws(() => party.create({ mode: "team", players, bank: BANK, now: T0, rng: seeded(1) }), (e) => e.code === code, code);
  bad(names(3, ["A", "A", "A"]), "empty-team");
  bad(names(2, ["B", "B"]), "empty-team");
  bad(names(2, ["A", "C"]), "bad-team");
  bad(names(2, ["A", undefined]), "bad-team");
  // 其他玩法忽略 team
  const s = party.create({ mode: "scored", players: names(2, ["A", "A"]), bank: BANK, now: T0, rng: seeded(1) });
  assert.strictEqual(s.players.p1.team, undefined);
});

// ---- create 驗證 ----

test("create: input validation", () => {
  const bad = (args, code) =>
    assert.throws(() => party.create({ mode: "scored", players: names(3), bank: BANK, now: T0, rng: seeded(1), ...args }), (e) => e.code === code, code);
  bad({ mode: "duel" }, "bad-mode");
  bad({ now: undefined }, "bad-now");
  bad({ players: names(1) }, "player-count");
  bad({ players: [] }, "player-count");
  bad({ players: Array.from({ length: 9 }, (_, i) => ({ seat: `p${(i % 8) + 1}`, name: "x" })) }, "player-count");
  bad({ players: "abc" }, "player-count");
  bad({ players: [{ seat: "p1", name: "a" }, { seat: "p1", name: "b" }] }, "duplicate-seat");
  bad({ players: [{ seat: "p1", name: "a" }, { seat: "p9", name: "b" }] }, "bad-seat");
  bad({ players: [{ seat: "p2", name: "a" }, { seat: "p3", name: "b" }] }, "no-host");
  bad({ players: [{ seat: "p1", name: "" }, { seat: "p2", name: "b" }] }, "bad-name");
  bad({ players: [{ seat: "p1", name: "   " }, { seat: "p2", name: "b" }] }, "bad-name");
  bad({ players: [{ seat: "p1", name: "一二三四五六七八九十一二三" }, { seat: "p2", name: "b" }] }, "bad-name");
  bad({ players: [{ seat: "p1", name: 5 }, { seat: "p2", name: "b" }] }, "bad-name");
  bad({ players: [null, { seat: "p2", name: "b" }] }, "bad-player");
  bad({ settings: { category: "music" } }, "bad-category");
  bad({ settings: { revealMs: 2999 } }, "bad-reveal");
  bad({ settings: { revealMs: 30001 } }, "bad-reveal");
  bad({ settings: { revealMs: 4000.5 } }, "bad-reveal");
  bad({ bank: smallBank(9) }, "not-enough-questions");
  bad({ bank: smallBank(20, "science"), settings: { category: "history" } }, "not-enough-questions");
  bad({ bank: "x" }, "bad-bank");
});

test("create: valid edge inputs", () => {
  // 12 字名字、8 人、前後空白去掉、座位不連號
  const players = [{ seat: "p1", name: " 一二三四五六七八九十一二 " }, { seat: "p8", name: "b" }];
  const s = party.create({ mode: "survival", players, bank: BANK, now: T0, rng: seeded(1), settings: { category: "taiwan", revealMs: 3000 } });
  assert.strictEqual(s.players.p1.name, "一二三四五六七八九十一二");
  assert.deepStrictEqual(Object.keys(s.players), ["p1", "p8"]);
  assert.ok(s.questions.every((q) => q.id.startsWith("tw") || q.id.startsWith("taiwan")));
  assert.deepStrictEqual(s.settings, { category: "taiwan", revealMs: 3000 });
  const eight = party.create({ mode: "team", players: names(8, ["B", "A", "A", "A", "A", "A", "A", "A"]), bank: BANK, now: T0, rng: seeded(1) });
  assert.strictEqual(Object.keys(eight.players).length, 8);
  assert.deepStrictEqual(eight.settings, { category: "all", revealMs: 5000 });
  // 選項是 0–3 的洗牌
  for (const q of eight.questions) assert.deepStrictEqual(q.options.slice().sort(), [0, 1, 2, 3]);
  assertFirebaseSafe(s);
  assertFirebaseSafe(eight);
});

test("reveal duration from settings", () => {
  let s = start(make("scored", 2, { settings: { revealMs: 12000 } }));
  s = timeout(s);
  assert.strictEqual(s.deadline, s.turn.startedAt + 15000 + party.GRACE_MS + 12000);
  rejected(s, { type: "tick", now: s.deadline - 1 }, "not-due");
});

// ---- 提早公布、截止、寬限 ----

test("early resolve when all required answered", () => {
  let s = start(make("scored", 3));
  s = answer(s, "p1", true, 1000);
  s = answer(s, "p2", false, 2000);
  assert.strictEqual(s.phase, "question");
  assert.deepStrictEqual(party.pending(s), ["p3"]);
  const at = s.turn.startedAt + 2500;
  s = party.reduce(s, { type: "answer", player: "p3", questionIndex: 0, option: right(s), elapsedMs: 2500, now: at });
  assert.strictEqual(s.phase, "reveal");
  assert.strictEqual(s.deadline, at + 5000);
});

test("deadline resolve: tick before deadline rejected, at deadline resolves", () => {
  let s = start(make("scored", 3));
  s = answer(s, "p1", true);
  rejected(s, { type: "tick", now: s.deadline - 1 }, "not-due");
  rejected(s, { type: "tick", questionIndex: 3, now: s.deadline }, "wrong-question");
  const t = party.reduce(s, { type: "tick", questionIndex: 0, now: s.deadline });
  assert.strictEqual(t.phase, "reveal");
  assert.strictEqual(t.players.p2.streak, 0);
  assert.strictEqual(t.players.p1.score, 100 - 3); // elapsed 1000 → 50 + round(50×14000/15000)=97
});

test("grace: answers inside grace accepted and clamped; beyond rejected", () => {
  let s = start(make("scored", 2));
  const t0 = s.turn.startedAt;
  // 自己量 15 800 ms、裁判在截止前收到：接受，計分夾到 15 000（50 分）
  s = party.reduce(s, { type: "answer", player: "p1", questionIndex: 0, option: right(s), elapsedMs: 15800, now: t0 + 16400 });
  assert.strictEqual(s.turn.answers.p1.elapsedMs, 15000);
  rejected(s, { type: "answer", player: "p2", questionIndex: 0, option: 0, elapsedMs: 15000 + party.GRACE_MS + 1, now: t0 + 16000 }, "bad-elapsed");
  rejected(s, { type: "answer", player: "p2", questionIndex: 0, option: 0, elapsedMs: 1000, now: s.deadline }, "too-late");
  const ok = party.reduce(s, { type: "answer", player: "p2", questionIndex: 0, option: 0, elapsedMs: 15000 + party.GRACE_MS, now: s.deadline - 1 });
  assert.strictEqual(ok.phase, "reveal");
  assert.strictEqual(ok.players.p1.score, 50);
  // 負數與小數：負數拒絕，小數四捨五入
  let u = start(make("scored", 2));
  rejected(u, { type: "answer", player: "p1", questionIndex: 0, option: 0, elapsedMs: -1, now: u.turn.startedAt }, "bad-elapsed");
  u = party.reduce(u, { type: "answer", player: "p1", questionIndex: 0, option: 0, elapsedMs: 1234.6, now: u.turn.startedAt + 1300 });
  assert.strictEqual(u.turn.answers.p1.elapsedMs, 1235);
});

test("survival grace uses shrinking limit", () => {
  let s = start(make("survival", 2));
  for (let i = 0; i < 19; i++) s = party.extend(advance(playRound(s, { p1: true, p2: true })), { bank: BANK, rng: seeded(i) });
  assert.strictEqual(s.questionIndex, 19);
  assert.strictEqual(party.phaseInfo(s).limitMs, 5000);
  rejected(s, { type: "answer", player: "p1", questionIndex: 19, option: right(s), elapsedMs: 5000 + party.GRACE_MS + 1, now: s.turn.startedAt + 6000 }, "bad-elapsed");
  s = party.reduce(s, { type: "answer", player: "p1", questionIndex: 19, option: right(s), elapsedMs: 6000, now: s.turn.startedAt + 6000 });
  assert.strictEqual(s.turn.answers.p1.elapsedMs, 5000);
});

// ---- 事件驗證 ----

test("event validation rejections", () => {
  const s0 = make("scored", 3);
  const q = { type: "answer", player: "p2", questionIndex: 0, option: 1, elapsedMs: 1000 };
  rejected(s0, { ...q, now: T0 }, "not-answering"); // intro 階段
  const s = start(s0);
  const now = s.turn.startedAt + 1000;
  rejected(s, null, "bad-event");
  rejected(s, "answer", "bad-event");
  rejected(s, { ...q }, "bad-event"); // 沒有 now
  rejected(s, { ...q, now: NaN }, "bad-event");
  rejected(s, { ...q, type: "card", now }, "unknown-type");
  rejected(s, { ...q, type: "toString", now }, "unknown-type");
  rejected(s, { ...q, type: "__proto__", now }, "unknown-type");
  rejected(s, { ...q, player: "p9", now }, "unknown-player");
  rejected(s, { ...q, player: "p4", now }, "unknown-player"); // 3 人局沒有 p4
  rejected(s, { ...q, player: "__proto__", now }, "unknown-player");
  rejected(s, { ...q, player: undefined, now }, "unknown-player");
  rejected(s, { ...q, questionIndex: 1, now }, "wrong-question");
  rejected(s, { ...q, questionIndex: undefined, now }, "wrong-question");
  rejected(s, { ...q, option: 4, now }, "bad-option");
  rejected(s, { ...q, option: -1, now }, "bad-option");
  rejected(s, { ...q, option: 1.5, now }, "bad-option");
  rejected(s, { ...q, option: "1", now }, "bad-option");
  rejected(s, { ...q, elapsedMs: "1000", now }, "bad-elapsed");
  rejected(s, { ...q, elapsedMs: Infinity, now }, "bad-elapsed");
  rejected(s, { ...q, elapsedMs: 16501, now }, "bad-elapsed");
  rejected(s, { ...q, now: s.deadline }, "too-late");
  const a = party.reduce(s, { ...q, now });
  assert.notStrictEqual(a, s);
  rejected(a, { ...q, option: 2, now: now + 10 }, "already-answered");
  // 公布階段不能作答
  const r = timeout(a);
  rejected(r, { ...q, player: "p3", now: r.deadline - 1 }, "not-answering");
  // 結束後一律拒絕
  const aborted = party.reduce(r, { type: "abort", now: r.deadline });
  rejected(aborted, { type: "tick", now: aborted.deadline || T0 * 2 }, "over");
  rejected(aborted, { type: "leave", player: "p2", now: T0 * 2 }, "over");
  rejected(aborted, { type: "abort", now: T0 * 2 }, "over");
  // leave 驗證
  rejected(s, { type: "leave", player: "p7", now }, "unknown-player");
  const left = party.reduce(s, { type: "leave", player: "p3", now });
  rejected(left, { type: "leave", player: "p3", now }, "already-left");
  rejected(left, { ...q, player: "p3", now }, "left");
});

test("rejected events never mutate input state", () => {
  const s = start(make("survival", 3));
  const snapshot = JSON.stringify(s);
  party.reduce(s, { type: "answer", player: "p2", questionIndex: 0, option: 1, elapsedMs: 1000, now: s.turn.startedAt + 1000 });
  party.reduce(s, { type: "leave", player: "p2", now: s.turn.startedAt });
  party.reduce(s, { type: "tick", now: s.deadline });
  party.extend(s, { bank: BANK, rng: seeded(1) });
  assert.strictEqual(JSON.stringify(s), snapshot);
});

// ---- 中途離開 ----

test("leave (survival): alive player eliminated at current question; host stops waiting", () => {
  let s = start(make("survival", 3));
  s = answer(s, "p1", true);
  s = answer(s, "p2", true);
  assert.deepStrictEqual(party.pending(s), ["p3"]);
  s = party.reduce(s, { type: "leave", player: "p3", now: s.turn.startedAt + 2000 });
  assert.strictEqual(s.phase, "reveal"); // 不必再等 p3
  assert.strictEqual(s.players.p3.out, 0);
  assert.strictEqual(s.players.p3.left, true);
  assert.strictEqual(party.view(s, "p3").role, "left");
  assert.strictEqual(s.winner, undefined);
  const r = party.result(s);
  assert.strictEqual(r.standings.find((e) => e.seat === "p3").eliminatedAt, 1);
});

test("leave (survival): leaving last rival in question phase — remaining must still answer right", () => {
  let s = start(make("survival", 2));
  s = party.reduce(s, { type: "leave", player: "p2", now: s.turn.startedAt + 100 });
  assert.strictEqual(s.phase, "question");
  assert.deepStrictEqual(party.pending(s), ["p1"]);
  const win = answer(s, "p1", true);
  assert.strictEqual(win.winner, "p1");
  const lose = answer(s, "p1", false);
  assert.strictEqual(lose.wipeout, true);
});

test("leave (survival): in reveal/intro decides immediately when one alive remains", () => {
  let s = start(make("survival", 3));
  s = playRound(s, { p1: true, p2: true, p3: false });
  s = party.reduce(s, { type: "leave", player: "p2", now: s.deadline - 1 });
  assert.strictEqual(s.phase, "finished");
  assert.strictEqual(s.winner, "p1");
  const r = party.result(s);
  assert.deepStrictEqual(r.standings.map((e) => [e.seat, e.rank, e.questionsSurvived, e.eliminatedAt]), [["p1", 1, 1, null], ["p2", 2, 1, 2], ["p3", 3, 0, 1]]);
  assertFirebaseSafe(s);

  const intro = party.reduce(make("survival", 2), { type: "leave", player: "p2", now: T0 });
  assert.strictEqual(intro.phase, "finished");
  assert.strictEqual(intro.winner, "p1");
  assert.strictEqual(party.result(intro).standings[1].questionsSurvived, 0);
});

test("leave (survival): ghost leaving changes nothing; winner leaving during final reveal keeps result", () => {
  let s = start(make("survival", 3));
  s = advance(playRound(s, { p1: true, p2: true, p3: false }));
  s = party.reduce(s, { type: "leave", player: "p3", now: s.turn.startedAt });
  assert.strictEqual(s.phase, "question");
  assert.strictEqual(s.players.p3.out, 0);
  s = playRound(s, { p1: false, p2: true });
  assert.strictEqual(s.winner, "p2");
  s = party.reduce(s, { type: "leave", player: "p2", now: s.deadline - 1 });
  assert.strictEqual(s.winner, "p2");
  assert.strictEqual(s.phase, "reveal");
  s = advance(s);
  assert.strictEqual(party.result(s).winner, "p2");
});

test("leave (scored/team): stops scoring, not waited for, score kept", () => {
  let s = start(make("team", 3, { teams: ["A", "B", "B"] }));
  s = advance(playRound(s, { p1: true, p2: true, p3: true }, 0));
  s = answer(s, "p1", true, 0);
  s = answer(s, "p2", true, 0);
  s = party.reduce(s, { type: "leave", player: "p3", now: s.turn.startedAt + 10 });
  assert.strictEqual(s.phase, "reveal"); // 不等 p3
  assert.strictEqual(s.players.p3.score, 100);
  for (let i = 1; i < 10; i++) {
    if (s.phase === "reveal") s = advance(s);
    if (s.phase === "finished") break;
    assert.deepStrictEqual(party.pending(s), ["p1", "p2"]);
    s = playRound(s, { p1: true, p2: true }, 0);
  }
  if (s.phase === "reveal") s = advance(s);
  assert.strictEqual(s.phase, "finished");
  assert.strictEqual(s.played, 10);
  const r = party.result(s);
  assert.strictEqual(r.standings.find((e) => e.seat === "p3").left, true);
  assert.strictEqual(r.teams.B.total, s.players.p2.score + 100);
  assert.strictEqual(r.winnerTeam, "A"); // B 的平均被離開的 p3 拉低
  assert.ok(r.recordable);
});

test("leave: host (p1) leaving aborts", () => {
  const s = start(make("scored", 3));
  const a = party.reduce(s, { type: "leave", player: "p1", now: s.turn.startedAt });
  assert.strictEqual(a.phase, "aborted");
  assert.ok(party.isOver(a));
});

// ---- 中止 ----

test("abort: status aborted, standings kept, not recordable", () => {
  let s = start(make("scored", 3));
  s = advance(playRound(s, { p1: true, p2: false, p3: true }, 3000));
  s = answer(s, "p2", true);
  const a = party.reduce(s, { type: "abort", now: s.turn.startedAt + 2000 });
  assert.strictEqual(a.phase, "aborted");
  assert.strictEqual(a.turn, undefined);
  assert.strictEqual(a.deadline, undefined);
  const r = party.result(a);
  assert.strictEqual(r.aborted, true);
  assert.strictEqual(r.over, true);
  assert.strictEqual(r.recordable, false);
  assert.strictEqual(r.winner, null);
  assert.strictEqual(r.draw, false);
  assert.deepStrictEqual(r.standings.map((e) => [e.seat, e.score]), [["p1", 90], ["p3", 90], ["p2", 0]]);
  assertFirebaseSafe(a);

  // intro 也可以中止
  assert.strictEqual(party.reduce(make("survival", 2), { type: "abort", now: T0 }).phase, "aborted");
  // 生存戰還沒分勝負時中止
  let u = start(make("survival", 3));
  u = playRound(u, { p1: true, p2: true, p3: false });
  const ua = party.reduce(u, { type: "abort", now: u.deadline - 1 });
  assert.strictEqual(ua.phase, "aborted");
  assert.strictEqual(party.result(ua).recordable, false);
});

test("host leaves after result decided: finished normally and recordable (abort and p1 leave)", () => {
  // 生存戰：公布時已有贏家
  let v = start(make("survival", 2));
  v = playRound(v, { p1: false, p2: true });
  assert.strictEqual(v.phase, "reveal");
  for (const event of [{ type: "abort", now: v.deadline - 1 }, { type: "leave", player: "p1", now: v.deadline - 1 }]) {
    const end = party.reduce(v, event);
    assert.strictEqual(end.phase, "finished", event.type);
    const r = party.result(end);
    assert.strictEqual(r.aborted, false);
    assert.strictEqual(r.recordable, true);
    assert.strictEqual(r.winner, "p2");
    assertFirebaseSafe(end);
  }
  // 房主自己是贏家
  let w = start(make("survival", 3));
  w = playRound(w, { p1: true, p2: false, p3: false });
  const wl = party.reduce(w, { type: "leave", player: "p1", now: w.deadline - 1 });
  assert.strictEqual(party.result(wl).winner, "p1");
  assert.ok(party.result(wl).recordable);
  // 全滅
  let x = start(make("survival", 3));
  x = playRound(x, { p1: false, p2: false, p3: false });
  const xa = party.reduce(x, { type: "abort", now: x.deadline - 1 });
  assert.strictEqual(xa.phase, "finished");
  assert.strictEqual(party.result(xa).wipeout, true);
  assert.ok(party.result(xa).recordable);
  // 計分混戰：第 10 題已公布
  let s = start(make("scored", 3));
  for (let i = 0; i < 9; i++) s = advance(playRound(s, { p1: true, p2: i % 2 === 0, p3: false }, 1000));
  const beforeLast = party.reduce(s, { type: "abort", now: s.turn.startedAt + 10 });
  assert.strictEqual(beforeLast.phase, "aborted", "Q10 still open -> aborted");
  s = playRound(s, { p1: true, p2: true, p3: true }, 1000);
  assert.strictEqual(s.phase, "reveal");
  const done = party.reduce(s, { type: "leave", player: "p1", now: s.deadline - 1 });
  assert.strictEqual(done.phase, "finished");
  const rd = party.result(done);
  assert.ok(rd.recordable);
  assert.strictEqual(rd.winner, "p1");
  assert.strictEqual(rd.questionsPlayed, 10);
  // 團隊對抗同理
  let t = start(make("team", 3, { teams: ["A", "B", "B"] }));
  for (let i = 0; i < 10; i++) {
    t = playRound(t, { p1: true, p2: false, p3: false }, 1000);
    if (i < 9) t = advance(t);
  }
  const td = party.reduce(t, { type: "abort", now: t.deadline - 1 });
  assert.strictEqual(td.phase, "finished");
  assert.strictEqual(party.result(td).winnerTeam, "A");
  assert.ok(party.result(td).recordable);
});

test("survival ending with 0 questions played is not recordable", () => {
  const intro = party.reduce(make("survival", 2), { type: "leave", player: "p2", now: T0 });
  assert.strictEqual(intro.phase, "finished");
  const r = party.result(intro);
  assert.strictEqual(r.questionsPlayed, 0);
  assert.strictEqual(r.recordable, false);
  assert.strictEqual(r.aborted, false);
  // 3 人，兩人都在 intro 離開
  let m = make("survival", 3);
  m = party.reduce(m, { type: "leave", player: "p2", now: T0 });
  assert.strictEqual(m.phase, "intro");
  m = party.reduce(m, { type: "leave", player: "p3", now: T0 + 1 });
  assert.strictEqual(m.phase, "finished");
  assert.strictEqual(party.result(m).recordable, false);
  // 第 1 題作答中對手離開 → 還要答完第 1 題，之後就可記錄
  let q = start(make("survival", 2));
  q = party.reduce(q, { type: "leave", player: "p2", now: q.turn.startedAt + 5 });
  q = answer(q, "p1", true);
  q = advance(q);
  assert.strictEqual(q.phase, "finished");
  assert.strictEqual(party.result(q).questionsPlayed, 1);
  assert.ok(party.result(q).recordable);
});

// ---- view / phaseInfo ----

test("view and phaseInfo helpers", () => {
  let s = start(make("survival", 3));
  assert.deepStrictEqual(party.view(s, "p2"), { seat: "p2", name: "玩家2", team: null, role: "alive", answered: false, option: null, canAnswer: true, mustAnswer: true });
  s = answer(s, "p2", true);
  assert.strictEqual(party.view(s, "p2").canAnswer, false);
  assert.strictEqual(party.view(s, "p2").option, right(s));
  assert.strictEqual(party.view(s, "p9"), null);
  const info = party.phaseInfo(s);
  assert.strictEqual(info.remainingMs, null);
  assert.deepStrictEqual(info.pending, ["p1", "p3"]);
  const t = party.view(make("team", 2, { teams: ["B", "A"] }), "p1");
  assert.strictEqual(t.team, "B");
  assert.strictEqual(t.role, "player");
  assert.strictEqual(t.canAnswer, false); // intro
  const intro = party.phaseInfo(make("scored", 2));
  assert.strictEqual(intro.phase, "intro");
  assert.strictEqual(intro.endsAt, null);
  assert.deepStrictEqual(intro.pending, []);
});

// ---- JSON 與決定性 ----

test("JSON safety at every step of full games in all modes", () => {
  for (const mode of party.MODES) {
    const rng = seeded(42);
    let s = make(mode, 5, { teams: ["A", "B", "A", "B", "A"], seed: 11 });
    assertFirebaseSafe(s, `${mode} create`);
    let steps = 0;
    while (!party.isOver(s) && steps < 500) {
      steps++;
      if (s.phase === "question") {
        for (const seat of party.SEATS) {
          if (!s.players[seat] || s.phase !== "question") continue;
          const view = party.view(s, seat);
          if (!view.canAnswer || rng() < 0.15) continue;
          const elapsed = Math.floor(rng() * 16000);
          const option = Math.floor(rng() * 4);
          const next = party.reduce(s, { type: "answer", player: seat, questionIndex: s.questionIndex, option, elapsedMs: elapsed, now: s.turn.startedAt + elapsed });
          s = next;
          assertFirebaseSafe(s, `${mode} answer`);
          // 字串來回後繼續玩（模擬 Firebase）
          s = JSON.parse(JSON.stringify(s));
        }
      }
      if (s.phase !== "question" || party.pending(s).length) {
        if (!party.isOver(s)) s = party.reduce(s, { type: "tick", now: s.deadline });
      }
      if (steps === 7 && mode !== "survival") s = party.reduce(s, { type: "leave", player: "p5", now: s.deadline - 1 });
      s = party.extend(s, { bank: BANK, rng });
      assertFirebaseSafe(s, `${mode} step ${steps}`);
    }
    assert.ok(party.isOver(s), `${mode} finished`);
    assert.strictEqual(s.phase, "finished");
    party.result(s);
  }
});

test("determinism with seeded rng", () => {
  function run(seed) {
    const rng = seeded(seed);
    let s = party.create({ mode: "survival", players: names(4), bank: BANK, rng, now: T0, seenIds: ["general-4"] });
    s = start(s);
    const log = [JSON.stringify(s)];
    for (let i = 0; i < 25 && !party.isOver(s); i++) {
      if (s.phase === "question") s = playRound(s, { p1: true, p2: true, p3: i % 3 !== 0, p4: true }, 500 + i);
      else s = advance(s);
      s = party.extend(s, { bank: BANK, rng });
      log.push(JSON.stringify(s));
    }
    return log;
  }
  assert.deepStrictEqual(run(123), run(123));
  assert.notDeepStrictEqual(run(123)[0], run(124)[0]);
  const a = party.create({ mode: "scored", players: names(3), bank: BANK, rng: seeded(5), now: T0 });
  const b = party.create({ mode: "scored", players: names(3), bank: BANK, rng: seeded(5), now: T0 });
  assert.deepStrictEqual(a, b);
});

// ---- 戰績（recordFor）與本機紀錄（store.recordParty） ----

test("recordFor: survival winner / loser / wipeout; aborted, 0-question and spectators record nothing", () => {
  let s = start(make("survival", 3));
  s = playRound(s, { p1: true, p2: true, p3: false });
  s = advance(s);
  s = playRound(s, { p1: true, p2: false });
  s = advance(s);
  assert.deepStrictEqual(party.recordFor(s, "p1"), { mode: "survival", outcome: "win", rank: 1, players: 3, survived: 2 });
  assert.deepStrictEqual(party.recordFor(s, "p2"), { mode: "survival", outcome: "loss", rank: 2, players: 3, survived: 1 });
  assert.deepStrictEqual(party.recordFor(s, "p3"), { mode: "survival", outcome: "loss", rank: 3, players: 3, survived: 0 });
  assert.strictEqual(party.recordFor(s, "p4"), null, "not in this game");

  let w = start(make("survival", 2));
  w = advance(playRound(w, { p1: false, p2: false }));
  assert.strictEqual(party.recordFor(w, "p1").outcome, "wipeout");
  assert.strictEqual(party.recordFor(w, "p2").outcome, "wipeout");

  let a = start(make("survival", 3));
  a = party.reduce(a, { type: "abort", now: a.deadline - 1 });
  assert.strictEqual(a.phase, "aborted");
  assert.strictEqual(party.recordFor(a, "p2"), null);

  let z = make("survival", 2);
  z = party.reduce(z, { type: "leave", player: "p2", now: T0 + 1 });
  assert.strictEqual(z.phase, "finished");
  assert.strictEqual(party.recordFor(z, "p1"), null, "0 questions played");

  // 已分出勝負後房主離開：照常記錄
  let d = start(make("survival", 2));
  d = playRound(d, { p1: false, p2: true });
  d = party.reduce(d, { type: "leave", player: "p1", now: d.deadline - 1 });
  assert.strictEqual(d.phase, "finished");
  assert.strictEqual(party.recordFor(d, "p2").outcome, "win");
});

test("recordFor: scored win / shared first place is a draw / team win, loss and draw", () => {
  let s = start(make("scored", 3));
  for (let i = 0; i < 10; i++) s = advance(playRound(s, { p1: true, p2: i < 5, p3: false }, 1500));
  const r1 = party.recordFor(s, "p1");
  assert.strictEqual(r1.outcome, "win");
  assert.strictEqual(r1.score, s.players.p1.score);
  assert.strictEqual(party.recordFor(s, "p3").outcome, "loss");
  assert.strictEqual(party.recordFor(s, "p3").score, 0);

  let t = start(make("scored", 3));
  for (let i = 0; i < 10; i++) t = advance(playRound(t, { p1: true, p2: true, p3: false }, 1500));
  assert.strictEqual(party.recordFor(t, "p1").outcome, "draw");
  assert.strictEqual(party.recordFor(t, "p2").outcome, "draw");
  assert.strictEqual(party.recordFor(t, "p3").outcome, "loss");

  let m = start(make("team", 3, { teams: ["A", "B", "A"] }));
  for (let i = 0; i < 10; i++) m = advance(playRound(m, { p1: true, p2: false, p3: true }, 1500));
  assert.strictEqual(party.recordFor(m, "p1").outcome, "win");
  assert.strictEqual(party.recordFor(m, "p3").outcome, "win");
  assert.strictEqual(party.recordFor(m, "p2").outcome, "loss");
  let e = start(make("team", 2, { teams: ["A", "B"] }));
  for (let i = 0; i < 10; i++) e = advance(playRound(e, { p1: true, p2: true }, 2000));
  assert.strictEqual(party.recordFor(e, "p1").outcome, "draw");
});

test("verdict: scored tie for first -> tied players draw, others see their place (loss), watchers neutral draw", () => {
  let s = start(make("scored", 4));
  for (let i = 0; i < 10; i++) s = advance(playRound(s, { p1: i < 5, p2: true, p3: true, p4: false }, 1500));
  assert.strictEqual(s.phase, "finished");
  for (const seat of ["p2", "p3"]) {
    assert.deepStrictEqual(party.verdict(s, seat), { outcome: "draw", title: "draw", rank: 1, top: ["p2", "p3"] });
  }
  assert.deepStrictEqual(party.verdict(s, "p1"), { outcome: "loss", title: "place", rank: 3, top: ["p2", "p3"] });
  assert.deepStrictEqual(party.verdict(s, "p4"), { outcome: "loss", title: "place", rank: 4, top: ["p2", "p3"] });
  assert.deepStrictEqual(party.verdict(s, null), { outcome: null, title: "draw", rank: null, top: ["p2", "p3"] });
  // 換了人的座位（uid 不符）只是觀看
  const withUid = start(party.create({ mode: "scored", players: names(3).map((p, i) => ({ ...p, uid: `u${i}` })), bank: BANK, rng: seeded(1), now: T0 }));
  let u = withUid;
  for (let i = 0; i < 10; i++) u = advance(playRound(u, { p1: true, p2: true, p3: false }, 1500));
  assert.strictEqual(party.verdict(u, "p3", "u2").title, "place");
  assert.strictEqual(party.verdict(u, "p3", "someone-else").outcome, null);
  assert.strictEqual(party.verdict(u, "p3", "someone-else").title, "draw");
  // 戰績和標題一致
  for (const seat of ["p1", "p2", "p3", "p4"]) assert.strictEqual(party.verdict(s, seat).outcome, party.recordFor(s, seat).outcome);
});

test("verdict: single winner, team draw / win, survival and aborted unchanged", () => {
  let s = start(make("scored", 3));
  for (let i = 0; i < 10; i++) s = advance(playRound(s, { p1: true, p2: i < 5, p3: false }, 1500));
  assert.deepStrictEqual(party.verdict(s, "p1"), { outcome: "win", title: "youWin", rank: 1, top: [] });
  assert.deepStrictEqual(party.verdict(s, "p2"), { outcome: "loss", title: "winner", rank: 2, top: [] });
  assert.strictEqual(party.verdict(s, null).title, "winner");

  let e = start(make("team", 3, { teams: ["A", "B", "A"] }));
  for (let i = 0; i < 10; i++) e = advance(playRound(e, { p1: true, p2: true, p3: true }, 4000));
  for (const seat of ["p1", "p2", "p3"]) assert.deepStrictEqual(party.verdict(e, seat), { outcome: "draw", title: "teamDraw", rank: 1, top: [] });
  assert.deepStrictEqual(party.verdict(e, null), { outcome: null, title: "teamDraw", rank: null, top: [] });
  let m = start(make("team", 3, { teams: ["A", "B", "A"] }));
  for (let i = 0; i < 10; i++) m = advance(playRound(m, { p1: true, p2: false, p3: true }, 1500));
  assert.strictEqual(party.verdict(m, "p2").title, "teamWin");
  assert.strictEqual(party.verdict(m, "p2").outcome, "loss");

  let v = start(make("survival", 3));
  v = advance(playRound(v, { p1: true, p2: false, p3: false }));
  assert.strictEqual(v.phase, "finished");
  assert.deepStrictEqual(party.verdict(v, "p1"), { outcome: "win", title: "youWin", rank: 1, top: [] });
  assert.strictEqual(party.verdict(v, "p2").title, "winner");
  let w = start(make("survival", 2));
  w = advance(playRound(w, { p1: false, p2: false }));
  assert.strictEqual(party.verdict(w, "p1").title, "wipeout");
  assert.strictEqual(party.verdict(w, "p1").outcome, "wipeout");

  const a = party.reduce(start(make("scored", 3)), { type: "abort", now: T0 + 5000 });
  assert.strictEqual(party.verdict(a, "p1").title, "aborted");
  assert.strictEqual(party.verdict(a, "p1").outcome, null);
});

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    getItem: (key) => (key in data ? data[key] : null),
    setItem: (key, value) => { data[key] = String(value); },
    removeItem: (key) => { delete data[key]; },
    data,
  };
}

function freshStore(initial) {
  const file = path.join(__dirname, "..", "js", "store.js");
  delete require.cache[require.resolve(file)];
  globalThis.localStorage = memoryStorage(initial);
  return require(file);
}

test("create with uids: stored per seat, validated, JSON-safe; startedAt kept", () => {
  const withUids = (n) => names(n).map((p, i) => ({ ...p, uid: `uid-${i + 1}` }));
  const s = party.create({ mode: "survival", players: withUids(3), bank: BANK, now: T0, rng: seeded(1) });
  assert.deepStrictEqual(Object.values(s.players).map((p) => p.uid), ["uid-1", "uid-2", "uid-3"]);
  assert.strictEqual(s.startedAt, T0);
  assertFirebaseSafe(s);
  // 玩到底：uid 與 startedAt 一直都在
  let t = start(s);
  t = answer(t, "p1", true);
  t = answer(t, "p2", false);
  t = answer(t, "p3", false);
  t = advance(t);
  assert.strictEqual(t.phase, "finished");
  assert.strictEqual(t.players.p2.uid, "uid-2");
  assert.strictEqual(t.startedAt, T0);
  assertFirebaseSafe(t);
  // 部分座位沒給 uid 也可以（舊版呼叫）
  const mixed = party.create({ mode: "scored", players: [{ seat: "p1", name: "a", uid: "x" }, { seat: "p2", name: "b" }], bank: BANK, now: T0, rng: seeded(1) });
  assert.strictEqual(mixed.players.p2.uid, undefined);
  assertFirebaseSafe(mixed);

  const bad = (players, code) =>
    assert.throws(() => party.create({ mode: "scored", players, bank: BANK, now: T0, rng: seeded(1) }), (e) => e.code === code, code);
  bad([{ seat: "p1", name: "a", uid: "" }, { seat: "p2", name: "b" }], "bad-uid");
  bad([{ seat: "p1", name: "a", uid: null }, { seat: "p2", name: "b" }], "bad-uid");
  bad([{ seat: "p1", name: "a", uid: 7 }, { seat: "p2", name: "b" }], "bad-uid");
  bad([{ seat: "p1", name: "a", uid: "x".repeat(129) }, { seat: "p2", name: "b" }], "bad-uid");
  bad([{ seat: "p1", name: "a", uid: "same" }, { seat: "p2", name: "b", uid: "same" }], "duplicate-uid");
});

test("isParticipant / recordFor with uids: a seat that changed hands inherits nothing", () => {
  const players = names(3).map((p, i) => ({ ...p, uid: `uid-${i + 1}` }));
  let s = start(party.create({ mode: "survival", players, bank: BANK, now: T0, rng: seeded(1) }));
  s = answer(s, "p3", true);
  s = answer(s, "p1", false);
  s = answer(s, "p2", false);
  s = advance(s);
  assert.strictEqual(party.result(s).winner, "p3");

  assert.strictEqual(party.isParticipant(s, "p3", "uid-3"), true);
  assert.strictEqual(party.isParticipant(s, "p3", "newcomer"), false, "someone else now sits in p3");
  assert.strictEqual(party.isParticipant(s, "p3", undefined), false, "uid required when the state stores one");
  assert.strictEqual(party.isParticipant(s, "p4", "uid-4"), false, "seat not in the game");
  assert.strictEqual(party.isParticipant(s, null, "uid-1"), false);

  assert.deepStrictEqual(party.recordFor(s, "p3", "uid-3"), { mode: "survival", outcome: "win", rank: 1, players: 3, survived: 1 });
  assert.strictEqual(party.recordFor(s, "p3", "newcomer"), null, "newcomer in a departed winner's seat records nothing");
  assert.strictEqual(party.recordFor(s, "p3"), null);
  assert.strictEqual(party.recordFor(s, "p1", "uid-1").outcome, "loss");

  // 舊狀態沒有 uid：只看座位（不會壞）
  const old = JSON.parse(JSON.stringify(s));
  for (const p of Object.values(old.players)) delete p.uid;
  assert.strictEqual(party.isParticipant(old, "p3", "anyone"), true);
  assert.strictEqual(party.recordFor(old, "p3").outcome, "win");
});

test("store.recordParty: counts, wins, modes, survival best, recent 10, dedupe, streak and total games", () => {
  const store = freshStore();
  const day = new Date(2026, 11, 20, 12);
  assert.strictEqual(store.recordParty({ key: "111111:1", mode: "survival", outcome: "win", rank: 1, players: 4, survived: 12 }, day), true);
  assert.strictEqual(store.recordParty({ key: "111111:1", mode: "survival", outcome: "win", rank: 1, players: 4, survived: 12 }, day), false, "same game twice");
  store.recordParty({ key: "111111:2", mode: "survival", outcome: "wipeout", rank: 1, players: 4, survived: 20 }, day);
  store.recordParty({ key: "111111:3", mode: "scored", outcome: "draw", rank: 1, players: 3, score: 900 }, new Date(2026, 11, 21, 12));
  store.recordParty({ key: "111111:4", mode: "team", outcome: "loss", rank: 2, players: 5, score: 640 }, new Date(2026, 11, 21, 13));
  assert.strictEqual(store.recordParty({ key: "x", mode: "scored", outcome: "wipeout", rank: 1, players: 3, score: 1 }), false, "invalid entry");
  assert.strictEqual(store.recordParty({ mode: "scored", outcome: "win", rank: 1, players: 3, score: 1 }), false, "no key");
  const stats = store.getStats();
  assert.strictEqual(stats.party.games, 4);
  assert.strictEqual(stats.party.wins, 1);
  assert.deepStrictEqual(stats.party.modes, { survival: 2, scored: 1, team: 1 });
  assert.strictEqual(stats.party.survivalBest, 20);
  assert.deepStrictEqual(stats.party.recent.map((e) => e.outcome), ["loss", "draw", "wipeout", "win"]);
  assert.strictEqual(stats.party.recent[0].score, 640);
  assert.strictEqual(stats.party.recent[3].survived, 12);
  assert.strictEqual(store.totalGames(stats), 4);
  assert.strictEqual(stats.days.current, 2);
  assert.strictEqual(store.currentStreak(stats, new Date(2026, 11, 22, 9)), 2);
  for (let i = 0; i < 12; i++) store.recordParty({ key: "222222:" + i, mode: "scored", outcome: "loss", rank: 2, players: 2, score: 0 }, day);
  assert.strictEqual(store.getStats().party.recent.length, 10);
  assert.strictEqual(store.getStats().party.games, 16);
});

test("store: old stats without party load fine; broken party data is cleaned", () => {
  const old = { solo: { games: 3, answered: 30, correct: 20 }, duel: { wins: 1, losses: 0, draws: 0 }, days: { last: "2026-12-01", current: 1, best: 2 } };
  let store = freshStore({ "qq.stats": JSON.stringify(old) });
  let stats = store.getStats();
  assert.deepStrictEqual(stats.party, { games: 0, wins: 0, modes: { survival: 0, scored: 0, team: 0 }, survivalBest: 0, recent: [], keys: [] });
  assert.strictEqual(store.totalGames(stats), 4);
  store = freshStore({ "qq.stats": JSON.stringify({ party: { games: -1, wins: 9, modes: { survival: 2, team: "x" }, survivalBest: 1e9,
    recent: [{ mode: "survival", outcome: "draw", rank: 1, players: 2, survived: 1 }, { mode: "team", outcome: "win", rank: 3, players: 2, score: 5 }, { mode: "scored", outcome: "win", rank: 1, players: 2, score: 100, date: "d" }], keys: [1, "a"] } }) });
  stats = store.getStats();
  assert.strictEqual(stats.party.games, 2);
  assert.strictEqual(stats.party.wins, 2);
  assert.deepStrictEqual(stats.party.modes, { survival: 2, scored: 0, team: 0 });
  assert.strictEqual(stats.party.survivalBest, 9999);
  assert.deepStrictEqual(stats.party.recent, [{ mode: "scored", rank: 1, players: 2, outcome: "win", score: 100, date: "d" }]);
  assert.deepStrictEqual(stats.party.keys, ["a"]);
  delete globalThis.localStorage;
});

// ---- v10 計分：沒有連對加成 ----

const fullBank = (n = 40) => smallBank(n);

// 計時挑戰玩一局：plan[i] 是 [答對?, 用掉的毫秒]，用模擬時鐘
function playTimed(plan, { useCards = false } = {}) {
  let now = 5000000;
  const game = engine.createSolo({ bank: fullBank(), rng: seeded(7), mode: "timed", now });
  plan.forEach(([right, ms], i) => {
    if (useCards && i === 0) assert.ok(game.useCard("remove", now));
    if (useCards && i === 1) { assert.ok(game.useCard("swap", now)); }
    const options = game.current().options;
    const pickIndex = options.findIndex((o) => !o.removed && (right ? o.answerIndex === 0 : o.answerIndex !== 0));
    now += ms;
    const outcome = ms > 15000 ? game.timeout(now) : game.answer(pickIndex, now);
    assert.ok(outcome, "answered Q" + (i + 1));
    assert.strictEqual(outcome.multiplier, undefined, "no multiplier field");
    game.next(now);
  });
  return game;
}

test("engine: timedPoints depends only on remaining time (50–100), not on streak or cards", () => {
  assert.strictEqual(engine.timedPoints(15000), 100);
  assert.strictEqual(engine.timedPoints(0), 50);
  assert.strictEqual(engine.timedPoints(7500), 75);
  assert.strictEqual(engine.timedPoints(99999), 100);
  assert.strictEqual(engine.timedPoints(-5), 50);
  assert.strictEqual(engine.streakMultiplier, undefined);
  assert.strictEqual(engine.MAX_TIMED_SCORE, 1000);
});

test("engine: same correct answers score the same wherever the miss is", () => {
  const scores = [];
  for (let miss = 0; miss < 10; miss++) {
    const plan = Array.from({ length: 10 }, (_, i) => [i !== miss, 3000]);
    const game = playTimed(plan);
    scores.push(game.result().score);
    assert.strictEqual(game.result().correctCount, 9);
  }
  assert.ok(scores.every((s) => s === scores[0]), "scores: " + scores.join(","));
  assert.strictEqual(scores[0], 9 * engine.timedPoints(12000));
  // 5 題答對：前 5 或後 5 一樣分
  const first = playTimed(Array.from({ length: 10 }, (_, i) => [i < 5, 0])).result().score;
  const last = playTimed(Array.from({ length: 10 }, (_, i) => [i >= 5, 0])).result().score;
  assert.strictEqual(first, 500);
  assert.strictEqual(last, 500);
});

test("engine: perfect fast game = 1000 max; cards don't change points; streak still counted", () => {
  const perfect = playTimed(Array.from({ length: 10 }, () => [true, 0]));
  assert.deepStrictEqual([perfect.result().score, perfect.result().bestStreak], [1000, 10]);
  const withCards = playTimed(Array.from({ length: 10 }, () => [true, 0]), { useCards: true });
  assert.strictEqual(withCards.result().score, 1000);
  assert.ok(withCards.result().history.every((h) => h.points === 100));
  const slow = playTimed([[true, 0], [true, 0], [false, 0], [true, 0], [true, 0], [true, 0], [true, 16000], [true, 0], [true, 0], [true, 0]]);
  assert.strictEqual(slow.result().bestStreak, 3);
  assert.strictEqual(slow.result().score, 800);
});

test("engine: v10 timed snapshot restores; v9 snapshot with streak bonus is rejected (fresh game)", () => {
  const bank = fullBank();
  let now = 5000000;
  const game = engine.createSolo({ bank, rng: seeded(3), mode: "timed", now });
  for (let i = 0; i < 4; i++) {
    const idx = game.current().options.findIndex((o) => o.answerIndex === 0);
    now += 1000;
    game.answer(idx, now);
    game.next(now);
  }
  const snap = JSON.parse(JSON.stringify(game.snapshot()));
  const restored = engine.restoreSolo({ snapshot: snap, bank, now });
  assert.ok(restored);
  assert.strictEqual(restored.state().score, game.state().score);
  assert.strictEqual(restored.state().streak, 4);
  // v9：第 3、4 題有 ×1.2 加成
  const old = JSON.parse(JSON.stringify(snap));
  old.history[2].points = Math.round(old.history[2].points * 1.2);
  old.history[3].points = Math.round(old.history[3].points * 1.2);
  assert.strictEqual(engine.restoreSolo({ snapshot: old, bank, now }), null);
});

test("party scored: totals without streak bonus, team averages, max 1000", () => {
  let s = start(make("scored", 3));
  for (let i = 0; i < 10; i++) s = advance(playRound(s, { p1: true, p2: i % 2 === 0, p3: false }, 0));
  const r = party.result(s);
  assert.deepStrictEqual(r.standings.map((e) => [e.seat, e.score]), [["p1", 1000], ["p2", 500], ["p3", 0]]);
  assert.strictEqual(r.standings[0].bestStreak, 10);
  let t = start(make("team", 4, { teams: ["A", "A", "B", "B"] }));
  for (let i = 0; i < 10; i++) t = advance(playRound(t, { p1: true, p2: i < 5, p3: i >= 5, p4: i >= 5 }, 0));
  const scores = Object.fromEntries(Object.entries(t.players).map(([seat, p]) => [seat, p.score]));
  assert.deepStrictEqual(scores, { p1: 1000, p2: 500, p3: 500, p4: 500 });
});

test("store: scoring migration clears old timed board and timedBest once, keeps everything else", () => {
  const oldStats = {
    solo: { games: 5, answered: 50, correct: 40, bestStreak: 7, timedBest: 1340, categories: { general: { answered: 10, correct: 8 } }, lastKey: "k" },
    duel: { wins: 2, losses: 1, draws: 0, recent: [{ opponent: "A", opponentSeat: "p2", me: 50, them: 40, outcome: "win", date: "x" }], keys: ["d1"] },
    party: { games: 1, wins: 1, modes: { survival: 0, scored: 1, team: 0 }, survivalBest: 0,
      recent: [{ mode: "scored", rank: 1, players: 3, outcome: "win", score: 1340, date: "y" }], keys: ["p1"] },
    days: { last: "2026-12-27", current: 3, best: 4 },
  };
  const legacy = JSON.stringify([{ name: "old", score: 90 }]);
  let store = freshStore({
    "qq.timedScores": JSON.stringify([{ id: "a", name: "x", score: 1340 }, { id: "b", name: "y", score: 600 }]),
    "qq.stats": JSON.stringify(oldStats),
    "highScores": legacy,
    "qq.lastResult": JSON.stringify({ mode: "timed", score: 1340 }),
  });
  const storage = globalThis.localStorage;
  assert.deepStrictEqual(store.getTimedScores(), []);
  const stats = store.getStats();
  assert.strictEqual(stats.solo.timedBest, 0);
  assert.deepStrictEqual([stats.solo.games, stats.solo.answered, stats.solo.correct, stats.solo.bestStreak], [5, 50, 40, 7]);
  assert.deepStrictEqual(stats.solo.categories.general, { answered: 10, correct: 8 });
  assert.deepStrictEqual([stats.duel.wins, stats.duel.recent.length], [2, 1]);
  assert.deepStrictEqual([stats.party.games, stats.party.recent.length, stats.party.recent[0].score], [1, 1, 1340]);
  assert.deepStrictEqual(stats.days, { last: "2026-12-27", current: 3, best: 4 });
  assert.strictEqual(storage.getItem("highScores"), legacy);
  assert.strictEqual(store.getHighScores().length, 1);
  assert.strictEqual(JSON.parse(storage.getItem("qq.lastResult")), null);
  assert.strictEqual(storage.getItem("qq.scoring"), "2");

  // 新成績：重新載入（再跑一次 store.js）不會再清
  assert.strictEqual(store.addTimedScore({ name: "new", score: 870 }).rank, 1);
  assert.strictEqual(store.recordSolo({ answers: [{ correct: true, category: "general" }], bestStreak: 1, key: "g2", timedScore: 870 }), true);
  assert.strictEqual(store.migrateScoring(), false);
  store = freshStore({ ...storage.data });
  assert.deepStrictEqual(store.getTimedScores().map((e) => e.score), [870]);
  assert.strictEqual(store.getStats().solo.timedBest, 870);
  assert.strictEqual(store.getStats().party.recent[0].score, 1340, "party history kept");
  assert.strictEqual(store.addTimedScore({ name: "x", score: 1001 }).rank, null, "over 1000 rejected");
});

test("store: fresh install just writes the marker", () => {
  const store = freshStore({});
  assert.strictEqual(globalThis.localStorage.getItem("qq.scoring"), "2");
  assert.deepStrictEqual(store.getTimedScores(), []);
  assert.strictEqual(globalThis.localStorage.getItem("qq.stats"), null);
});

// ---- 表情的權限（假伺服器的 partyAccess，和 database.rules.json 的 parties/$code/reactions 一致）----

test("fake rules: reactions — own entry only (players, ghosts, watchers), server time, 800 ms limit, emoji 0–5, host cleanup", () => {
  const { partyAccess } = require(path.join(__dirname, "..", "js", "party-room.js"));
  const NOW = 1.8e12;
  const P = "parties/123456";
  const base = (extra = {}) => ({
    parties: {
      123456: {
        touchedAt: NOW - 60000,
        config: { mode: "survival", settings: { category: "all", revealMs: 5000 } },
        stage: "lobby",
        seats: { p1: { uid: "H", name: "Host" }, p2: { uid: "G", name: "Guest" } },
        presence: { p1: { session: "a.1", online: true, seen: NOW - 1000 }, p2: { session: "b.1", online: true, seen: NOW - 1000 } },
        watchers: { W: { name: "Watch", seen: NOW - 1000 } },
        ...extra,
      },
    },
  });
  const write = (uid, before, key, value) => {
    const after = JSON.parse(JSON.stringify(before));
    const room = after.parties["123456"];
    room.reactions = { ...(room.reactions || {}) };
    if (value === null) delete room.reactions[key];
    else room.reactions[key] = value;
    if (!Object.keys(room.reactions).length) delete room.reactions;
    return partyAccess({ uid, type: "write", paths: [`${P}/reactions/${key}`], before, after, now: NOW });
  };
  const rx = (emoji = 1, at = NOW) => ({ emoji, at });
  assert.strictEqual(write("G", base(), "G", rx()), true, "seated guest");
  assert.strictEqual(write("H", base({ stage: "playing" }), "H", rx()), true, "host while playing (phase is checked by the client)");
  assert.strictEqual(write("W", base(), "W", rx(5)), true, "watcher");
  assert.strictEqual(write("G", base(), "H", rx()), false, "other player's entry");
  assert.strictEqual(write("W", base(), "G", rx()), false, "watcher spoofing a seat");
  assert.strictEqual(write("X", base(), "X", rx()), false, "non-member");
  assert.strictEqual(write("G", base(), "G", rx(1, NOW - 1)), false, "client time");
  assert.strictEqual(write("G", base({ reactions: { G: rx(0, NOW - 500) } }), "G", rx()), false, "too fast");
  assert.strictEqual(write("G", base({ reactions: { G: rx(0, NOW - 800) } }), "G", rx()), true, "800 ms later");
  assert.strictEqual(write("G", base(), "G", rx(6)), false, "emoji 6");
  assert.strictEqual(write("G", base(), "G", rx(-1)), false, "emoji -1");
  assert.strictEqual(write("G", base(), "G", { ...rx(), x: 1 }), false, "extra key");
  assert.strictEqual(write("G", base({ touchedAt: NOW - 3600001 }), "G", rx()), false, "expired room");
  assert.strictEqual(write("H", base({ reactions: { G: rx(0, NOW - 5000) } }), "G", null), true, "host deletes a guest's entry");
  assert.strictEqual(write("H", base({ reactions: { H: rx(0, NOW - 100) } }), "H", null), false, "host cannot delete own (rate-limit bypass)");
  assert.strictEqual(write("G", base({ reactions: { W: rx(0, NOW - 5000) } }), "W", null), false, "guest deletes other's");
  assert.strictEqual(write("G", base({ reactions: { G: rx(0, NOW - 100) } }), "G", null), false, "guest deletes own (rate-limit bypass)");
});

// ---- 執行 ----

const report = [];
let failed = 0;
for (const { name, fn } of tests) {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    failed++;
    console.log(`FAIL ${name}`);
    console.log(String(error && error.stack ? error.stack : error).split("\n").slice(0, 6).map((l) => `     ${l}`).join("\n"));
  }
}
for (const line of report) console.log(`info ${line}`);
console.log(`\n${tests.length - failed}/${tests.length} passed`);
if (failed) process.exit(1);
