// 多人房間測試：node tests/party-room.test.js（用 room.js 的假伺服器＋簡化權限＋模擬時鐘，不需要網路）
"use strict";

const assert = require("assert");
const path = require("path");
const room = require(path.join(__dirname, "..", "js", "room.js"));
const partyRoom = require(path.join(__dirname, "..", "js", "party-room.js"));
const party = require(path.join(__dirname, "..", "js", "party.js"));
const BANK = require(path.join(__dirname, "..", "js", "questions.js"));

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

// ---- 模擬時鐘 ----

function simClock(start = 1.7e12) {
  let time = start;
  let seq = 0;
  const queue = [];
  const flush = async () => {
    for (let i = 0; i < 3; i++) await new Promise((resolve) => setImmediate(resolve));
  };
  return {
    now: () => time,
    setTimeout(fn, ms) {
      const id = ++seq;
      queue.push({ id, at: time + Math.max(0, ms || 0), fn });
      return id;
    },
    clearTimeout(id) {
      const i = queue.findIndex((entry) => entry.id === id);
      if (i >= 0) queue.splice(i, 1);
    },
    async advance(ms) {
      const end = time + ms;
      for (;;) {
        await flush();
        queue.sort((a, b) => a.at - b.at || a.id - b.id);
        const next = queue[0];
        if (!next || next.at > end) break;
        queue.shift();
        time = next.at;
        next.fn();
      }
      time = end;
      await flush();
    },
  };
}

const memory = () => {
  let value = null;
  return { get: () => value, set: (code) => { value = code || null; } };
};

function world() {
  const clock = simClock();
  const server = room.createFakeServer({ latencyMs: 20, timers: clock, authorize: partyRoom.partyAccess });
  const codes = ["111111", "222222", "333333", "444444", "555555", "666666", "777777"];
  let n = 0;
  const randomCode = () => codes[n++ % codes.length];
  const people = {};
  const person = (uid) => {
    if (!people[uid]) people[uid] = { backend: server.client(uid), storage: memory() };
    return people[uid];
  };
  const open = (fn) => {
    const promise = fn();
    promise.catch(() => {});
    return promise;
  };
  async function settle(promise, ms = 3000) {
    let done = false;
    let value;
    let error;
    promise.then((v) => { done = true; value = v; }, (e) => { done = true; error = e; });
    for (let waited = 0; !done && waited < ms; waited += 20) await clock.advance(20);
    if (!done) throw new Error("promise did not settle");
    if (error) throw error;
    return value;
  }
  const create = (uid, options = {}) => settle(open(() => partyRoom.create({ ...person(uid), bank: BANK, randomCode, name: uid, mode: "survival", ...options })));
  const join = (uid, code, options = {}) => settle(open(() => partyRoom.join({ ...person(uid), bank: BANK, code, name: uid, ...options })));
  async function until(check, ms = 60000, label = "condition") {
    for (let waited = 0; waited <= ms; waited += 50) {
      if (check()) return;
      await clock.advance(50);
    }
    throw new Error(`timed out waiting for ${label}`);
  }
  return { clock, server, person, create, join, settle, until };
}

const rightOption = (state) => state.questions[state.questionIndex].options.indexOf(0);
const wrongOption = (state) => state.questions[state.questionIndex].options.findIndex((o) => o !== 0);

async function lobby(w, n, options = {}) {
  const host = await w.create("h", options);
  const guests = [];
  for (let i = 1; i < n; i++) guests.push(await w.join(`g${i}`, host.code));
  await w.until(() => host.view().seats.length === n && host.view().seats.every((s) => s.online), 5000, "everyone online");
  return { host, guests, all: [host, ...guests] };
}

// 等到第 index 題開放作答（所有人都看得到題目）
async function questionOpen(w, rooms, index) {
  await w.until(() => rooms.every((r) => {
    const g = r.view().game;
    return g && g.state.phase === "question" && g.state.questionIndex === index && r.serverNow() >= g.showAt;
  }), 30000, `question ${index}`);
}

// ---- 建立、加入、客滿 ----

test("create, join into first free seats, full room, invalid / missing codes", async () => {
  const w = world();
  const { host, guests } = await lobby(w, 8);
  assert.strictEqual(host.code, "111111");
  assert.deepStrictEqual(host.view().seats.map((s) => s.seat), party.SEATS);
  assert.deepStrictEqual(guests.map((g) => g.view().seat), party.SEATS.slice(1));
  assert.strictEqual(guests[0].view().isHost, false);
  assert.strictEqual(host.view().isHost, true);
  assert.strictEqual(host.view().free, 0);
  await assert.rejects(w.join("late", host.code), (e) => e.code === "room-full");
  assert.strictEqual(w.server.read("parties/111111/watchers"), null, "rejected joiner's watcher entry removed");
  await assert.rejects(w.join("x", "12"), (e) => e.code === "invalid-code");
  await assert.rejects(w.join("x", "999999"), (e) => e.code === "room-not-found");
  // 有人離開後空出 p3，新的人補進 p3
  await w.settle(guests[1].leave());
  const late = await w.join("late", host.code);
  assert.strictEqual(late.view().seat, "p3");
});

test("team choice: own team, host moves anyone, random teams balanced, guests cannot move others", async () => {
  const w = world();
  const { host, guests } = await lobby(w, 5, { mode: "team" });
  // 加入時自動分到人數少的隊
  const teams = () => host.view().seats.map((s) => s.team);
  assert.deepStrictEqual(teams(), ["A", "B", "A", "B", "A"]);
  await w.settle(guests[0].setTeam("p2", "A"));
  await w.until(() => host.view().seats[1].team === "A");
  await assert.rejects(guests[0].setTeam("p3", "B"), (e) => e.code === "not-ready");
  // 規則也擋：直接寫別人的隊伍
  await assert.rejects(w.settle(w.person("g1").backend.set(`parties/${host.code}/seats/p3/team`, "B")), (e) => e.code === "denied");
  await w.settle(host.setTeam("p3", "B"));
  await w.until(() => host.view().seats[2].team === "B");
  // 全部 A → 不能開始
  for (const seat of ["p1", "p2", "p3", "p4", "p5"]) await w.settle(host.setTeam(seat, "A"));
  await w.until(() => host.view().startBlock === "teams", 3000, "teams block");
  assert.strictEqual(host.view().canStart, false);
  let i = 0;
  await w.settle(host.shuffleTeams(() => [0.1, 0.7, 0.3, 0.9, 0.5, 0.2][i++ % 6]));
  await w.until(() => {
    const t = teams();
    return t.filter((x) => x === "A").length >= 2 && t.filter((x) => x === "B").length >= 2;
  }, 3000, "shuffled");
  assert.strictEqual(host.view().canStart, true);
});

