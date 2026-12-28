/* 紀錄：排行榜（計時挑戰）、個人統計、雙人戰績、多人戰績四個分頁。剛存的那筆由網址的 ?new=<id> 指定，?tab= 指定分頁。
   舊版不限時的排行榜（練習模式以前的成績）收在排行榜下方，只讀。 */
(function () {
  "use strict";
  const QQ = window.QQ;
  const { el } = QQ.ui;
  const { t } = QQ.i18n;
  const $ = (id) => document.getElementById(id);
  const query = new URLSearchParams(location.search);
  const scores = QQ.store.getTimedScores();
  const legacy = QQ.store.getHighScores();
  const stats = QQ.store.getStats();
  const newIndex = scores.findIndex((entry) => entry.id === query.get("new"));

  /* ---- 排行榜 ---- */

  function row(entry, index, list = scores) {
    const mine = list === scores && index === newIndex;
    const item = el("li", "score-row" + (mine ? " mine" : ""));

    const rank = el("span", "score-rank");
    const number = el("span", "", index + 1);
    number.setAttribute("aria-hidden", "true");
    rank.append(number, el("span", "sr-only", t("hs.rank", { n: index + 1 })));

    const who = el("span", "score-who");
    who.append(el("span", "score-name", entry.name || t("hs.noName")));
    if (mine) who.append(el("span", "score-note", t("hs.mine")));
    if (entry.category !== "all") who.append(el("span", "score-note", t("cat." + entry.category)));
    if (entry.noCard) who.append(el("span", "score-note", "🏅 " + t("hs.noCard")));

    item.append(rank, who, el("span", "score-points", t("game.score", { n: entry.score })));
    return item;
  }

  function renderBoard() {
    $("empty").hidden = scores.length > 0;
    $("list").hidden = scores.length === 0;
    $("list").replaceChildren(...scores.map((entry, index) => row(entry, index)));
    $("legacy").hidden = legacy.length === 0;
    $("legacyList").replaceChildren(...legacy.map((entry, index) => row(entry, index, legacy)));
    const message =
      newIndex >= 0 ? t("hs.inRank", { n: newIndex + 1 }) : query.has("missed") ? t("hs.missed") : "";
    $("message").hidden = !message;
    $("message").textContent = message;
  }

  /* ---- 統計 ---- */

  const percent = (correct, answered) => Math.round((correct / answered) * 100) + "%";

  function tile(label, value, detail) {
    const box = el("div", "tile");
    box.append(el("dt", "", label), el("dd", "tile-value", value));
    if (detail) box.append(el("dd", "tile-detail", detail));
    return box;
  }

  const wide = (box) => {
    box.classList.add("tile-wide");
    return box;
  };

  const dayCount = (key, n) => t(n === 1 ? key + "One" : key, { n }); // 英文單數 day

  function renderStats() {
    const { solo, duel, days } = stats;
    const total = QQ.store.totalGames(stats);
    $("statsEmpty").hidden = total > 0;
    $("statsBody").hidden = total === 0;
    if (total === 0) return;

    const duels = duel.wins + duel.losses + duel.draws;
    const played = solo.answered > 0;
    $("tiles").replaceChildren(
      tile(t("rec.games"), t("rec.gamesValue", { n: total }), t("rec.gamesSplit", { s: solo.games, d: duels, p: stats.party.games })),
      tile(
        t("rec.accuracy"),
        played ? percent(solo.correct, solo.answered) : t("rec.none"),
        played ? t("rec.accuracyDetail", { correct: solo.correct, answered: solo.answered }) : ""
      ),
      tile(t("rec.bestStreak"), played ? t("end.streakValue", { n: solo.bestStreak }) : t("rec.none")),
      tile(t("rec.days"), dayCount("rec.daysValue", QQ.store.currentStreak(stats)), dayCount("rec.daysBest", days.best)),
      wide(tile(t("rec.timedBest"), solo.timedBest > 0 ? t("game.score", { n: solo.timedBest }) : t("rec.none")))
    );
    $("soloNone").hidden = played;

    $("catList").replaceChildren(
      ...QQ.store.STAT_CATEGORIES.map((name) => {
        const { answered, correct } = solo.categories[name];
        const item = el("li", "cat-row");
        const head = el("p", "cat-head");
        head.append(
          el("span", "cat-name", t("cat." + name)),
          el("span", "cat-value", answered ? percent(correct, answered) : t("rec.catNone"))
        );
        const bar = el("span", "cat-bar");
        bar.setAttribute("aria-hidden", "true");
        bar.style.setProperty("--ratio", answered ? correct / answered : 0);
        item.append(head, bar);
        if (answered) item.append(el("p", "cat-detail", t("rec.accuracyDetail", { correct, answered })));
        return item;
      })
    );
  }

  /* ---- 對戰 ---- */

  function formatDate(iso) {
    const date = new Date(iso);
    if (!iso || Number.isNaN(date.getTime())) return "";
    return date.toLocaleDateString(QQ.i18n.htmlLang(), { month: "numeric", day: "numeric" });
  }

  function duelRow(entry) {
    const item = el("li", "duel-row");
    item.dataset.outcome = entry.outcome;
    const outcome = el("span", "duel-outcome", t("rec." + entry.outcome));
    const who = el("span", "duel-who");
    const name = entry.opponent || t("duel." + entry.opponentSeat);
    who.append(el("span", "duel-name", t("rec.vs", { name })));
    if (entry.forfeit) {
      who.append(el("span", "duel-tag", t(entry.outcome === "win" ? "rec.forfeitWin" : "rec.forfeitLose")));
    }
    const date = formatDate(entry.date);
    if (date) who.append(el("span", "duel-date", date));
    item.append(outcome, who, el("span", "duel-score", t("rec.score", { me: entry.me, them: entry.them })));
    return item;
  }

  function renderDuel() {
    const { duel } = stats;
    const total = duel.wins + duel.losses + duel.draws;
    $("duelEmpty").hidden = total > 0;
    $("duelBody").hidden = total === 0;
    if (total === 0) return;
    $("wld").replaceChildren(
      tile(t("rec.wins"), String(duel.wins)),
      tile(t("rec.losses"), String(duel.losses)),
      tile(t("rec.draws"), String(duel.draws))
    );
    $("duelList").replaceChildren(...duel.recent.map(duelRow));
  }

  /* ---- 多人 ---- */

  const PARTY_MODES = ["survival", "scored", "team"];

  function partyRow(entry) {
    const item = el("li", "duel-row party-row");
    item.dataset.outcome = entry.outcome;
    const outcome = el("span", "duel-outcome", t("rec." + entry.outcome));
    const who = el("span", "duel-who");
    who.append(el("span", "duel-name", t("party.mode." + entry.mode)));
    who.append(el("span", "duel-tag", t("rec.partyRank", { rank: entry.rank, n: entry.players })));
    const date = formatDate(entry.date);
    if (date) who.append(el("span", "duel-date", date));
    const value = entry.mode === "survival" ? dayCount("rec.survivedValue", entry.survived) : t("rec.partyScore", { n: entry.score });
    item.append(outcome, who, el("span", "duel-score", value));
    return item;
  }

  function renderParty() {
    const { party } = stats;
    $("partyEmpty").hidden = party.games > 0;
    $("partyBody").hidden = party.games === 0;
    if (party.games === 0) return;
    $("partyTiles").replaceChildren(
      tile(t("rec.partyGames"), t("rec.gamesValue", { n: party.games })),
      tile(t("rec.partyWins"), String(party.wins), t("rec.partyWinRate", { n: Math.round((party.wins / party.games) * 100) })),
      wide(tile(t("rec.survivalBest"), party.modes.survival > 0 ? dayCount("rec.survivedValue", party.survivalBest) : t("rec.none")))
    );
    $("partyModes").replaceChildren(...PARTY_MODES.map((mode) => tile(t("party.mode." + mode), t("rec.modeCount", { n: party.modes[mode] }))));
    $("partyList").replaceChildren(...party.recent.map(partyRow));
  }

  /* ---- 分頁：方向鍵切換，Home／End 到頭尾 ---- */

  const TABS = ["board", "stats", "duel", "party"];
  const tabs = TABS.map((name) => $("tab-" + name));
  const wanted = query.get("tab");
  let current = TABS.includes(wanted) && newIndex < 0 && !query.has("missed") ? wanted : "board";

  // focus：鍵盤切換時把焦點移到新分頁；網址只在玩家自己切換時改，重新整理會回到同一頁
  function selectTab(name, focus) {
    current = name;
    TABS.forEach((other, index) => {
      const on = other === name;
      tabs[index].setAttribute("aria-selected", String(on));
      tabs[index].tabIndex = on ? 0 : -1;
      $("panel-" + other).hidden = !on;
    });
    if (focus) tabs[TABS.indexOf(name)].focus();
  }

  function switchTab(name, focus) {
    selectTab(name, focus);
    try {
      history.replaceState(null, "", location.pathname + (name === "board" ? "" : "?tab=" + name));
    } catch (e) {
      // file:// 可能不允許，不影響切換
    }
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => switchTab(TABS[index], false));
    tab.addEventListener("keydown", (event) => {
      const moves = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: TABS.length - 1 };
      if (!(event.key in moves)) return;
      event.preventDefault();
      switchTab(TABS[(moves[event.key] + TABS.length) % TABS.length], true);
    });
  });

  function render() {
    renderBoard();
    renderStats();
    renderDuel();
    renderParty();
  }

  QQ.i18n.onChange(render);
  render();
  selectTab(current, false);
  const mine = document.querySelector(".mine");
  if (mine) mine.scrollIntoView({ block: "nearest" });
})();
