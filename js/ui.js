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

  /* 聲音：交給 js/audio.js 的引擎。網站在外框（index.html）裡時用外框的引擎，換頁時音樂不中斷，
     手機也只要整個網站被點過一次就能一直出聲。設定無法儲存時，開關仍在目前頁面有效。 */
  function findEngine() {
    try {
      if (window.parent !== window && window.parent.QQShell && window.parent.QQAudio) return window.parent.QQAudio;
    } catch (e) { /* 外框不同來源（例如 file://）就用自己的 */ }
    return window.QQAudio;
  }
  const engine = findEngine();
  const initial = QQ.store.getSettings();
  engine.configure(initial);
  const musicMode = document.documentElement.dataset.music; // "lobby"、"game"，或 "scene"（由頁面決定）
  const soundListeners = [];
  const musicListeners = [];
  let soundOn = initial.sound;
  let musicOn = initial.music;

  // 回傳是否存進設定
  function setSound(on) {
    soundOn = on;
    const saved = QQ.store.saveSettings({ sound: on });
    engine.setSound(on);
    soundListeners.forEach((fn) => fn(on));
    return saved;
  }

  // 回傳是否存進設定
  function setMusic(on) {
    musicOn = on;
    const saved = QQ.store.saveSettings({ music: on });
    engine.setMusic(on);
    musicListeners.forEach((fn) => fn(on));
    return saved;
  }

  // 調音量：拖動時即時生效。回傳是否存進設定
  function setMusicVolume(value) {
    const saved = QQ.store.saveSettings({ musicVolume: value });
    engine.setMusicVolume(QQ.store.getSettings().musicVolume);
    return saved;
  }

  // 手機要點過畫面才能出聲：觸控時「按下」不算點過、「放開」才算，所以各種點擊事件都試。
  // 必須在點擊事件裡同步呼叫，瀏覽器才認得是使用者點的。
  for (const type of ["pointerdown", "pointerup", "touchend", "click", "keydown"]) {
    document.addEventListener(type, () => engine.unlock(), true);
  }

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
  const copyright = el("p", "foot-copy");
  copyright.dataset.i18n = "foot.copyright";
  document.querySelector(".foot").append(copyright);
  QQ.i18n.apply();
  watchTranslation();
  // 在外框裡時，讓外框的分頁標題、語言跟著這一頁
  const syncShell = () => {
    try {
      if (window.parent !== window && window.parent.QQShell) window.parent.QQShell.sync();
    } catch (e) { /* 外框不同來源就算了 */ }
  };
  QQ.i18n.onChange(syncShell);
  engine.loadSounds();
  if (musicMode !== "scene") engine.setMusicScene(musicMode || null);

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

  QQ.ui = {
    el, icon, toast, setSound, setMusic, setMusicVolume,
    loadSounds: () => engine.loadSounds(),
    play: (name) => engine.play(name),
    tick: () => engine.tick(),
    setMusicScene: (name) => engine.setMusicScene(name),
    playStinger: (name) => engine.playStinger(name),
    stopStinger: () => engine.stopStinger(),
    onSoundChange: (fn) => soundListeners.push(fn),
    onMusicChange: (fn) => musicListeners.push(fn)
  };
})(window);