test("start validation: needs 2 players, all online; host-only config; category / reveal saved", async () => {
  const w = world();
  const host = await w.create("h", { settings: { category: "science", revealSeconds: 99 } });
  assert.deepStrictEqual(host.view().settings, { category: "science", revealMs: 30000 });
  assert.strictEqual(host.view().startBlock, "players");
  await assert.rejects(host.start(), (e) => e.code === "not-ready");
  const g = await w.join("g1", host.code);
  await w.until(() => host.view().canStart, 3000, "can start");
  await assert.rejects(g.setConfig({ mode: "scored" }), (e) => e.code === "not-ready");
  await w.settle(host.setConfig({ mode: "scored", category: "animals", revealSeconds: 1 }));
  await w.until(() => g.view().mode === "scored" && g.view().settings.category === "animals" && g.view().settings.revealMs === 3000);
  // 房客斷線 → 不能開始
  w.person("g1").backend.drop();
  await w.until(() => host.view().startBlock === "offline", 20000, "offline block");
  w.person("g1").backend.restore();
  await w.until(() => host.view().canStart && g.view().connected, 20000, "back online");
  await assert.rejects(g.start(), (e) => e.code === "not-ready");
});

// ---- 比賽 ----

test("survival: guests' answer events resolved by host in arrival order; eliminations, ghosts, winner, stage done", async () => {
  const w = world();
  const { host, guests, all } = await lobby(w, 4);
  await w.settle(host.start());
  await w.until(() => all.every((r) => r.view().status === "playing"), 3000, "playing");
  // 第 1 題：p4 答錯被淘汰
  await questionOpen(w, all, 0);
  let state = host.view().game.state;
  assert.strictEqual(await w.settle(guests[0].answer(rightOption(state))), true);
  assert.strictEqual(await w.settle(guests[0].answer(rightOption(state))), false, "second answer rejected locally");
  await w.settle(guests[1].answer(rightOption(state)));
  await w.settle(guests[2].answer(wrongOption(state)));
  assert.strictEqual(host.view().game.state.phase, "question", "host not answered yet");
  await w.settle(host.answer(rightOption(state)));
  await w.until(() => guests[2].view().game.state.phase === "reveal", 3000, "reveal");
  assert.strictEqual(guests[2].view().game.me.role, "ghost");
  assert.deepStrictEqual(guests[0].view().game.info.pending, []);
  // 規則：不能重寫自己的作答、不能替別人作答
  const b1 = w.person("g1").backend;
  await assert.rejects(w.settle(b1.set(`parties/${host.code}/events/p2/0`, { game: 1, option: 0, elapsedMs: 1, at: { ".sv": "timestamp" } })), (e) => e.code === "denied");
  await assert.rejects(w.settle(b1.set(`parties/${host.code}/events/p3/1`, { game: 1, option: 0, elapsedMs: 1, at: { ".sv": "timestamp" } })), (e) => e.code === "denied");
  // 第 2 題：幽靈答對（不影響），p3 時間到被淘汰，p2 答錯 → p1 獲勝
  await questionOpen(w, all, 1);
  state = host.view().game.state;
  await w.settle(guests[2].answer(rightOption(state)));
  await w.settle(guests[0].answer(wrongOption(state)));
  await w.settle(host.answer(rightOption(state)));
  await w.until(() => host.view().game.state.phase === "reveal", 20000, "deadline reveal");
  const result = host.view().game.result;
  assert.strictEqual(result.winner, "p1");
  assert.strictEqual(result.standings.find((s) => s.seat === "p4").ghostCorrect, 1);
  await w.until(() => all.every((r) => r.view().status === "finished"), 10000, "finished");
  assert.strictEqual(w.server.read(`parties/${host.code}/stage`), "done");
  assert.ok(guests[1].view().game.result.recordable);
});

test("scored: player disconnect > 15 s during game -> host sends leave; game continues", async () => {
  const w = world();
  const { host, guests, all } = await lobby(w, 3, { mode: "scored" });
  await w.settle(host.start());
  await questionOpen(w, all, 0);
  w.person("g2").backend.drop(); // p3 斷線（伺服器馬上知道）
  const lostAt = w.clock.now();
  await w.until(() => host.view().game.state.players.p3.left === true, 30000, "p3 left");
  assert.ok(w.clock.now() - lostAt >= partyRoom.PLAYER_GONE_MS, "not before 15 s");
  // 不等 p3：其他兩人答完就公布
  await questionOpen(w, [host, guests[0]], host.view().game.state.questionIndex);
  const state = host.view().game.state;
  await w.settle(host.answer(rightOption(state)));
  await w.settle(guests[0].answer(rightOption(state)));
  await w.until(() => host.view().game.state.phase === "reveal", 3000, "reveal without p3");
  // p3 回來：仍在座位上，這一局是「已離開」
  w.person("g2").backend.restore();
  await w.until(() => guests[1].view().connected && guests[1].view().game.me.role === "left", 10000, "p3 sees left");
});

test("host gone mid-game: undecided -> aborted for guests; host reconnecting late also aborts", async () => {
  const w = world();
  const { host, guests, all } = await lobby(w, 3, { mode: "scored" });
  await w.settle(host.start());
  await questionOpen(w, all, 0);
  w.person("h").backend.drop({ silent: false });
  await w.until(() => guests.every((g) => g.view().status === "finished"), 20000, "guests end");
  for (const g of guests) {
    const v = g.view();
    assert.strictEqual(v.closedReason, "host-gone");
    assert.strictEqual(v.game.result.aborted, true);
    assert.strictEqual(v.game.result.recordable, false);
  }
  w.person("h").backend.restore();
  await w.until(() => host.view().game.state.phase === "aborted", 10000, "host aborts too");
});

test("host leaves after survival winner decided (reveal) -> guests finished and recordable; room deleted", async () => {
  const w = world();
  const { host, guests, all } = await lobby(w, 2, { settings: { revealSeconds: 30 } });
  await w.settle(host.start());
  await questionOpen(w, all, 0);
  const state = host.view().game.state;
  await w.settle(guests[0].answer(rightOption(state)));
  await w.settle(host.answer(wrongOption(state)));
  await w.until(() => guests[0].view().game.state.phase === "reveal", 3000, "reveal");
  assert.strictEqual(guests[0].view().game.state.winner, "p2");
  await w.settle(host.leave());
  assert.strictEqual(w.server.read(`parties/${host.code}`), null, "host leaving deletes the room");
  await w.until(() => guests[0].view().status === "finished", 3000, "guest finished");
  const r = guests[0].view().game.result;
  assert.strictEqual(r.aborted, false);
  assert.strictEqual(r.recordable, true);
  assert.strictEqual(r.winner, "p2");
  assert.strictEqual(guests[0].view().closedReason, "room-closed");
});

