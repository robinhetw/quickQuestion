/* Service worker：讓個人遊戲、設定、紀錄在第一次連線開啟後可以離線玩。
   版本號只有一個來源：js/version.js。發布時照原本的規則把 version.js 和所有頁面的 ?v= 加一，
   瀏覽器會發現 version.js 變了而安裝新的 service worker，快取名稱（qq-v版本）與預先快取的網址跟著換，
   舊快取在啟用時刪掉。新增或刪除頁面、js、css、圖片、音效時，要同步修改下面的清單。

   - 頁面（HTML）：先上網拿最新版，離線時才用快取；網址的 ?room= 之類參數不影響找快取。
   - 其他同網站的檔案：先找快取（網址含 ?v=，換版本就是新網址），沒有再上網並存起來。
   - 背景音樂由 <audio> 分段（Range）下載：有快取就從快取切出那一段，沒有就照常上網，
     同時在背景下載整個檔案存起來；206 分段回應一律不存。
   - 其他網站（Firebase SDK、資料庫、登入）完全不經過這裡。 */
"use strict";

importScripts("js/version.js");

const VERSION = self.QQ.version;
const CACHE = "qq-v" + VERSION;

const PAGES = ["./", "index.html", "home.html", "game.html", "end.html", "highscores.html", "settings.html", "duel.html", "party.html"];
// 頁面用 ?v= 載入的檔案
const VERSIONED = [
  "css/app.css",
  "css/duel.css",
  "css/party.css",
  "js/audio.js",
  "js/duel-common.js",
  "js/duel-end.js",
  "js/duel-game.js",
  "js/duel-page.js",
  "js/duel-reactions.js",
  "js/duel.js",
  "js/end.js",
  "js/engine.js",
  "js/firebase-config.js",
  "js/frame.js",
  "js/fx.js",
  "js/game.js",
  "js/highscores.js",
  "js/home.js",
  "js/i18n.js",
  "js/party-reactions.js",
  "js/party-page.js",
  "js/party-room.js",
  "js/party.js",
  "js/qr.js",
  "js/questions.js",
  "js/room.js",
  "js/settings.js",
  "js/shell.js",
  "js/store.js",
  "js/ui.js",
  "js/version.js",
].map((file) => file + "?v=" + VERSION);
// 不帶 ?v= 的檔案。大廳背景音樂（2.4 MB）不預先下載，第一次播放時才存。
const PLAIN = [
  "manifest.webmanifest",
  "images/apple-touch-icon.png",
  "images/favicon.png",
  "images/icon-192.png",
  "images/icon-512.png",
  "images/icon-maskable-512.png",
  "images/og.png",
  "correctsound.mp4",
  "wrongsound.mp4",
  "poka.mp3",
  "clapping_short.mp3",
  "badend1.mp3",
  "vadim_makes_sound-quiz-thinking-timer-loop-551268.mp3",
];
const PRECACHE = [...PAGES, ...VERSIONED, ...PLAIN].map((path) => new URL(path, self.location).href);
const MEDIA = /\.(mp3|mp4)$/i;

// 轉址過的回應不能拿來回應頁面請求，複製一份乾淨的
async function clean(response) {
  if (!response.redirected) return response;
  return new Response(await response.blob(), { status: response.status, statusText: response.statusText, headers: response.headers });
}

const storable = (response) => response && response.status === 200 && response.type === "basic";

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all(PRECACHE.map(async (url) => {
      const response = await fetch(new Request(url, { cache: "reload" })); // 跳過瀏覽器的 HTTP 快取
      if (!storable(response)) throw new Error("precache failed: " + url);
      await cache.put(url, await clean(response));
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith("qq-") && key !== CACHE).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === "navigate" || /(\.html|\/)$/.test(url.pathname)) {
    event.respondWith(page(request, url));
  } else if (request.headers.has("range")) {
    event.respondWith(range(event, request, url));
  } else {
    event.respondWith(asset(request));
  }
});

// 頁面：網路優先，存成不含參數的網址；離線時忽略參數找快取
async function page(request, url) {
  const key = url.origin + url.pathname;
  try {
    const response = await fetch(request);
    if (storable(response) && !response.redirected) {
      const copy = response.clone();
      caches.open(CACHE).then((cache) => cache.put(key, copy)).catch(() => {});
    }
    return response;
  } catch (error) {
    const cached = await caches.match(key, { ignoreVary: true }) ||
      await caches.match(request, { ignoreSearch: true, ignoreVary: true });
    if (cached) return cached;
    throw error;
  }
}

// 靜態檔：快取優先，網址含 ?v=，不同版本不會拿錯
async function asset(request) {
  const cached = await caches.match(request, { ignoreVary: true });
  if (cached) return cached;
  const response = await fetch(request);
  if (storable(response)) {
    const copy = response.clone();
    caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
  }
  return response;
}

// <audio> 的分段請求
const filling = new Set();

async function range(event, request, url) {
  const cached = await caches.match(url.href, { ignoreVary: true });
  if (cached) return slice(cached, request.headers.get("range"));
  if (MEDIA.test(url.pathname) && !filling.has(url.href)) {
    // 照常播放，同時在背景把整個檔案（200）存起來，下次與離線時用
    filling.add(url.href);
    event.waitUntil(fetch(url.href)
      .then((response) => (storable(response) ? caches.open(CACHE).then((cache) => cache.put(url.href, response)) : null))
      .catch(() => {})
      .finally(() => filling.delete(url.href)));
  }
  return fetch(request);
}

async function slice(response, header) {
  const data = await response.arrayBuffer();
  const size = data.byteLength;
  const match = /^bytes=(\d*)-(\d*)$/.exec((header || "").trim());
  let start = NaN;
  let end = NaN;
  if (match && match[1] !== "") {
    start = Number(match[1]);
    end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
  } else if (match && match[2] !== "") {
    start = Math.max(0, size - Number(match[2])); // bytes=-500：最後 500 bytes
    end = size - 1;
  }
  if (!(start <= end && start < size)) {
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  }
  return new Response(data.slice(start, end + 1), {
    status: 206,
    statusText: "Partial Content",
    headers: {
      "Content-Type": response.headers.get("Content-Type") || "audio/mpeg",
      "Content-Range": `bytes ${start}-${end}/${size}`,
      "Content-Length": String(end - start + 1),
      "Accept-Ranges": "bytes",
    },
  });
}
