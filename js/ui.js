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
    soundOff: "M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM16 9.5l5 5M21 9.5l-5 5"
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

  /* 音效：設定無法儲存時，靜音仍在目前頁面有效 */
  const sounds = {};
  const soundListeners = [];
  let soundOn = QQ.store.getSettings().sound;

  // 音檔開頭的靜音（秒）。答錯音效前面空了約 0.5 秒、答對約 0.18 秒，
  // 不跳過的話答錯會明顯比答對晚響。換音檔時要重新量。
  const SOUND_START = { correct: 0.17, wrong: 0.49 };

  function loadSounds() {
    sounds.correct = new Audio("correctsound.mp4");
    sounds.wrong = new Audio("wrongsound.mp4");
    Object.values(sounds).forEach((audio) => (audio.preload = "auto"));
  }

  function play(name) {
    if (!soundOn) return;
    const audio = sounds[name];
    audio.currentTime = SOUND_START[name] || 0;
    // 瀏覽器可能擋下播放；沒有聲音不影響遊戲。
    audio.play().catch(() => {});
  }

  // 回傳是否存進設定
  function setSound(on) {
    soundOn = on;
    const saved = QQ.store.saveSettings({ sound: on });
    if (!on) Object.values(sounds).forEach((audio) => audio.pause());
    soundListeners.forEach((fn) => fn(on));
    return saved;
  }

  /* 頁首與頁尾 */
  function buildTools() {
    const tools = el("div", "tools");

    const langButton = el("button", "tool tool-lang");
    langButton.type = "button";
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

    tools.append(langButton, soundButton);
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

  // 按上一頁從快取返回時重新載入，讓語言、音效與成績保持最新
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) location.reload();
  });

  QQ.ui = { el, icon, toast, loadSounds, play, setSound, soundStart: SOUND_START, onSoundChange: (fn) => soundListeners.push(fn) };
})(window);
