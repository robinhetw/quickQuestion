/* 設定：每次修改立即儲存。 */
(function () {
  "use strict";
  const QQ = window.QQ;
  const { t } = QQ.i18n;
  const $ = (id) => document.getElementById(id);
  const settings = QQ.store.getSettings();

  function report(saved) {
    if (saved) QQ.ui.toast(t("set.saved"), 1600);
    else QQ.ui.toast(t("set.saveFailed"), 5000);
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
  ["cards", "autoNext", "reactions"].forEach((key) => {
    const input = $(key);
    input.checked = settings[key];
    input.addEventListener("change", () => {
      const saved = QQ.store.saveSettings({ [key]: input.checked });
      input.checked = QQ.store.getSettings()[key];
      report(saved);
    });
  });
  const sound = $("sound");
  sound.checked = settings.sound;
  sound.addEventListener("change", () => {
    report(QQ.ui.setSound(sound.checked));
  });
  QQ.ui.onSoundChange((on) => (sound.checked = on));
  const music = $("music");
  music.checked = settings.music;
  music.addEventListener("change", () => {
    report(QQ.ui.setMusic(music.checked));
  });
  QQ.ui.onMusicChange((on) => (music.checked = on));

  /* 音樂音量：拖動時即時調整，放開時才顯示「已儲存」 */
  const volume = $("musicVolume");
  const showVolume = () => ($("musicVolumeValue").textContent = volume.value + "%");
  volume.value = settings.musicVolume;
  showVolume();
  volume.addEventListener("input", () => {
    QQ.ui.setMusicVolume(Number(volume.value));
    showVolume();
  });
  volume.addEventListener("change", () => report(QQ.ui.setMusicVolume(Number(volume.value))));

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