test("host leaves mid-game undecided -> guests aborted; lobby leave -> closed", async () => {
  const w = world();
  const { host, guests, all } = await lobby(w, 3, { mode: "team" });
  await w.settle(host.start());
  await questionOpen(w, all, 0);
  await w.settle(host.leave());
  await w.until(() => guests.every((g) => g.view().status === "finished"), 3000, "guests end");
  assert.ok(guests.every((g) => g.view().game.result.aborted));
  const w2 = world();
  const l = await lobby(w2, 2);
  await w2.settle(l.host.leave());
  await w2.until(() => l.guests[0].view().status === "closed", 3000, "closed");
});

test("survival with 0 questions played (opponent leaves during intro) is not recordable", async () => {
  const w = world();
  const { host, guests } = await lobby(w, 2);
  await w.settle(host.start());
  await w.until(() => guests[0].view().status === "playing", 3000, "playing");
  await w.settle(guests[0].leave());
  await w.until(() => host.view().status === "finished", 3000, "finished");
  const r = host.view().game.result;
  assert.strictEqual(r.questionsPlayed, 0);
  assert.strictEqual(r.recordable, false);
});

test("late joiner watches the game (read-only) and takes a free seat for the next game", async () => {
  const w = world();
  const { host, guests, all } = await lobby(w, 2, { mode: "scored", settings: { revealSeconds: 3 } });
  await w.settle(host.start());
  await questionOpen(w, all, 0);
  const watcher = await w.join("late", host.code);
  assert.strictEqual(watcher.view().role, "watcher");
  assert.strictEqual(watcher.view().status, "playing");
  assert.ok(watcher.view().game.state);
  assert.strictEqual(watcher.view().game.me, null);
  assert.strictEqual(await w.settle(watcher.answer(0)), false, "watchers cannot answer");
  await assert.rejects(w.settle(w.person("late").backend.set(`parties/${host.code}/seats/p3`, { uid: "late", name: "late" })), (e) => e.code === "denied");
  assert.deepStrictEqual(host.view().watchers.map((x) => x.name), ["late"]);
  // 打完 10 題
  for (let i = 0; i < 10; i++) {
    if (process.env.DEBUG) console.log("q", i, host.view().game.state.phase, host.view().game.state.questionIndex);
    await questionOpen(w, all, i);
    const state = host.view().game.state;
    await w.settle(host.answer(rightOption(state)));
    await w.settle(guests[0].answer(i % 2 ? rightOption(state) : wrongOption(state)));
  }
  await w.until(() => watcher.view().seat === "p3", 30000, "watcher seated after game");
  assert.strictEqual(watcher.view().status, "finished");
  assert.strictEqual(w.server.read(`parties/${host.code}/watchers`), null);
  await w.settle(host.backToLobby());
  await w.until(() => watcher.view().status === "lobby" && host.view().canStart, 5000, "lobby");
  await w.settle(host.start());
  await w.until(() => watcher.view().status === "playing", 3000, "watcher plays next game");
  assert.strictEqual(watcher.view().game.id, 2);
  assert.ok(watcher.view().game.state.players.p3);
  assert.strictEqual(watcher.view().game.me.role, "player");
});

test("room deletion only by host; creating a new room never deletes someone else's", async () => {
  const w = world();
  const { host, guests } = await lobby(w, 2);
  const b = w.person("g1").backend;
  await assert.rejects(w.settle(b.set(`parties/${host.code}`, null)), (e) => e.code === "denied");
  await assert.rejects(w.settle(b.set(`parties/${host.code}/game`, { id: 1, state: "{}" })), (e) => e.code === "denied");
  await assert.rejects(w.settle(b.set(`parties/${host.code}/stage`, "playing")), (e) => e.code === "denied");
  // 房客自己開房：房主的房間還在
  const mine = await w.create("g1");
  assert.notStrictEqual(mine.code, host.code);
  assert.ok(w.server.read(`parties/${host.code}`), "host room survives");
  assert.strictEqual(w.person("g1").storage.get(), mine.code);
  void guests;
  // 房主開新房：自己的舊房間刪掉
  const again = await w.create("h");
  assert.strictEqual(w.server.read(`parties/${host.code}`), null);
  assert.ok(w.server.read(`parties/${again.code}`));
  // 有人在用的房號不能被覆蓋
  await assert.rejects(w.settle(w.person("z").backend.set(`parties/${again.code}`, {
    touchedAt: { ".sv": "timestamp" }, stage: "lobby", config: { mode: "survival", settings: { category: "all", revealMs: 5000 } },
    seats: { p1: { uid: "z", name: "z" } }, presence: { p1: { session: "a.0", online: true, seen: { ".sv": "timestamp" } } },
  })), (e) => e.code === "denied");
});

test("resume after reload keeps seat and timing; tab replaced closes the old one", async () => {
  const w = world();
  const { host, guests, all } = await lobby(w, 2, { mode: "scored" });
  await w.settle(host.start());
  await questionOpen(w, all, 0);
  const shownElapsed = guests[0].elapsedMs();
  // 房客重新整理
  w.person("g1").backend.kill();
  w.person("g1").backend = w.server.client("g1");
  const again = await w.settle(partyRoom.resume({ backend: w.person("g1").backend, storage: w.person("g1").storage, bank: BANK }));
  assert.strictEqual(again.view().seat, "p2");
  assert.ok(again.elapsedMs() >= shownElapsed, "timer not restarted");
  // 同一個人在另一個分頁打開
  const other = await w.settle(partyRoom.resume({ backend: w.server.client("g1"), storage: w.person("g1").storage, bank: BANK }));
  await w.until(() => again.view().closedReason === "replaced", 15000, "old tab replaced");
  assert.strictEqual(other.view().seat, "p2");
});

test("lobby: player offline 30 s loses the seat; host offline 30 s closes the room for guests", async () => {
  const w = world();
  const { host, guests } = await lobby(w, 3);
  w.person("g2").backend.drop();
  await w.until(() => host.view().seats.length === 2, 60000, "seat freed");
  w.person("h").backend.drop();
  await w.until(() => guests[0].view().status === "closed" && guests[0].view().closedReason === "host-gone", 60000, "closed");
});

// ---- 房主離開太久、晚到的作答、同時入座、權限、觀戰者清理、寫入失敗 ----

