/* 雙人畫面共用：玩家名稱、提示訊息、聲音、螢幕保持開啟。 */
(function () {
  "use strict";
  const QQ = window.QQ;
  const { t } = QQ.i18n;
  const $ = (id) => document.getElementById(id);

  const rivalOf = (seat) => (seat === "p1" ? "p2" : "p1");

  // 沒填名字時 room 會存成 P1／P2，顯示時換成看的人的語言
  function playerName(view, seat) {
    const player = view.players[seat];
    return player && player.name !== seat.toUpperCase() ? player.name : t("duel." + seat);
  }

  // 兩邊版本不同時的說明；canReload 代表要重新整理的是這一邊。版本相同時回傳 null。
  function versionNotice(view) {
    const mismatch = view.versionMismatch;
    if (!mismatch) return null;
    if (mismatch.older === view.seat) return { canReload: true, text: t("duel.ver.mine") };
    if (mismatch.older === rivalOf(view.seat)) {
      return { canReload: false, text: t("duel.ver.rival", { name: playerName(view, mismatch.older) }) };
    }
    return { canReload: true, text: t("duel.err.version-mismatch") };
  }

  // RoomError 的 code 都有對應文字，其餘當作暫時不能用
  function errorKey(error) {
    // 裝置本身沒有網路時（例如離線開啟的 App），說清楚雙人遊戲需要連線
    if (error && error.code === "offline" && navigator.onLine === false) return "duel.err.no-network";
    const key = "duel.err." + (error && error.code);
    return QQ.i18n.strings.zh[key] ? key : "duel.err.unavailable";
  }

  let toastTimer = 0;
  function toast(text) {
    $("toast").textContent = text;
    $("toast").classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $("toast").classList.remove("show"), 3500);
  }

  // ---- 聲音 ----
  // 公布答案不是在玩家點按的當下發生，所以音效都交給 ui.js 用已解鎖的 Web Audio 播（iPhone 才不會擋）。
  QQ.ui.loadSounds();
  const play = QQ.ui.play;
  const tick = QQ.ui.tick;

  // ---- 對戰中螢幕不要變暗。不支援或被拒絕都不影響遊戲。----

  let wantAwake = false;
  let wakeLock = null;

  async function requestWakeLock() {
    if (!wantAwake || wakeLock || document.hidden || !navigator.wakeLock) return;
    try {
      const lock = await navigator.wakeLock.request("screen");
      if (!wantAwake || wakeLock) {
        lock.release().catch(() => {});
        return;
      }
      wakeLock = lock;
      lock.addEventListener("release", () => { if (wakeLock === lock) wakeLock = null; });
    } catch (error) {
      // 例如低電量模式
    }
  }
  document.addEventListener("visibilitychange", requestWakeLock); // 切到別的 App 時系統會自動解除

  function keepAwake(on) {
    wantAwake = on;
    if (on) {
      requestWakeLock();
    } else if (wakeLock) {
      wakeLock.release().catch(() => {});
      wakeLock = null;
    }
  }

  QQ.duelCommon = { $, rivalOf, playerName, versionNotice, errorKey, toast, play, tick, keepAwake };
})();
