/* 雙人結算：勝負、數據、稱號、自己的答錯回顧、再戰一場。 */
(function () {
  "use strict";
  const QQ = window.QQ;
  const { el, icon } = QQ.ui;
  const { t, pick } = QQ.i18n;
  const { $, rivalOf, playerName, versionNotice } = QQ.duelCommon;

  const PLAYERS = ["p1", "p2"];
  const bank = new Map((QQ.questions || []).map((question) => [question.id, question]));

  function verdict(view) {
    const { winner, reason } = view.game.summary;
    if (reason === "draw") return ["draw", t("duel.end.draw"), t("duel.end.drawSub")];
    const won = winner === view.seat;
    const title = won ? t("duel.end.win") : t("duel.end.lose", { name: playerName(view, winner) });
    if (reason === "forfeit") return [won ? "win" : "lose", title, t(won ? "duel.end.forfeitWin" : "duel.end.forfeitLose")];
    return [won ? "win" : "lose", title, t(won ? "duel.end.winSub" : "duel.end.loseSub")];
  }

  function finalCard(view, seat) {
    const { players } = view.game.summary;
    const card = el("section", "final " + seat);
    const name = el("p", "side-name");
    name.append(el("span", "side-label", playerName(view, seat)));
    if (seat === view.seat) name.append(el("span", "you", t("duel.you")));
    const score = el("p", "final-score", players[seat].score);
    score.append(el("small", "", t("end.unit")));
    const titles = el("ul", "titles");
    titles.setAttribute("aria-label", t("duel.end.titles"));
    titles.append(...players[seat].titles.map((title) => el("li", "", t("duel.title." + title))));
    card.append(name, score, titles);
    return card;
  }

  function renderStats(view) {
    const { players } = view.game.summary;
    const { history = [], mode } = view.game.state;
    const rows = [
      ["duel.end.correct", (p) => t("end.correctValue", { n: p.correctCount, total: history.length })],
      ["duel.end.average", (p) => (p.averageMs === null ? t("duel.end.none") : t("duel.res.seconds", { n: (p.averageMs / 1000).toFixed(1) }))],
      ["duel.end.streak", (p) => t("end.streakValue", { n: p.bestStreak })],
    ];
    if (mode === "buzz") rows.push(["duel.end.buzz", (p) => t("end.streakValue", { n: p.buzzWins })]);

    const head = el("tr");
    head.append(el("td"), ...PLAYERS.map((seat) => {
      const cell = el("th", seat, playerName(view, seat));
      cell.scope = "col";
      return cell;
    }));
    $("compareHead").replaceChildren(head);
    $("compareBody").replaceChildren(...rows.map(([key, value]) => {
      const row = el("tr");
      const label = el("th", "", t(key));
      label.scope = "row";
      row.append(label, ...PLAYERS.map((seat) => el("td", "", value(players[seat]))));
      return row;
    }));
  }

  function reviewAnswer(right, label, text) {
    const row = el("p", "review-answer " + (right ? "right" : "wrong"));
    row.append(icon(right ? "check" : "cross"), el("span", "review-label", label), el("span", "review-text", text));
    return row;
  }

  function renderReview(view) {
    const { seat } = view;
    const { history = [], questions, mode } = view.game.state;
    const items = [];
    history.forEach((round, index) => {
      const question = bank.get(round.questionId);
      const { correct, option } = round[seat];
      // 搶答時沒輪到自己作答的題目不算答錯。
      const hadTurn = mode === "sync" || option !== undefined || round.buzzer === seat;
      if (correct || !hadTurn || !question) return;
      const chosen = option === undefined ? null : question.answers[questions[index].options[option]];
      const item = el("li", "review-item");
      item.append(
        el("p", "review-question", pick(question.question)),
        chosen ? reviewAnswer(false, t("end.yourAnswer"), pick(chosen)) : reviewAnswer(false, t("duel.end.noAnswer"), ""),
        reviewAnswer(true, t("end.rightAnswer"), pick(question.answers[0]))
      );
      items.push(item);
    });
    $("review").hidden = items.length === 0;
    $("reviewList").replaceChildren(...items);
  }

  // 房客先按「再戰一場」，再由房主開始。對手離開後改成開新房間。
  function rematchState(view) {
    const { seat, isHost, canStart, opponent, closedReason, players } = view;
    const name = playerName(view, rivalOf(seat));
    if (closedReason || !opponent || opponent.left) return { action: "new", note: t("duel.again.gone", { name }) };
    if (!opponent.online) return { action: "wait", note: t("duel.again.offline", { name }) };
    const notice = versionNotice(view);
    if (notice) return { action: notice.canReload ? "reload" : "wait", note: notice.text };
    if (isHost) {
      return canStart
        ? { action: "start", note: t("duel.again.hostGo", { name }) }
        : { action: "wait", note: t("duel.again.hostWait", { name }) };
    }
    return players[seat].ready
      ? { action: "unready", note: t("duel.again.guestWait", { name }) }
      : { action: "ready", note: t("duel.again.guest", { name }) };
  }

  const AGAIN_LABEL = { new: "duel.newRoom", reload: "duel.reload", unready: "duel.again.cancel" };

  function render(view) {
    const [outcome, title, sub] = verdict(view);
    $("verdict").dataset.outcome = outcome;
    $("verdictTitle").textContent = title;
    $("verdictSub").textContent = sub;
    $("finals").replaceChildren(...PLAYERS.map((seat) => finalCard(view, seat)));
    renderStats(view);
    renderReview(view);
    const { action, note } = rematchState(view);
    $("againNote").textContent = note;
    $("again").textContent = t(AGAIN_LABEL[action] || "duel.again");
    $("again").dataset.action = action;
    $("again").disabled = action === "wait" || (action !== "new" && !view.connected);
  }

  QQ.duelEnd = { render };
})();