// 房主重新開啟頁面（離開 awayMs 毫秒）
async function hostReload(w, awayMs) {
  w.person("h").backend.kill();
  await w.clock.advance(awayMs);
  w.person("h").backend = w.server.client("h");
  return w.settle(partyRoom.resume({ backend: w.person("h").backend, storage: w.person("h").storage, bank: BANK }));
}

test("host reopens after > 10 s mid-game: host and guests agree (aborted when undecided)", async () => {
  for (const mode of ["survival", "scored"]) {
    const w = world();
    const { host, guests, all } = await lobby(w, 3, { mode });
    await w.settle(host.start());
    await questionOpen(w, all, 0);
    w.person("h").backend.kill();
    await w.until(() => guests.every((g) => g.view().status === "finished"), 30000, "guests end");
    w.person("h").backend = w.server.client("h");
    const again = await w.settle(partyRoom.resume({ backend: w.person("h").backend, storage: w.person("h").storage, bank: BANK }));
    await w.until(() => again.view().status === "finished", 10000, "host ends too");
    assert.strictEqual(again.view().game.state.phase, "aborted", mode);
    for (const g of guests) assert.strictEqual(g.view().game.state.phase, "aborted", mode);
    assert.strictEqual(again.view().game.result.recordable, false);
    await w.until(() => w.server.read(`parties/${host.code}/stage`) === "done", 3000, "stage done");
  }
});

test("host reopens after > 10 s once survival is decided: everyone finished and recordable with the same winner", async () => {
  const w = world();
  const { host, guests, all } = await lobby(w, 2, { settings: { revealSeconds: 30 } });
  await w.settle(host.start());
  await questionOpen(w, all, 0);
  const state = host.view().game.state;
  await w.settle(guests[0].answer(rightOption(state)));
  await w.settle(host.answer(wrongOption(state)));
  await w.until(() => guests[0].view().game.state.phase === "reveal", 3000, "reveal");
  const again = await hostReload(w, 12000);
  await w.until(() => again.view().status === "finished" && guests[0].view().status === "finished", 10000, "both finished");
  for (const r of [again, guests[0]]) {
    const result = r.view().game.result;
    assert.strictEqual(result.recordable, true);
    assert.strictEqual(result.winner, "p2");
  }
});

test("host reopens quickly (3 s): the game simply goes on", async () => {
  const w = world();
  const { host, guests, all } = await lobby(w, 2, { mode: "scored" });
  await w.settle(host.start());
  await questionOpen(w, all, 0);
  const again = await hostReload(w, 3000);
  await w.clock.advance(1000);
  assert.strictEqual(again.view().status, "playing");
  assert.strictEqual(guests[0].view().closedReason, null);
  const state = again.view().game.state;
  await w.settle(again.answer(rightOption(state)));
  await w.settle(guests[0].answer(rightOption(state)));
  await w.until(() => guests[0].view().game.state.phase === "reveal", 3000, "game continues");
});

test("host offline in-page for 9 s (guests not yet sure): host aborts on return and guests follow", async () => {
  const w = world();
  const { host, guests, all } = await lobby(w, 3, { mode: "scored" });
  await w.settle(host.start());
  await questionOpen(w, all, 0);
  w.person("h").backend.drop();
  await w.clock.advance(9000);
  assert.ok(guests.every((g) => g.view().status === "playing"), "guests still waiting");
  w.person("h").backend.restore();
  await w.until(() => [host, ...guests].every((r) => r.view().status === "finished"), 10000, "all end");
  for (const r of [host, ...guests]) assert.strictEqual(r.view().game.state.phase, "aborted");
});

test("guest answer reaching the server after the deadline returns false (host rejects it too)", async () => {
  const w = world();
  const { host, guests, all } = await lobby(w, 3, { mode: "scored" });
  await w.settle(host.start());
  await questionOpen(w, all, 0);
  const state = host.view().game.state;
  await w.clock.advance(state.deadline - 10 - w.clock.now()); // 送出時還沒截止，伺服器收到時已經截止
  assert.strictEqual(await w.settle(guests[0].answer(rightOption(state))), false);
  await w.until(() => host.view().game.state.phase === "reveal", 3000, "reveal");
  assert.strictEqual((host.view().game.state.turn.answers || {}).p2, undefined);
});

// 房主的手機收到房間資料比較慢：截止前送到伺服器的作答，晚到房主手上也要算。
function slowView(backend, clock, ms) {
  return { ...backend, watch: (p, onValue, onError) => backend.watch(p, (value) => clock.setTimeout(() => onValue(value), ms), onError) };
}

test("answer stamped before the deadline but reaching the host after the tick is still counted (once)", async () => {
  const w = world();
  w.person("h").backend = slowView(w.person("h").backend, w.clock, 400);
  const { host, guests, all } = await lobby(w, 3, { mode: "scored" });
  await w.settle(host.start());
  await questionOpen(w, all, 0);
  let state = host.view().game.state;
  await w.settle(host.answer(rightOption(state)));
  await w.settle(guests[1].answer(wrongOption(state)));
  await w.clock.advance(state.deadline - 120 - w.clock.now());
  assert.strictEqual(await w.settle(guests[0].answer(rightOption(state))), true);
  await w.until(() => {
    const s = guests[0].view().game.state;
    return s.phase === "reveal" && s.turn.answers && s.turn.answers.p2;
  }, 5000, "late answer counted");
  state = host.view().game.state;
  assert.strictEqual(state.turn.answers.p2.correct, true);
  assert.ok(state.players.p2.score > 0);
  assert.strictEqual(state.players.p2.correct, 1, "applied once");
  assert.strictEqual(state.players.p1.correct, 1);
  assert.strictEqual(state.players.p3.correct, 0);
  await questionOpen(w, all, 1);
  assert.strictEqual(host.view().game.state.players.p2.correct, 1);
});

