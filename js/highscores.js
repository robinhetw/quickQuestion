/* 排行榜。剛存的那筆由網址的 ?new=<id> 指定。 */
(function () {
  "use strict";
  const QQ = window.QQ;
  const { el } = QQ.ui;
  const { t } = QQ.i18n;
  const $ = (id) => document.getElementById(id);
  const query = new URLSearchParams(location.search);
  const scores = QQ.store.getHighScores();
  const newIndex = scores.findIndex((entry) => entry.id === query.get("new"));

  function row(entry, index) {
    const mine = index === newIndex;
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

  function render() {
    $("empty").hidden = scores.length > 0;
    $("list").hidden = scores.length === 0;
    $("list").replaceChildren(...scores.map(row));
    const message =
      newIndex >= 0 ? t("hs.inRank", { n: newIndex + 1 }) : query.has("missed") ? t("hs.missed") : "";
    $("message").hidden = !message;
    $("message").textContent = message;
  }

  QQ.i18n.onChange(render);
  render();
  const mine = document.querySelector(".mine");
  if (mine) mine.scrollIntoView({ block: "nearest" });
})();
