/* 各頁共用：右上角語言鈕與靜音鈕、頁尾、圖示、音效。 */
(function (root) {
  "use strict";
  const QQ = (root.QQ = root.QQ || {});
  const { t } = QQ.i18n;

  const ICONS = {
    check: "M5 12.5l4.5 4.5L19 7.5",
    cross: "M6.5 6.5l11 11M17.5 6.5l-11 11",
    back: "M14.5 5.5L8 12l6.5 6.5",
    soundOn: "M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4.2 4.2 0 010 6M18 6.5a7.8 7.8 0 010 11",
    soundOff: "M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM16 9.5l5 5M21 9.5l-5 5",
    musicOn: "M9 17V5.5l10-2V15M9 17a2.5 2.5 0 1 1-5 0a2.5 2.5 0 1 1 5 0M19 15a2.5 2.5 0 1 1-5 0a2.5 2.5 0 1 1 5 0",
    musicOff: "M9 17V5.5l10-2V15M9 17a2.5 2.5 0 1 1-5 0a2.5 2.5 0 1 1 5 0M19 15a2.5 2.5 0 1 1-5 0a2.5 2.5 0 1 1 5 0M3.5 3.5l17 17"
  };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function icon(name) {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("class", "icon");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", ICONS[name]);
    svg.append(path);
    return svg;
  }

  /* 頁面底部的短暫提示，頁面要有 <p id="toast" class="toast" role="status"> */
  let toastTimer = 0;
  function toast(text, ms = 2500) {
    const node = document.getElementById("toast");
    node.textContent = text;
    node.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => node.classList.remove("show"), ms);
  }

  /* 聲音：音效與背景音樂共用一個 Web Audio。
     iPhone 同一時間只讓一個 <audio> 出聲，短音效若另開 <audio> 會把背景音樂停掉，
     所以音效一律先解碼，再用 Web Audio 播；讀不到檔（file://）或還沒解鎖時才退回 <audio>。
     手機瀏覽器要使用者點過畫面才肯出聲。觸控時「按下」不算點過，「放開」才算，所以各種點擊事件都試。 */
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  const useWebAudio = Boolean(AudioContextClass) && location.protocol !== "file:";
  let context = null;

  function audioContext() {
    if (!context && useWebAudio) {
      try {
        context = new AudioContextClass();
      } catch (e) {
        context = null;
      }
    }
    return context;
  }
  const running = () => Boolean(context) && context.state === "running";

  /* 音效：設定無法儲存時，靜音仍在目前頁面有效 */
  const SOUND_FILES = {
    correct: "correctsound.mp4",
    wrong: "wrongsound.mp4",
    card: "poka.mp3", // 使用救援卡
    win: "clapping_short.mp3", // 雙人勝利、個人破紀錄
    lose: "badend1.mp3" // 雙人落敗
  };
  // 音檔開頭的靜音（秒）。答錯音效前面空了約 0.5 秒、答對約 0.18 秒，
  // 不跳過的話答錯會明顯比答對晚響。換音檔時要重新量。
  const SOUND_START = { correct: 0.17, wrong: 0.49 };
  const buffers = {}; // 解碼好的音效
  const fallbacks = {}; // 退回用的 <audio>
  const soundListeners = [];
  let soundOn = QQ.store.getSettings().sound;
  let loading = false;

  // 先下載並解碼所有音效；還沒解鎖也能解碼
  function loadSounds() {
    if (loading || !audioContext()) return;
    loading = true;
    Object.entries(SOUND_FILES).forEach(([name, file]) => {
      fetch(file)
        .then((response) => response.arrayBuffer())
        .then((data) => new Promise((resolve, reject) => context.decodeAudioData(data, resolve, reject)))
        .then((buffer) => (buffers[name] = buffer))
        .catch(() => {}); // 解不了就用 <audio>
    });
  }

  // 用 Web Audio 播；不能播就回傳 null。回傳 { stop }
  function playBuffer(name, offset, onEnded) {
    if (!running() || !buffers[name] || document.hidden) return null;
    const source = context.createBufferSource();
    source.buffer = buffers[name];
    source.connect(context.destination);
    if (onEnded) source.onended = onEnded;
    source.start(0, offset);
    return {
      stop() {
        source.onended = null;
        try {
          source.stop();
        } catch (e) { /* 已經播完 */ }
      }
    };
  }

  function playFallback(name, offset, onEnded) {
    const audio = fallbacks[name] || (fallbacks[name] = new Audio(SOUND_FILES[name]));
    audio.onended = onEnded || null;
    audio.currentTime = offset;
    // 瀏覽器可能擋下播放；沒有聲音不影響遊戲。
    audio.play().catch(() => onEnded && onEnded());
    return {
      stop() {
        audio.onended = null;
        audio.pause();
      }
    };
  }

  function play(name) {
    if (!soundOn) return;
    duck();
    const offset = SOUND_START[name] || 0;
    playBuffer(name, offset) || playFallback(name, offset);
  }

  // 雙人倒數的滴答聲。只用 Web Audio，還沒解鎖就不響
  function tick() {
    if (!soundOn || !running() || document.hidden) return;
    const now = context.currentTime;
    const tone = context.createOscillator();
    const volume = context.createGain();
    tone.type = "triangle";
    tone.frequency.value = 1100;
    volume.gain.setValueAtTime(0.25, now);
    volume.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    tone.connect(volume).connect(context.destination);
    tone.start(now);
    tone.stop(now + 0.08);
  }

  // 回傳是否存進設定
  function setSound(on) {
    soundOn = on;
    const saved = QQ.store.saveSettings({ sound: on });
    if (!on) Object.values(fallbacks).forEach((audio) => audio.pause());
    if (!on) stopStinger();
    soundListeners.forEach((fn) => fn(on));
    return saved;
  }

  /* 背景音樂：兩首曲子依場景切換。
     lobby：首頁、排行榜、成績頁、設定頁、雙人遊戲的等待與結算畫面；game：作答中（個人遊戲、雙人對戰）。
     <html data-music="lobby|game"> 的頁面一進來就放那首；"scene"（雙人遊戲）由 setMusicScene 依畫面決定。
     換頁時記住每首播到哪裡，下一頁接著放。 */
  const TRACKS = {
    lobby: { file: "backgroundmusicmaster-quiz-master-382651.mp3", volume: 0.35 },
    game: { file: "vadim_makes_sound-quiz-thinking-timer-loop-551268.mp3", volume: 0.25 } // 作答要專心，小聲一點
  };
  const DUCK = 0.3; // 音效響時，音樂壓到原本的幾成
  const MUSIC_AT = "qq.musicAt."; // sessionStorage：換頁時每首的播放位置
  const musicMode = document.documentElement.dataset.music;
  const musicListeners = [];
  let musicOn = QQ.store.getSettings().music;
  let musicVolume = QQ.store.getSettings().musicVolume; // 設定頁的音量 0–100，50 是預設音量
  const level = (name) => Math.min(1, (TRACKS[name].volume * musicVolume) / 50);
  let scene = TRACKS[musicMode] ? musicMode : null; // 現在要放哪一首
  const players = {}; // 曲名 → { audio, gain }

  function player(name) {
    if (players[name]) return players[name];
    const audio = new Audio(TRACKS[name].file);
    audio.loop = true;
    try {
      const at = Number(sessionStorage.getItem(MUSIC_AT + name));
      if (at > 0) audio.currentTime = at;
    } catch (e) { /* 從頭放 */ }
    // iPhone 不能用 audio.volume 調音量，改接到 Web Audio 用增益調
    let gain = null;
    if (audioContext()) {
      try {
        gain = context.createGain();
        gain.gain.value = level(name);
        context.createMediaElementSource(audio).connect(gain).connect(context.destination);
      } catch (e) {
        gain = null;
      }
    }
    if (!gain) audio.volume = level(name);
    return (players[name] = { audio, gain });
  }

  function updateMusic() {
    const want = musicOn && !document.hidden && !stinger ? scene : null;
    Object.keys(players).forEach((name) => {
      if (name !== want) players[name].audio.pause();
    });
    if (!want) return;
    const { audio } = player(want);
    if (context && !running()) context.resume().catch(() => {});
    if (audio.paused) audio.play().catch(() => {}); // 被擋下就等下一次點擊
    checkBlocked();
  }

  /* 「點一下開始」：手機瀏覽器在使用者點畫面前不讓網頁出聲（iPhone 每換一頁都要重新點）。
     試著播放後仍然沒聲音，才蓋上這個畫面請使用者點一下；電腦能直接播時不會出現。 */
  let gate = null;
  let gateTimer = 0;
  let pendingStinger = null; // 被擋下、等點一下再補播的勝負音效

  function musicBlocked() {
    const want = musicOn && !document.hidden && !stinger ? scene : null;
    const current = want && players[want];
    return Boolean(current) && (current.audio.paused || (Boolean(current.gain) && !running()));
  }

  function checkBlocked() {
    clearTimeout(gateTimer);
    gateTimer = setTimeout(() => (musicBlocked() || pendingStinger ? showGate() : hideGate()), 600);
  }

  function showGate() {
    if (gate || document.hidden) return;
    gate = el("div", "audio-gate");
    gate.setAttribute("role", "dialog");
    gate.setAttribute("aria-modal", "true");
    gate.setAttribute("aria-labelledby", "audioGateTitle");
    const button = el("button", "btn btn-primary btn-large audio-gate-go");
    button.type = "button";
    button.id = "audioGateTitle";
    button.append(icon("musicOn"), label("audio.start"));
    const hint = label("audio.startHint");
    hint.className = "audio-gate-hint";
    gate.append(button, hint);
    // 點哪裡都算：document 上的 unlock 先在捕獲階段解鎖聲音，這裡再把畫面收掉
    gate.addEventListener("click", hideGate);
    gate.addEventListener("keydown", (event) => event.key === "Escape" && hideGate());
    document.body.append(gate);
    QQ.i18n.apply();
    button.focus({ preventScroll: true });
  }

  function hideGate() {
    clearTimeout(gateTimer);
    if (!gate) return;
    gate.remove();
    gate = null;
  }

  // 音效響的時候把音樂壓低，約一秒後再慢慢回來
  let duckTimer = 0;
  function duck() {
    const current = scene && players[scene];
    if (!current || current.audio.paused) return;
    const full = level(scene);
    const setLevel = (value, seconds) => {
      if (current.gain) {
        const now = context.currentTime;
        current.gain.gain.cancelScheduledValues(now);
        current.gain.gain.setValueAtTime(current.gain.gain.value, now);
        current.gain.gain.linearRampToValueAtTime(value, now + seconds);
      } else {
        current.audio.volume = value;
      }
    };
    setLevel(full * DUCK, 0.05);
    clearTimeout(duckTimer);
    duckTimer = setTimeout(() => setLevel(full, 0.6), 1100);
  }

  /* 勝負音效：十秒左右，播放時先停背景音樂，播完再接著放。算音效，跟著「音效」開關。 */
  let stinger = null; // 正在播的勝負音效：{ stop }

  function stopStinger() {
    pendingStinger = null;
    if (!stinger) return;
    stinger.stop();
    stinger = null;
    updateMusic();
  }

  function playStinger(name) {
    stopStinger();
    if (!soundOn || !SOUND_FILES[name]) return;
    let handle = null;
    const done = () => {
      if (!handle || stinger !== handle) return;
      stinger = null;
      updateMusic();
    };
    handle = playBuffer(name, 0, done);
    if (!handle && context && !running()) {
      // 還不能出聲（手機剛換頁）：等使用者點一下開始畫面再補播
      pendingStinger = name;
      updateMusic();
      checkBlocked();
      return;
    }
    handle = handle || playFallback(name, 0, done);
    stinger = handle;
    updateMusic();
  }

  // 回傳是否存進設定
  function setMusic(on) {
    musicOn = on;
    const saved = QQ.store.saveSettings({ music: on });
    updateMusic();
    musicListeners.forEach((fn) => fn(on));
    return saved;
  }

  // 調音量：拖動時即時生效。回傳是否存進設定
  function setMusicVolume(value) {
    const saved = QQ.store.saveSettings({ musicVolume: value });
    musicVolume = QQ.store.getSettings().musicVolume;
    clearTimeout(duckTimer);
    Object.entries(players).forEach(([name, { audio, gain }]) => {
      if (gain) {
        gain.gain.cancelScheduledValues(context.currentTime);
        gain.gain.setValueAtTime(level(name), context.currentTime);
      } else {
        audio.volume = level(name);
      }
    });
    return saved;
  }

  // name 是 "lobby"、"game"，或 null 表示不放
  function setMusicScene(name) {
    scene = TRACKS[name] ? name : null;
    updateMusic();
  }

  // 每次點擊都試著解鎖聲音；背景音樂沒在放、或 Web Audio 還沒被允許出聲時再叫它放
  function unlock() {
    if (context && !running()) context.resume().catch(() => {});
    loadSounds();
    if (pendingStinger) {
      // 在這次點擊裡用 <audio> 播：Web Audio 要等 resume 完成才會出聲
      const name = pendingStinger;
      pendingStinger = null;
      let handle = null;
      const done = () => {
        if (!handle || stinger !== handle) return;
        stinger = null;
        updateMusic();
      };
      handle = playFallback(name, 0, done);
      stinger = handle;
      updateMusic();
    }
    const stuck = musicOn && scene && (!players[scene] || players[scene].audio.paused || !running());
    if (stuck && !stinger) updateMusic();
  }
  for (const type of ["pointerdown", "pointerup", "touchend", "click", "keydown"]) {
    document.addEventListener(type, unlock, true);
  }
  document.addEventListener("visibilitychange", updateMusic);
  window.addEventListener("pagehide", () => {
    Object.keys(players).forEach((name) => {
      try { sessionStorage.setItem(MUSIC_AT + name, String(players[name].audio.currentTime)); } catch (e) { /* 下一頁從頭放 */ }
    });
  });

  /* 頁首與頁尾 */
  function buildTools() {
    const tools = el("div", "tools");

    const langButton = el("button", "tool tool-lang notranslate");
    langButton.type = "button";
    // 不讓瀏覽器翻譯：「中」會被翻成 Middle 之類，使用者就認不出這是語言鈕
    langButton.translate = false;
    langButton.dataset.i18nLabel = "top.lang";
    const zh = el("span", "", "中");
    const en = el("span", "", "EN");
    langButton.append(zh, el("i", "", "／"), en);
    langButton.addEventListener("click", () =>
      QQ.i18n.setLang(QQ.i18n.getLang() === "zh" ? "en" : "zh")
    );
    const showLang = () => {
      zh.classList.toggle("on", QQ.i18n.getLang() === "zh");
      en.classList.toggle("on", QQ.i18n.getLang() === "en");
    };
    QQ.i18n.onChange(showLang);
    showLang();

    const soundButton = el("button", "tool");
    soundButton.type = "button";
    soundButton.dataset.i18nLabel = "top.sound";
    const showSound = (on) => {
      soundButton.setAttribute("aria-pressed", String(on));
      soundButton.replaceChildren(icon(on ? "soundOn" : "soundOff"));
    };
    soundButton.addEventListener("click", () => setSound(!soundOn));
    soundListeners.push(showSound);
    showSound(soundOn);

    tools.append(langButton);
    if (musicMode) {
      const musicButton = el("button", "tool");
      musicButton.type = "button";
      musicButton.dataset.i18nLabel = "top.music";
      const showMusic = (on) => {
        musicButton.setAttribute("aria-pressed", String(on));
        musicButton.replaceChildren(icon(on ? "musicOn" : "musicOff"));
      };
      musicButton.addEventListener("click", () => setMusic(!musicOn));
      musicListeners.push(showMusic);
      showMusic(musicOn);
      tools.append(musicButton);
    }
    tools.append(soundButton);
    return tools;
  }

  function externalLink(text, href) {
    const link = el("a", "", text);
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    return link;
  }

  function label(key) {
    const span = el("span");
    span.dataset.i18n = key;
    return span;
  }

  document.querySelector(".top").append(buildTools());
  document.querySelectorAll("[data-icon]").forEach((node) => node.prepend(icon(node.dataset.icon)));
  document.querySelector(".foot").append(
    label("foot.source"),
    externalLink("Open Trivia Database", "https://opentdb.com/"),
    label("foot.licence"),
    externalLink("CC BY-SA 4.0", "https://creativecommons.org/licenses/by-sa/4.0/"),
    label("foot.adapted")
  );
  QQ.i18n.apply();
  watchTranslation();
  updateMusic();

  /* 瀏覽器翻譯：使用者開了翻譯（常常是自動的），卻不知道網站本身就有中英兩種語言。
     偵測到翻譯時，在頁面最上方用「使用者要的語言」提醒，並給一顆直接切換的按鈕。 */
  function watchTranslation() {
    const page = document.documentElement;
    const CLOSED = "qq.translateHintClosed"; // 關過就不再出現，只限這個分頁
    let banner = null;
    let timer = 0;

    const closed = () => {
      try { return sessionStorage.getItem(CLOSED) === "1"; } catch (e) { return false; }
    };

    function translated() {
      // Chrome／Google 翻譯在 <html> 加 translated-ltr，並把 lang 改成目標語言；
      // 其他瀏覽器至少會改 lang，或在文字外包 <font>（Google）、加 _msttexthash（Edge）。
      return page.classList.contains("translated-ltr") ||
        page.classList.contains("translated-rtl") ||
        page.lang.toLowerCase() !== QQ.i18n.htmlLang().toLowerCase() ||
        !!document.querySelector("body font, [_msttexthash]");
    }

    // 翻譯的目標語言是中文就建議中文，否則建議英文；跟目前語言相同就沒什麼好建議（例如繁轉簡）
    function suggestion() {
      let target = page.lang.toLowerCase();
      if (target === QQ.i18n.htmlLang().toLowerCase()) {
        // Google 翻譯會把 lang 改成目標語言，lang 跟網站一致就表示已經是使用者要的語言
        if (/\btranslated-(ltr|rtl)\b/.test(page.className)) return null;
        // 其他翻譯沒改 lang、看不出目標語言時，多半是翻成瀏覽器的介面語言
        target = String(navigator.language || "").toLowerCase();
      }
      const next = target.startsWith("zh") ? "zh" : "en";
      return next === QQ.i18n.getLang() ? null : next;
    }

    function hide() {
      if (banner) banner.remove();
      banner = null;
    }

    // 使用者已經處理過（切換或關閉），這個分頁就不再提醒
    function dismiss() {
      try { sessionStorage.setItem(CLOSED, "1"); } catch (e) { /* 存不進去就只關這次 */ }
      hide();
    }

    function show(next) {
      if (banner && banner.dataset.lang === next) return;
      hide();
      const text = QQ.i18n.strings[next];
      banner = el("div", "translate-hint notranslate");
      banner.translate = false;
      banner.lang = next === "zh" ? "zh-Hant-TW" : "en";
      banner.dataset.lang = next;
      banner.setAttribute("role", "status");
      const go = el("button", "btn btn-primary translate-go", text["tr.switch"]);
      go.type = "button";
      go.addEventListener("click", () => {
        QQ.i18n.setLang(next);
        dismiss();
      });
      const close = el("button", "tool translate-close");
      close.type = "button";
      close.setAttribute("aria-label", text["tr.close"]);
      close.append(icon("cross"));
      close.addEventListener("click", dismiss);
      banner.append(el("p", "", text["tr.body"]), go, close);
      document.body.prepend(banner);
    }

    function check() {
      timer = 0;
      if (closed()) return hide();
      const next = translated() ? suggestion() : null;
      if (next) show(next);
      else hide();
    }

    // 翻譯是在載入後才開始，所以持續觀察；用計時器合併，遊戲中頻繁更新也不會一直檢查
    const schedule = () => {
      if (!timer) timer = setTimeout(check, 400);
    };
    new MutationObserver((records) => {
      if (!records.every((r) => banner && banner.contains(r.target))) schedule();
    }).observe(page, { attributes: true, attributeFilter: ["class", "lang"], childList: true, subtree: true });
    QQ.i18n.onChange(schedule);
    schedule();
  }

  // 按上一頁從快取返回時重新載入，讓語言、音效與成績保持最新
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) location.reload();
  });

  QQ.ui = { el, icon, toast, loadSounds, play, tick, setSound, onSoundChange: (fn) => soundListeners.push(fn),
    setMusic, setMusicVolume, setMusicScene, playStinger, stopStinger, onMusicChange: (fn) => musicListeners.push(fn) };
})(window);