test("answeredSeats: state answers + this game's / this question's events of required seats only, seats without options", () => {
  let state = party.create({ mode: "survival", players: [1, 2, 3, 4].map((n) => ({ seat: `p${n}`, name: `n${n}` })), bank: BANK, rng: () => 0.3, now: 1000 });
  assert.deepStrictEqual(partyRoom.answeredSeats(state, 1, {}), [], "intro");
  state = party.reduce(state, { type: "tick", now: state.deadline });
  const ev = (game, option = 0) => ({ game, option, elapsedMs: 100, at: 5 });
  // p2：這一局這一題；p3：上一局；p4：別題
  const events = { p2: { 0: ev(1, 2) }, p3: { 0: ev(0) }, p4: { 1: ev(1) } };
  assert.deepStrictEqual(partyRoom.answeredSeats(state, 1, events), ["p2"]);
  assert.deepStrictEqual(partyRoom.answeredSeats(state, 1, { p2: [ev(1)] }), ["p2"], "array-shaped list from Firebase");
  assert.deepStrictEqual(partyRoom.answeredSeats(state, 1, events, (seat) => seat === "p2"), [], "seat changed hands");
  // 讀不到 events：只看狀態
  state = party.reduce(state, { type: "answer", player: "p1", questionIndex: 0, option: 1, elapsedMs: 100, now: state.turn.startedAt + 100 });
  assert.deepStrictEqual(partyRoom.answeredSeats(state, 1, undefined), ["p1"]);
  assert.deepStrictEqual(partyRoom.answeredSeats(state, 1, null), ["p1"]);
  assert.deepStrictEqual(partyRoom.answeredSeats(state, 1, events), ["p1", "p2"]);
  // 生存戰的幽靈不算（和 M 一致）
  const ghosted = JSON.parse(JSON.stringify(state));
  ghosted.players.p2.out = 0;
  assert.deepStrictEqual(partyRoom.answeredSeats(ghosted, 1, events), ["p1"]);
  // 公布階段不算
  assert.deepStrictEqual(partyRoom.answeredSeats({ ...state, phase: "reveal" }, 1, events), []);
});

// 房客收到的房間資料裡沒有 events（模擬讀不到作答紀錄）
function withoutEvents(backend) {
  return { ...backend, watch: (p, onValue, onError) => backend.watch(p, (value) => onValue(value && { ...value, events: undefined }), onError) };
}

test("answered count is live on every phone: guests see others' answers before the host writes the state; never decreases; fallback without events", async () => {
  const w = world();
  const real = w.person("h").backend;
  let stalled = false;
  w.person("h").backend = {
    ...real,
    update: (p, values) => (stalled && "game" in values ? Promise.reject(new room.RoomError("unavailable")) : real.update(p, values)),
  };
  w.person("g3").backend = withoutEvents(w.person("g3").backend);
  const { host, guests, all } = await lobby(w, 4, { mode: "scored" });
  const [g1, g2, g3] = guests;
  await w.settle(host.start());
  await questionOpen(w, all, 0);
  const state = host.view().game.state;
  assert.deepStrictEqual(g2.view().game.answered, []);
  stalled = true; // 房主寫不出狀態：只能靠作答紀錄
  assert.strictEqual(await w.settle(g1.answer(wrongOption(state))), true);
  await w.until(() => g2.view().game.answered.includes("p2"), 2000, "g2 sees p2 answered");
  assert.strictEqual(g2.view().game.state.turn.answers, undefined, "host state not written yet");
  assert.deepStrictEqual(g2.view().game.answered, ["p2"]);
  assert.ok(!JSON.stringify(g2.view().game.answered).includes("option"), "seats only");
  assert.deepStrictEqual(g1.view().game.answered, ["p2"], "own answer counted");
  assert.deepStrictEqual(host.view().game.answered, ["p2"]);
  assert.deepStrictEqual(g3.view().game.answered, [], "no events readable -> host state only");
  stalled = false;
  await w.until(() => g3.view().game.answered.includes("p2"), 20000, "fallback catches up with the host state");
  assert.deepStrictEqual(g2.view().game.answered, ["p2"], "still counted after the state arrives (no double count)");
  await w.settle(g2.answer(rightOption(state)));
  await w.until(() => all.every((r) => r.view().game.answered.length === 2), 3000, "two answered everywhere");
  // 只增不減：計數歷程沒有變小
  const history = [];
  const off = g3.subscribe((v) => v.game && v.game.state.phase === "question" && v.game.state.questionIndex === 0 && history.push(v.game.answered.length));
  await w.settle(g3.answer(rightOption(state)));
  await w.settle(host.answer(rightOption(state)));
  await w.until(() => g3.view().game.state.phase === "reveal", 3000, "reveal");
  off();
  assert.ok(history.every((n, i) => i === 0 || n >= history[i - 1]), `never decreases: ${history}`);
  assert.deepStrictEqual(g3.view().game.answered, [], "not shown at reveal");
  // 下一題重新算
  await questionOpen(w, all, 1);
  for (const r of all) assert.deepStrictEqual(r.view().game.answered, []);
});

test("someone seated while the host starts sits the game out as a spectator (inGame false) and plays the next one", async () => {
  const w = world();
  const { host, all } = await lobby(w, 2, { mode: "scored", settings: { revealSeconds: 3 } });
  const late = await w.join("late", host.code);
  await w.until(() => host.view().seats.length === 3 && host.view().canStart, 3000, "seated");
  // 等於房主按開始時還沒看到第三人：只有兩人的一局
  const state = party.create({ mode: "scored", players: [{ seat: "p1", name: "h" }, { seat: "p2", name: "g1" }], bank: BANK, now: w.clock.now() });
  await w.settle(w.person("h").backend.update(`parties/${host.code}`, { stage: "playing", game: { id: 1, state: JSON.stringify(state) }, events: null }));
  await w.until(() => late.view().status === "playing", 3000, "late sees the game");
  assert.strictEqual(late.view().role, "player");
  assert.strictEqual(late.view().inGame, false);
  assert.strictEqual(late.view().game.me, null);
  assert.ok(all.every((r) => r.view().inGame));
  assert.strictEqual(await w.settle(late.answer(0)), false);
});

// ---- 座位換人：結算後坐進空位的人不繼承前一個人的結果 ----

test("seat changes hands after the game: newcomer in the departed survival winner's seat sees a neutral result, records nothing", async () => {
  const w = world();
  const { host, guests, all } = await lobby(w, 3, { settings: { revealSeconds: 30 } });
  await w.settle(host.start());
  await questionOpen(w, all, 0);
  const state = host.view().game.state;
  assert.deepStrictEqual(Object.values(state.players).map((p) => p.uid), ["h", "g1", "g2"], "uids stored at start");
  await w.settle(guests[1].answer(rightOption(state))); // p3 贏
  await w.settle(guests[0].answer(wrongOption(state)));
  await w.settle(host.answer(wrongOption(state)));
  await w.until(() => all.every((r) => r.view().status === "finished"), 60000, "finished");
  const winnerView = guests[1].view();
  assert.strictEqual(winnerView.game.seat, "p3");
  assert.strictEqual(winnerView.game.record.outcome, "win");
  assert.strictEqual(host.view().game.record.outcome, "loss");
  await w.settle(guests[1].leave());
  await w.until(() => !w.server.read(`parties/${host.code}/seats/p3`), 30000, "p3 freed");
  const late = await w.join("late", host.code);
  const v = late.view();
  assert.strictEqual(v.seat, "p3", "newcomer took the freed seat");
  assert.strictEqual(v.status, "finished");
  assert.strictEqual(v.inGame, false);
  assert.strictEqual(v.game.me, null);
  assert.strictEqual(v.game.seat, null);
  assert.strictEqual(v.game.record, null, "nothing to record");
  assert.strictEqual(party.recordFor(v.game.state, "p3", "late"), null);
  assert.strictEqual(party.recordFor(v.game.state, "p3"), null);
  assert.strictEqual(v.game.result.winner, "p3", "the result itself is unchanged");
  // 下一局照常玩
  await w.settle(host.backToLobby());
  await w.until(() => host.view().canStart, 5000, "lobby");
  await w.settle(host.start());
  await w.until(() => late.view().status === "playing", 3000, "next game");
  assert.strictEqual(late.view().inGame, true);
  assert.strictEqual(late.view().game.state.players.p3.uid, "late");
  assert.strictEqual(late.view().game.me.role, "alive");
});

