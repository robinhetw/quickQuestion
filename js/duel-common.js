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
  // 公布答案不是在玩家點按的當下發生，手機瀏覽器會擋下 <audio>；
  // Web Audio 只要點過一次畫面就能一直播。讀不到音檔（例如 file://）時退回 <audio>。

  let soundOn = QQ.store.getSettings().sound;
  QQ.ui.onSoundChange((on) => (soundOn = on));
  QQ.ui.loadSounds();

  let audio = null;
  const buffers = {};

  async function loadBuffer(name, file) {
    const response = await fetch(file);
    buffers[name] = await audio.decodeAudioData(await response.arrayBuffer());
  }

  function unlockAudio() {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    if (!audio) {
      audio = new AudioContext();
      if (location.protocol !== "file:") {
        loadBuffer("correct", "correctsound.mp4").catch(() => {});
        loadBuffer("wrong", "wrongsound.mp4").catch(() => {});
        loadBuffer("card", "poka.mp3").catch(() => {});
        Object.entries(QQ.ui.stingers).forEach(([name, file]) => loadBuffer(name, file).catch(() => {}));
      }
    }
    if (audio.state !== "running") audio.resume().catch(() => {});
  }
  for (const type of ["click", "keydown"]) document.addEventListener(type, unlockAudio, true);

  const canPlay = () => soundOn && !document.hidden && audio && audio.state === "running";

  function play(name) {
    if (!canPlay() || !buffers[name]) {
      QQ.ui.play(name);
      return;
    }
    QQ.ui.duckMusic();
    const source = audio.createBufferSource();
    source.buffer = buffers[name];
    source.connect(audio.destination);
    source.start(0, QQ.ui.soundStart[name] || 0); // 跳過音檔開頭的靜音
  }

  // 勝負音效：結算畫面不是點擊當下出現的，用已解鎖的 Web Audio 播才不會被 iPhone 擋下。
  // 回傳 { stop }；還沒載好或不能播就回傳 null，交給 ui.js 改用 <audio>。
  QQ.ui.setStingerPlayer((name, onDone) => {
    if (!canPlay() || !buffers[name]) return null;
    const source = audio.createBufferSource();
    source.buffer = buffers[name];
    source.connect(audio.destination);
    source.onended = onDone;
    source.start();
    return {
      stop() {
        source.onended = null;
        source.stop();
      }
    };
  });

  // 倒數的滴答聲
  function tick() {
    if (!canPlay()) return;
    const now = audio.currentTime;
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.type = "triangle";
    tone.frequency.value = 1100;
    volume.gain.setValueAtTime(0.25, now);
    volume.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    tone.connect(volume).connect(audio.destination);
    tone.start(now);
    tone.stop(now + 0.08);
  }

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
