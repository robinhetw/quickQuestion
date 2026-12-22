/* 設定：每次修改立即儲存。 */
(function () {
  "use strict";
  const QQ = window.QQ;
  const { t } = QQ.i18n;
  const $ = (id) => document.getElementById(id);
  const settings = QQ.store.getSettings();
  let toastTimer = 0;

  function report(saved) {
    const toast = $("toast");
    toast.textContent = t(saved ? "set.saved" : "set.saveFailed");
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), saved ? 1600 : 5000);
  }

  /* 名字：邊打邊存，離開欄位時顯示整理後的結果 */
  const name = $("name");
  name.value = settings.name;
  name.addEventListener("input", () => QQ.store.saveSettings({ name: name.value }));
  name.addEventListener("change", () => {
    const saved = QQ.store.saveSettings({ name: name.value });
    name.value = QQ.store.getSettings().name;
    report(saved);
  });

  /* 秒數 */
  document.querySelectorAll(".stepper").forEach((stepper) => {
    const key = stepper.dataset.key;
    const input = stepper.querySelector("input");
    const [less, more] = stepper.querySelectorAll("button");
    const min = Number(input.min);
    const max = Number(input.max);

    function show() {
      const value = QQ.store.getSettings()[key];
      input.value = value;
      less.disabled = value <= min;
      more.disabled = value >= max;
    }
    function set(value) {
      const saved = QQ.store.saveSettings({ [key]: value }); // store 會取整並限制範圍
      show();
      report(saved);
    }
    less.addEventListener("click", () => set(QQ.store.getSettings()[key] - 1));
    more.addEventListener("click", () => set(QQ.store.getSettings()[key] + 1));
    input.addEventListener("change", () => (input.value === "" ? show() : set(input.value)));
    show();
  });

  /* 開關 */
  const cards = $("cards");
  cards.checked = settings.cards;
  cards.addEventListener("change", () => {
    const saved = QQ.store.saveSettings({ cards: cards.checked });
    cards.checked = QQ.store.getSettings().cards;
    report(saved);
  });
  const sound = $("sound");
  sound.checked = settings.sound;
  sound.addEventListener("change", () => {
    report(QQ.ui.setSound(sound.checked));
  });
  QQ.ui.onSoundChange((on) => (sound.checked = on));

  /* 語言 */
  const languages = document.querySelectorAll('input[name="lang"]');
  const showLang = () => languages.forEach((radio) => (radio.checked = radio.value === QQ.i18n.getLang()));
  languages.forEach((radio) =>
    radio.addEventListener("change", () => {
      report(QQ.i18n.setLang(radio.value));
    })
  );
  QQ.i18n.onChange(showLang);
  showLang();
})();