test("seat changes hands after the game: watcher auto-seated into a seat vacated mid-game records nothing", async () => {
  const w = world();
  const { host, guests, all } = await lobby(w, 3, { mode: "scored", settings: { revealSeconds: 3 } });
  await w.settle(host.start());
  await questionOpen(w, all, 0);
  const watcher = await w.join("late", host.code);
  await w.settle(guests[1].leave()); // p3 比賽中離開
  for (let i = 0; i < 10; i++) {
    await questionOpen(w, [host, guests[0]], i);
    const s = host.view().game.state;
    await w.settle(host.answer(rightOption(s)));
    await w.settle(guests[0].answer(wrongOption(s)));
  }
  await w.until(() => watcher.view().seat === "p3", 30000, "watcher seated");
  const v = watcher.view();
  assert.strictEqual(v.status, "finished");
  assert.strictEqual(v.inGame, false);
  assert.strictEqual(v.game.me, null);
  assert.strictEqual(v.game.record, null);
  assert.strictEqual(host.view().game.record.outcome, "win");
  assert.strictEqual(guests[0].view().game.record.outcome, "loss");
});

test("seat taken by someone else just before start: the newcomer cannot answer for the old player, host lets that seat leave", async () => {
  const w = world();
  const { host, guests, all } = await lobby(w, 2, { mode: "scored", settings: { revealSeconds: 3 } });
  const late = await w.join("late", host.code);
  await w.until(() => host.view().seats.length === 3, 3000, "seated");
  // 房主開始時看到的 p3 還是已經離開的人
  const players = [{ seat: "p1", name: "h", uid: "h" }, { seat: "p2", name: "g1", uid: "g1" }, { seat: "p3", name: "old", uid: "old" }];
  const state = party.create({ mode: "scored", players, bank: BANK, now: w.clock.now() });
  await w.settle(w.person("h").backend.update(`parties/${host.code}`, { stage: "playing", game: { id: 1, state: JSON.stringify(state) }, events: null }));
  await questionOpen(w, [host, guests[0], late], 0);
  assert.strictEqual(late.view().inGame, false);
  assert.strictEqual(late.view().game.me, null);
  assert.strictEqual(await w.settle(late.answer(0)), false, "client refuses");
  // 直接寫作答事件（規則允許自己的座位）也不算：裁判只認開始時坐在那裡的人
  const q = host.view().game.state;
  await w.settle(w.person("late").backend.set(`parties/${host.code}/events/p3/0`, { game: 1, option: rightOption(q), elapsedMs: 500, at: { ".sv": "timestamp" } }));
  await w.until(() => host.view().game.state.players.p3.left === true, 5000, "p3 left the game");
  const after = host.view().game.state;
  assert.ok(!(after.turn && after.turn.answers && after.turn.answers.p3), "newcomer's event ignored");
  assert.ok(all.every((r) => r.view().inGame));
});

test("party record key: room code + game id + start time (stable on re-render, differs when the code is reused)", async () => {
  const w = world();
  const first = await w.create("h", { randomCode: () => "123456" });
  const g = await w.join("g1", first.code);
  await w.until(() => first.view().seats.every((s) => s.online) && first.view().canStart, 5000, "ready");
  await w.settle(first.start());
  await questionOpen(w, [first, g], 0);
  const key1 = first.view().game.key;
  assert.ok(key1.startsWith("123456:1:"), key1);
  assert.strictEqual(g.view().game.key, key1, "same key on every phone");
  assert.strictEqual(first.view().game.key, key1, "stable across views");
  await w.settle(first.leave()); // 房間刪掉，房號可以重用
  await w.clock.advance(1000);
  const second = await w.create("h2", { randomCode: () => "123456" });
  assert.strictEqual(second.code, "123456");
  const g2 = await w.join("g2", second.code);
  await w.until(() => second.view().seats.every((s) => s.online) && second.view().canStart, 5000, "ready 2");
  await w.settle(second.start());
  await questionOpen(w, [second, g2], 0);
  const key2 = second.view().game.key;
  assert.ok(key2.startsWith("123456:1:"), key2);
  assert.notStrictEqual(key2, key1, "reused room code + game id still gets a new key");
});

