/* 聲音引擎：音效與背景音樂。
   網站放在外框（index.html）裡時，引擎在外框執行，頁面在外框裡的 iframe 換來換去，聲音不會跟著中斷；
   手機只要整個網站被點過一次就能一直出聲，換頁不用再點。單獨開啟某一頁（例如本機測試）時，頁面自己建一個。

   - 音效一律解碼後用 Web Audio 播：iPhone 同時只讓一個 <audio> 出聲，另開 <audio> 會把背景音樂停掉。
     讀不到檔（file://）時才退回 <audio>。
   - 背景音樂只用一個 <audio>，換曲時換檔案：iPhone 上被點擊啟動過的 <audio> 之後才能隨時播放。 */
(function () {
  "use strict";

  function createAudioEngine(win) {
    const doc = win.document;
    const AudioContextClass = win.AudioContext || win.webkitAudioContext;
    const useWebAudio = Boolean(AudioContextClass) && win.location.protocol !== "file:";
    let context = null;
    let unlockedAt = -Infinity; // 最近一次點擊解鎖的時間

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
    // 剛點擊、resume 還在進行時排進去的聲音，resume 完成就會響
    const canSchedule = () => Boolean(context) && (running() || Date.now() - unlockedAt < 1500);

    let soundOn = true;
    let musicOn = true;
    let musicVolume = 50; // 0–100，50 是預設音量

    /* ---- 音效 ---- */
    const SOUND_FILES = {
      correct: "correctsound.mp4",
      wrong: "wrongsound.mp4",
      card: "poka.mp3", // 使用救援卡
      win: "clapping_short.mp3", // 雙人勝利、個人破紀錄
      lose: "badend1.mp3" // 雙人落敗
    };
    // 音檔開頭的靜音（秒）。答錯音效前面空了約 0.5 秒、答對約 0.18 秒，換音檔時要重新量。
    const SOUND_START = { correct: 0.17, wrong: 0.49 };
    const buffers = {};
    const fallbacks = {};
    let loading = false;

    // 先下載並解碼所有音效；還沒解鎖也能解碼
    function loadSounds() {
      if (loading || !audioContext()) return;
      loading = true;
      Object.entries(SOUND_FILES).forEach(([name, file]) => {
        win.fetch(file)
          .then((response) => response.arrayBuffer())
          .then((data) => new Promise((resolve, reject) => context.decodeAudioData(data, resolve, reject)))
          .then((buffer) => (buffers[name] = buffer))
          .catch(() => {}); // 解不了就用 <audio>
      });
    }

    // 用 Web Audio 播；不能播就回傳 null。回傳 { stop }
    function playBuffer(name, offset, onEnded) {
      if (!buffers[name] || !canSchedule() || doc.hidden) return null;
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
      const audio = fallbacks[name] || (fallbacks[name] = new win.Audio(SOUND_FILES[name]));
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
      if (!soundOn || !SOUND_FILES[name]) return;
      duck();
      const offset = SOUND_START[name] || 0;
      // 有 Web Audio 卻還沒解鎖時寧可不響，也不要用 <audio> 把背景音樂打斷
      if (!playBuffer(name, offset) && !(context && buffers[name])) playFallback(name, offset);
    }

    // 雙人倒數的滴答聲。只用 Web Audio，還沒解鎖就不響
    function tick() {
      if (!soundOn || !running() || doc.hidden) return;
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

    function setSound(on) {
      soundOn = on;
      if (!on) {
        Object.values(fallbacks).forEach((audio) => audio.pause());
        stopStinger();
      }
    }

    /* ---- 背景音樂 ---- */
    const TRACKS = {
      lobby: { file: "backgroundmusicmaster-quiz-master-382651.mp3", volume: 0.35 },
      game: { file: "vadim_makes_sound-quiz-thinking-timer-loop-551268.mp3", volume: 0.25 } // 作答要專心，小聲一點
    };
    const DUCK = 0.3; // 音效響時，音樂壓到原本的幾成
    const MUSIC_AT = "qq.musicAt."; // sessionStorage：整頁重新載入時每首的播放位置
    const level = (track) => Math.min(1, (TRACKS[track].volume * musicVolume) / 50);
    let scene = null; // 想放哪一首
    let music = null; // 唯一的 <audio>
    let gain = null;
    let track = null; // music 目前載入的曲子
    const positions = {}; // 換曲時記住每首播到哪裡

    function readPosition(name) {
      if (positions[name] !== undefined) return positions[name];
      try {
        return Number(win.sessionStorage.getItem(MUSIC_AT + name)) || 0;
      } catch (e) {
        return 0;
      }
    }

    function setLevel(value, seconds) {
      if (gain) {
        const now = context.currentTime;
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(gain.gain.value, now);
        gain.gain.linearRampToValueAtTime(value, now + seconds);
      } else if (music) {
        music.volume = value;
      }
    }

    function ensureMusic() {
      if (music) return;
      music = new win.Audio();
      music.loop = true;
      music.preload = "auto";
      // iPhone 不能用 audio.volume 調音量，改接到 Web Audio 用增益調
      if (audioContext()) {
        try {
          gain = context.createGain();
          context.createMediaElementSource(music).connect(gain).connect(context.destination);
        } catch (e) {
          gain = null;
        }
      }
    }

    function load(name) {
      if (track === name) return;
      if (track) positions[track] = music.currentTime;
      track = name;
      music.src = TRACKS[name].file;
      const at = readPosition(name);
      if (at > 0) {
        music.addEventListener("loadedmetadata", () => {
          if (track === name) music.currentTime = at % (music.duration || Infinity);
        }, { once: true });
      }
      clearTimeout(duckTimer);
      if (gain) gain.gain.value = level(name);
      else music.volume = level(name);
    }

    function updateMusic() {
      const want = musicOn && !doc.hidden && !stinger ? scene : null;
      if (!want) {
        if (music) music.pause();
        return;
      }
      ensureMusic();
      load(want);
      if (context && !running()) context.resume().catch(() => {});
      if (music.paused) music.play().catch(() => {}); // 被擋下就等下一次點擊
    }

    // 音效響的時候把音樂壓低，約一秒後再慢慢回來
    let duckTimer = 0;
    function duck() {
      if (!music || music.paused || !track) return;
      const full = level(track);
      setLevel(full * DUCK, 0.05);
      clearTimeout(duckTimer);
      duckTimer = setTimeout(() => setLevel(full, 0.6), 1100);
    }

    function setMusic(on) {
      musicOn = on;
      updateMusic();
    }

    function setMusicVolume(value) {
      musicVolume = value;
      clearTimeout(duckTimer);
      if (!track) return;
      if (gain) {
        gain.gain.cancelScheduledValues(context.currentTime);
        gain.gain.setValueAtTime(level(track), context.currentTime);
      } else {
        music.volume = level(track);
      }
    }

    // name 是 "lobby"、"game"，或 null 表示不放
    function setMusicScene(name) {
      scene = TRACKS[name] ? name : null;
      updateMusic();
    }

    /* ---- 勝負音效：十秒左右，播放時先停背景音樂，播完再接著放 ---- */
    let stinger = null;

    function stopStinger() {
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
      // 還不能出聲又有 Web Audio 時就不播，避免 <audio> 打斷背景音樂
      if (!handle && context && buffers[name]) return;
      handle = handle || playFallback(name, 0, done);
      stinger = handle;
      updateMusic();
    }

    /* ---- 解鎖：每次點擊都呼叫，必須在點擊事件裡同步執行 ---- */
    function unlock() {
      loadSounds();
      if (context && !running()) {
        unlockedAt = Date.now();
        context.resume().catch(() => {});
      }
      const stuck = musicOn && scene && !stinger && (!music || music.paused || !running());
      if (stuck) updateMusic();
    }

    function configure(settings) {
      soundOn = settings.sound;
      musicOn = settings.music;
      musicVolume = settings.musicVolume;
      if (track) setMusicVolume(musicVolume);
    }

    doc.addEventListener("visibilitychange", updateMusic);
    win.addEventListener("pagehide", () => {
      if (!music || !track) return;
      positions[track] = music.currentTime;
      Object.entries(positions).forEach(([name, at]) => {
        try { win.sessionStorage.setItem(MUSIC_AT + name, String(at)); } catch (e) { /* 下次從頭放 */ }
      });
    });

    return {
      configure, loadSounds, play, tick, setSound, setMusic, setMusicVolume, setMusicScene,
      playStinger, stopStinger, unlock
    };
  }

  window.QQAudio = window.QQAudio || createAudioEngine(window);
})();