test("host never sends lobby cleanup (seat / watcher removal) while the stage is playing", async () => {
  const w = world();
  const hostBackend = w.person("h").backend;
  const updates = [];
  let hostRoom = null;
  const original = hostBackend.update.bind(hostBackend);
  // 房主這邊看到的階段（Firebase 依序送出同一個用戶端的寫入，所以以房主本機的資料為準）
  hostBackend.update = (p, values) => {
    updates.push({ stage: hostRoom ? hostRoom.view().stage : "lobby", keys: Object.keys(values) });
    return original(p, values);
  };
  const { host, guests, all } = await lobby(w, 3, { mode: "scored", settings: { revealSeconds: 3 } });
  hostRoom = host;
  await w.settle(w.person("z").backend.set(`parties/${host.code}/watchers/z`, { name: "z", seen: { ".sv": "timestamp" } }));
  await w.settle(host.start());
  await questionOpen(w, all, 0);
  w.person("g2").backend.drop(); // p3 斷線不回來
  for (let i = 0; i < 10; i++) {
    await questionOpen(w, [host, guests[0]], i);
    const s = host.view().game.state;
    await w.settle(host.answer(rightOption(s)));
    await w.settle(guests[0].answer(wrongOption(s)));
  }
  await w.until(() => host.view().status === "finished", 30000, "finished");
  const cleanupWhilePlaying = updates.filter((u) => u.stage === "playing" && u.keys.some((k) => /^(seats|presence|watchers)\//.test(k)));
  assert.deepStrictEqual(cleanupWhilePlaying, [], JSON.stringify(updates.map((u) => [u.stage, u.keys.join(",")])));
  // 結算後才清理：斷線的 p3 讓出座位、沒回報的觀戰者刪掉
  await w.until(() => !w.server.read(`parties/${host.code}/seats/p3`) && !w.server.read(`parties/${host.code}/watchers/z`), 90000, "cleanup after the game");
});

test("fake rules: one user cannot take several seats at once; host cannot rewrite a guest's seat; fields validated", async () => {
  const w = world();
  const { host } = await lobby(w, 2);
  const x = w.person("x").backend;
  const h = w.person("h").backend;
  const P = `parties/${host.code}`;
  const TS = { ".sv": "timestamp" };
  await assert.rejects(w.settle(x.update(P, { "seats/p3": { uid: "x", name: "x" }, "seats/p4": { uid: "x", name: "x" } })), (e) => e.code === "denied");
  await w.settle(x.update(P, { "seats/p3": { uid: "x", name: "x" }, "presence/p3": { session: "s.0", online: true, seen: TS } }));
  await assert.rejects(w.settle(h.set(`${P}/seats/p2`, { uid: "g1", name: "g1", team: "A" })), (e) => e.code === "denied");
  await w.settle(h.set(`${P}/seats/p2/team`, "A"));
  await assert.rejects(w.settle(x.set(`${P}/presence/p3`, { session: "other.1", online: false, seen: TS })), (e) => e.code === "denied");
  await w.settle(x.set(`${P}/presence/p3`, { session: "s.0", online: false, seen: TS }));
  await assert.rejects(w.settle(x.set(`${P}/presence/p3`, { session: "s.1", online: true, seen: 5 })), (e) => e.code === "denied");
  await assert.rejects(w.settle(x.set(`${P}/seats/p3/extra`, 1)), (e) => e.code === "denied");
  await assert.rejects(w.settle(h.set(`${P}/game`, { id: 1000, state: "{}" })), (e) => e.code === "denied");
  await assert.rejects(w.settle(h.set(`${P}/touchedAt`, 5)), (e) => e.code === "denied");
});

test("lobby: host removes watchers that stopped reporting for 60 s", async () => {
  const w = world();
  const { host } = await lobby(w, 2);
  await w.settle(w.person("z").backend.set(`parties/${host.code}/watchers/z`, { name: "z", seen: { ".sv": "timestamp" } }));
  await w.clock.advance(30000);
  assert.ok(w.server.read(`parties/${host.code}/watchers/z`), "still there after 30 s");
  await w.until(() => w.server.read(`parties/${host.code}/watchers/z`) === null, 60000, "stale watcher removed");
});

test("host's game writes failing repeatedly -> syncTrouble shown, cleared after a successful retry", async () => {
  const w = world();
  const real = w.person("h").backend;
  let failing = false;
  w.person("h").backend = {
    ...real,
    update: (p, values) => (failing && "game" in values ? Promise.reject(new room.RoomError("unavailable")) : real.update(p, values)),
  };
  const { host, guests, all } = await lobby(w, 2, { mode: "scored" });
  await w.settle(host.start());
  await questionOpen(w, all, 0);
  failing = true;
  const state = host.view().game.state;
  await w.settle(host.answer(rightOption(state)));
  await w.until(() => host.view().syncTrouble === true, 20000, "sync trouble");
  assert.strictEqual(guests[0].view().syncTrouble, false);
  failing = false;
  await w.until(() => {
    const s = guests[0].view().game.state;
    return host.view().syncTrouble === false && s.turn && s.turn.answers && s.turn.answers.p1;
  }, 20000, "recovered");
});

test("lookup: party code -> party, other codes -> duel (rooms read denied by the party-only fake), invalid -> error", async () => {
  const w = world();
  const { host } = await lobby(w, 2);
  const lookup = (code) => w.settle(partyRoom.lookup({ ...w.person("z"), code }));
  assert.strictEqual(await lookup(host.code), "party");
  assert.strictEqual(await lookup("999999"), "duel");
  await assert.rejects(lookup("12"), (e) => e.code === "invalid-code");
});

// ---- 表情 ----

const TS = { ".sv": "timestamp" };
const reactionOf = (r, seat) => r.view().reactions.find((x) => x.seat === seat);

test("reactions: send / receive in the lobby, own shown at once, cooldown, invalid index, rules (own uid only, rate limit)", async () => {
  const w = world();
  const { host, guests } = await lobby(w, 3);
  const [g1, g2] = guests;
  assert.strictEqual(host.view().canReact, true);
  assert.deepStrictEqual(host.view().reactions, []);
  const sending = g1.react(2);
  assert.deepStrictEqual(g1.view().reactions.map((r) => [r.seat, r.emoji, r.isMe]), [["p2", 2, true]], "own reaction shown before the server answers");
  assert.strictEqual(await w.settle(sending), true);
  await w.until(() => reactionOf(host, "p2") && reactionOf(g2, "p2"), 3000, "others see it");
  const seen = reactionOf(host, "p2");
  assert.deepStrictEqual([seen.from, seen.name, seen.emoji, seen.isMe, seen.player], ["p2", "g1", 2, false, false]);
  assert.deepStrictEqual(w.server.read(`parties/${host.code}/reactions/g1`).emoji, 2, "stored under the sender's uid");
  // 1 秒內再傳：本機擋下；過 1 秒可以
  assert.strictEqual(await w.settle(g1.react(3)), false, "cooldown");
  await w.clock.advance(1000);
  assert.strictEqual(await w.settle(g1.react(3)), true);
  await w.until(() => reactionOf(host, "p2").emoji === 3, 3000, "second reaction");
  for (const bad of [6, -1, 1.5, "1", null]) assert.strictEqual(await w.settle(host.react(bad)), false, `index ${bad}`);
  // 規則：不能寫別人的、太快、不是伺服器時間、編號超出
  const b2 = w.person("g2").backend;
  const path = `parties/${host.code}/reactions`;
  await assert.rejects(w.settle(b2.set(`${path}/g1`, { emoji: 1, at: TS })), (e) => e.code === "denied", "other's entry");
  await w.settle(b2.set(`${path}/g2`, { emoji: 1, at: TS }));
  await assert.rejects(w.settle(b2.set(`${path}/g2`, { emoji: 1, at: TS })), (e) => e.code === "denied", "too fast");
  await w.clock.advance(1000);
  await assert.rejects(w.settle(b2.set(`${path}/g2`, { emoji: 1, at: w.clock.now() })), (e) => e.code === "denied", "client time");
  await assert.rejects(w.settle(b2.set(`${path}/g2`, { emoji: 6, at: TS })), (e) => e.code === "denied", "emoji 6");
  await assert.rejects(w.settle(b2.set(`${path}/g2`, { emoji: 1, at: TS, x: 1 })), (e) => e.code === "denied", "extra key");
  await assert.rejects(w.settle(b2.set(`${path}/g1`, null)), (e) => e.code === "denied", "guest deletes other's");
  await assert.rejects(w.settle(w.person("z").backend.set(`${path}/z`, { emoji: 1, at: TS })), (e) => e.code === "denied", "non-member");
  // 太久以前的不再給畫面
  await w.clock.advance(5100);
  assert.deepStrictEqual(host.view().reactions, [], "stale reactions dropped");
});

test("reactions: not while a question is open; allowed at reveal (ghosts too) and on the results; watcher reactions carry the name", async () => {
  const w = world();
  const { host, guests, all } = await lobby(w, 3);
  const [g1, g2] = guests;
  await w.settle(host.start());
  await w.until(() => all.every((r) => r.view().status === "playing"), 3000, "playing");
  const watcher = await w.join("late", host.code);
  assert.strictEqual(watcher.view().role, "watcher");
  assert.strictEqual(watcher.view().game.state.phase, "intro");
  assert.strictEqual(watcher.view().canReact, false, "not during the 3-2-1 intro");
  await questionOpen(w, all, 0);
  for (const r of [...all, watcher]) {
    assert.strictEqual(r.view().canReact, false, "not while answering");
    assert.strictEqual(await w.settle(r.react(0)), false);
  }
  const state = host.view().game.state;
  await w.settle(g1.answer(wrongOption(state)));
  await w.settle(g2.answer(rightOption(state)));
  await w.settle(host.answer(rightOption(state)));
  await w.until(() => [...all, watcher].every((r) => r.view().game.state.phase === "reveal"), 3000, "reveal");
  assert.strictEqual(g1.view().game.me.role, "ghost");
  assert.ok([...all, watcher].every((r) => r.view().canReact), "reveal: everyone may react");
  assert.strictEqual(await w.settle(g1.react(1)), true, "ghost reacts");
  assert.strictEqual(await w.settle(watcher.react(5)), true, "watcher reacts");
  await w.until(() => host.view().reactions.length === 2, 3000, "host sees both");
  const [fromGhost, fromWatcher] = host.view().reactions;
  assert.deepStrictEqual([fromGhost.from, fromGhost.seat, fromGhost.emoji, fromGhost.player], ["p2", "p2", 1, true]);
  assert.deepStrictEqual([fromWatcher.from, fromWatcher.seat, fromWatcher.name, fromWatcher.emoji, fromWatcher.player], ["w:late", null, "late", 5, false]);
  // 下一題開放作答：表情不再給畫面
  await questionOpen(w, all, 1);
  assert.deepStrictEqual(host.view().reactions, []);
  assert.strictEqual(host.view().canReact, false);
  // p3 答錯、p1 答對 → p1 獲勝，結算時可以傳
  const next = host.view().game.state;
  await w.settle(g2.answer(wrongOption(next)));
  await w.settle(host.answer(rightOption(next)));
  await w.until(() => all.every((r) => r.view().status === "finished"), 20000, "finished");
  assert.ok(all.every((r) => r.view().canReact), "results: may react");
  await w.clock.advance(1000);
  assert.strictEqual(await w.settle(g2.react(4)), true);
  await w.until(() => reactionOf(host, "p3") && reactionOf(host, "p3").emoji === 4, 3000, "results reaction");
});

test("reactions: entries from before opening are not replayed; a reload skips them too", async () => {
  const w = world();
  const { host, guests } = await lobby(w, 2);
  assert.strictEqual(await w.settle(host.react(0)), true);
  await w.clock.advance(1000);
  const late = await w.join("g2", host.code);
  assert.deepStrictEqual(late.view().reactions, [], "joined after the reaction");
  await w.until(() => reactionOf(guests[0], "p1"), 3000, "existing member sees it");
  // 重新整理（resume）後不重播
  const reopened = await w.settle(partyRoom.resume({ ...w.person("g1"), bank: BANK }));
  assert.deepStrictEqual(reopened.view().reactions, []);
  await w.clock.advance(1000);
  assert.strictEqual(await w.settle(host.react(4)), true);
  await w.until(() => reactionOf(reopened, "p1") && reactionOf(reopened, "p1").emoji === 4, 3000, "new reactions after reload");
});

test("reactions: host cleans up entries of people who left (lobby / results), never during play; own entry kept", async () => {
  const w = world();
  const { host, guests } = await lobby(w, 4);
  const [g1, g2, g3] = guests;
  const path = `parties/${host.code}/reactions`;
  for (const r of [host, g1, g2, g3]) assert.strictEqual(await w.settle(r.react(1)), true);
  await w.settle(g2.leave());
  await w.until(() => w.server.read(`${path}/g2`) === null, 5000, "left guest's reaction removed");
  assert.ok(w.server.read(`${path}/g1`) && w.server.read(`${path}/g3`) && w.server.read(`${path}/h`), "others kept");
  // 比賽中離開的觀戰者：等到結算才清
  await w.settle(host.start());
  const watcher = await w.join("late", host.code);
  await w.until(() => watcher.view().game && watcher.view().game.state.phase !== "intro", 10000, "question");
  await w.until(() => watcher.view().canReact, 30000, "reveal for the watcher");
  assert.strictEqual(await w.settle(watcher.react(2)), true);
  await w.settle(watcher.leave());
  await w.clock.advance(3000);
  if (host.view().stage === "playing") assert.ok(w.server.read(`${path}/late`), "not cleaned while playing");
  await w.until(() => host.view().status === "finished", 120000, "finished");
  await w.until(() => w.server.read(`${path}/late`) === null, 5000, "watcher's reaction removed on the results screen");
  assert.ok(w.server.read(`${path}/h`), "host's own entry stays");
});

// ---- 執行 ----

(async () => {
  let failed = 0;
  let ran = 0;
  const only = process.env.ONLY;
  for (const { name, fn } of tests) {
    if (only && !name.includes(only)) continue;
    ran++;
    const began = Date.now();
    try {
      await fn();
      console.log(`ok   ${name} (${Date.now() - began} ms)`);
    } catch (error) {
      failed++;
      console.log(`FAIL ${name}`);
      console.log(String(error && error.stack ? error.stack : error).split("\n").slice(0, 8).map((l) => `     ${l}`).join("\n"));
    }
  }
  console.log(`\n${ran - failed}/${ran} passed`);
  process.exit(failed ? 1 : 0);
})();
