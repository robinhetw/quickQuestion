# 快問快答 Quick Quiz

[English](#english)

一款手機優先的常識問答網頁遊戲，中英文介面，可安裝到主畫面（PWA）。

- 線上試玩：<https://robinhetw.github.io/quickQuestion/>
- 純 HTML／CSS／JavaScript，不需要建置工具；連線對戰使用 Firebase。

## 遊戲內容

- **計時挑戰**（個人）：一局 10 題、每題 15 秒，答得越快分數越高（滿分 1000），成績進排行榜。
- **練習**（個人）：一局 10 題、不限時間，答對一題 10 分，不列入排行榜。
- **題目分類**：綜合、台灣、一般常識、科學、地理、歷史、動物；首頁選一次，計時挑戰、練習和連線對戰共用。
- **連線對戰**（首頁「連線對戰」→ `party.html` 選擇畫面）：
  - **雙人對決**：兩支手機用 6 位數房號（或 QR code、邀請連結 `duel.html?room=`）連線對戰，有「同時作答」與「搶答」兩種模式。
  - **多人（2–8 人）**：生存淘汰戰、計分混戰、團隊對抗，房號、QR code 或邀請連結 `party.html?room=` 加入。
  - 選擇畫面的「輸入房號加入」雙人與多人房號都能用，會自動帶到對的頁面。
- **紀錄**：計時挑戰排行榜（前 10 名；以前不限時版本的舊排行榜收在下方「練習模式舊紀錄」，只讀）、個人統計（兩種個人模式合計的答對率、各分類表現、最長連對，以及計時挑戰最高分）、雙人戰績（勝／敗／和，含「棄權」標記）、多人戰績（「多人」分頁：場數、勝場、各玩法場數、生存戰最多撐過幾題、最近 10 場）、每日連續遊玩天數（多人場次也算）。完成第一局後，首頁會顯示紀錄摘要。
- **自動下一題**：計時挑戰與練習公布答案 3 秒後自動繼續。滑鼠停在結果列、用鍵盤把焦點移進結果列、或切換分頁時會暫停；可在「設定」關閉。
- **離線遊玩**：第一次連線開啟後，個人遊戲、設定與紀錄都能離線使用（service worker）。連線對戰需要網路，離線時會顯示提示。
- **設定**：名字、救援卡開關、音效、背景音樂與音量、自動下一題、語言、雙人遊戲的作答／公布秒數、對戰表情。

## 玩法

### 個人遊戲

每題 4 個選項，答錯不扣分。首頁的「計時挑戰」開 `game.html?mode=timed`，「練習」開 `game.html?mode=practice`（沒有 `mode` 的舊連結也是練習）。

#### 計時挑戰

- 每題 15 秒，畫面上方有倒數條與秒數；剩 5 秒時變紅並滴答（減少動態時只顯示秒數）。
- 答對得 **50 + round(50 × 剩餘秒數 ÷ 15)** 分，也就是 50–100 分。每一題只看答得多快，第幾題、連對幾題、有沒有用救援卡都不影響分數（v10 起取消連對加成）。
- 答錯或時間到：0 分、連對歸零，並公布正解（時間到顯示「時間到！」）。連對數只用來顯示與統計最長連對。
- 滿分 10 × 100 = 1000 分。
- v10 更新時會清空一次舊規則（有連對加成、滿分 1500）的計時挑戰排行榜與「計時挑戰最高分」，之後的成績不會再被清；其他統計與戰績不受影響。
- 計時用牆上時鐘：切到別的 App 或分頁時照樣倒數，重新整理後接著同一個截止時間；回來時已經過了就算時間到。
- 換題卡換來的題目重新計時 15 秒；刪去卡不影響時間。
- 結算顯示總分、答對題數、最長連對、答對題目的平均用時，可輸入名字存進排行榜。

#### 練習

- 不限時間，答對得 10 分，滿分 100 分，不列入排行榜（統計照樣累積）。

#### 兩種模式共通

- 救援卡（可在設定關閉），每局各能用一次：
  - **刪去卡**：刪掉兩個錯誤選項。
  - **換題卡**：把這一題換成另一題。
- 救援卡要按兩下才會使用（第一下選取，再按一次確認），避免誤觸。
- 鍵盤：數字鍵 1–4 作答，Enter 前往下一題，Esc 取消已選取的救援卡。

### 雙人遊戲

一局 10 題，題目分類由房主決定（預設帶入首頁選的分類）。

- **同時作答**：兩人各答一次，答對得 10 分。兩人都答對時，答得較快的人再加 5 分；這一題用了刪去卡的人沒有較快加分。
- **搶答**：題目出現後倒數 3、2、1 才開放搶答，先搶到的人有 5 秒作答，答對得 10 分；答錯就換對手補答（同樣 5 秒、10 分，不能選已被選過的錯誤選項）。搶答模式每題最多一人答對，沒有較快加分。
- **第 10 題分數加倍**（包含較快加分）。
- **加賽**：10 題結束時同分就加賽，最多 3 題，先拉開分數的人獲勝；3 題後仍同分算和局。
- **救援卡**（房主可關閉），每人每局每種各一次：
  - 同時作答：刪去卡（刪掉兩個錯誤選項）、加時卡（多 10 秒）、雙倍卡（答對得 20 分）。
  - 搶答：刪去卡、雙倍卡，搶到題目後才能用。
  - 雙倍卡不能用在第 10 題（已經加倍）。
- 作答秒數 5–60 秒（預設 15）、公布答案 3–30 秒（預設 10），在建立房間時設定。
- 斷線可在 30 秒內回到房間；房主斷線超過 30 秒，房客可以宣告獲勝。對手中途離開或斷線判輸的局，戰績會加上「棄權」標記。

### 多人連線對戰（2–8 人）

房主建立房間時選玩法，進房後還可以改玩法、分類、公布答案秒數（3–30 秒）與分隊。至少 2 人、所有人在線才能開始。多人玩法**沒有救援卡**。

- **生存淘汰戰**：題目出到分出勝負為止。答錯或時間到就淘汰，最後留下的人獲勝。每題 15 秒，第 11 題起每題少 1 秒，最少 5 秒。還活著的人在同一題全部答錯（或時間到）就是「全軍覆沒」，沒有人獲勝。被淘汰的人變成幽靈，可以繼續作答（只記答對數），不影響勝負。
- **計分混戰**：一局 10 題、每題 15 秒，計分和個人計時挑戰相同（50–100 分，越快越高，沒有連對加成，滿分 1000），總分最高的人獲勝；同分第一算平手（並列第一的人看到「平手」，其他人看到自己的名次和誰並列第一）。
- **作答人數**：作答時畫面下方的「N/M 已作答」每支手機直接看房間裡的作答紀錄，有人一按就更新，不必等房主轉達；只顯示人數，公布答案前看不到別人選了什麼。
- **團隊對抗**：分成 A、B 兩隊，計分同計分混戰，比兩隊隊員分數的**平均**，人數不同也公平。
- **觀戰**：比賽中才進來的人先觀戰，下一局開始前自動入座（有空位時）。
- **表情**：大廳、公布答案和結算時可以傳表情（👍😂😱😭🔥👏，和雙人對決相同），題目作答中（包括 3、2、1 倒數）不能傳。玩家（包括被淘汰的幽靈）和觀戰者都能傳，每人約 1 秒一個。表情會跳在畫面上那份名單（大廳座位、公布答案的排行、結算成績）裡傳送者名字旁邊約 2 秒；觀戰者或名字不在畫面上的人（例如生存戰公布答案時、計分排行前 3 名以外），改在畫面下方顯示「名字 表情」，最多同時 3 個。設定裡關掉「對戰表情」時不顯示按鈕，也看不到別人的表情。
- **斷線**：玩家斷線 15 秒就離開這一局（生存戰算淘汰）。房主（第一位玩家）當裁判，房主離開或斷線超過 10 秒時比賽結束：還沒分出勝負就是「中止」，不列入紀錄；已分出勝負照常記錄。房主重新連上時也照同樣的規則結束，大家的結果一致。
- **紀錄**：正常結束的比賽，每支手機各記自己的結果（勝／敗／和／全軍覆沒、名次、分數或撐過的題數）；中止的局、觀戰者（包括比賽結束後才坐進別人空出座位的人）不記。

## 資料夾結構

```
index.html          外框：各頁面在其中的 iframe 切換，背景音樂換頁不中斷
home.html           首頁
game.html           個人遊戲
end.html            個人遊戲結算
highscores.html     紀錄（排行榜、個人統計、雙人戰績、多人戰績）
settings.html       設定
duel.html           雙人對決
party.html          連線對戰：選擇畫面與多人對戰
sw.js               service worker（離線快取）
manifest.webmanifest
css/
  app.css           共用樣式
  duel.css          雙人遊戲樣式
  party.css         連線對戰選擇畫面與多人對戰樣式
js/
  version.js        網站版本號（唯一來源）
  shell.js          外框路由，註冊 service worker
  frame.js          直接開啟某一頁時轉回外框
  audio.js          音效與背景音樂
  i18n.js           中英文字串
  store.js          localStorage：設定、排行榜（計時挑戰 qq.timedScores；舊版 highScores 只讀）、紀錄 qq.stats、計分規則版本 qq.scoring
  ui.js / fx.js     共用介面與動畫
  questions.js      題庫
  engine.js         個人遊戲規則（練習與計時挑戰的計分、截止時間）
  home.js、game.js、end.js、highscores.js、settings.js   各頁面
  duel.js           雙人遊戲規則（純邏輯）
  room.js           雙人房間與 Firebase 連線
  duel-page.js、duel-game.js、duel-end.js、duel-reactions.js、duel-common.js、qr.js   雙人遊戲畫面
  party.js          多人對戰規則（純邏輯）
  party-room.js     多人房間與 Firebase 連線（本機 ?fake=1 可用假伺服器測試）
  party-page.js     連線對戰選擇畫面與多人對戰畫面
  party-reactions.js 多人表情（按鈕、名字旁的表情、下方小條）
tests/              node tests/party.test.js、node tests/party-room.test.js
database.rules.json Realtime Database 安全規則（雙人 rooms 與多人 parties）
  firebase-config.js  Firebase 網頁設定
images/             圖示與分享圖
*.mp3、*.mp4        音效與背景音樂
```

根目錄的 `game.js`、`end.js`、`highscores.js`、`app.css`、`game.css`、`highscores.css`、`questions.json`、`quickQuestion-master.zip`，以及 `quickQuestion/` 資料夾，是舊版留下的檔案，目前網站沒有使用。

## 在本機執行

需要透過任何靜態網頁伺服器開啟，例如在專案資料夾執行：

```bash
npx http-server -p 8080
# 或
python -m http.server 8080
```

然後開啟 <http://localhost:8080/>。

直接用 `file://` 開啟 HTML 時有以下限制：不會套用外框（換頁時音樂會中斷）、不會註冊 service worker（不能離線）、音效改用 `<audio>` 播放，雙人連線也可能無法使用。

## 部署到 GitHub Pages

1. 把專案推到 GitHub。
2. 在 repository 的 **Settings → Pages** 選擇要發布的 branch 與根目錄（`/`）。
3. 發布後網址為 `https://<帳號>.github.io/<repository>/`。

網站只用相對路徑，放在子目錄也能運作。service worker 需要 https，GitHub Pages 已提供。

## Firebase 設定（連線對戰）

連線對戰使用 Firebase **Realtime Database** 與 **匿名登入（Anonymous Authentication）**。

> 分類清單（`js/room.js` 的 `CATEGORIES`）要和安全規則允許的分類值一致。新增「台灣」（`taiwan`）後，安全規則也要允許這個值，否則用台灣分類建立房間會被拒絕。所選分類的題目少於 10 題時，房主按開始會提示換分類。

1. 在 [Firebase console](https://console.firebase.google.com/) 建立專案，新增網頁應用程式。
2. 啟用 Authentication 的「匿名」登入方式。
3. 建立 Realtime Database。
4. 把網頁應用程式的設定（`apiKey`、`authDomain`、`databaseURL`、`projectId` 等）填入 `js/firebase-config.js`。這些值本來就會公開給每個訪客，不是密碼。
5. 部署 Realtime Database 的**安全規則**：打開 Firebase console → Realtime Database → 規則，把 repository 裡 `database.rules.json` 的**完整內容**貼上（整份取代原本的規則）後按「發布」。真正保護資料的是安全規則；改了規則檔就要重新貼一次。

`apiKey` 或 `databaseURL` 留空時，雙人遊戲會顯示「還沒開放」，個人遊戲不受影響。Firebase SDK 只有在玩家進入連線對戰時才從 gstatic 下載（帶 SRI 驗證）。

### 多人房間的資料（`parties/{房號}`）

- `touchedAt`：房主在線時定期更新，超過 1 小時沒更新就過期，房號可被重用。
- `config`：玩法（survival／scored／team）、分類、公布秒數；只有房主能改，比賽中不能改。
- `stage`：lobby／playing／done。
- `seats/p1…p8`：玩家（p1 是房主），`presence/座位`：連線狀態（伺服器時間）。
- `watchers/{uid}`：觀戰者。
- `game`：`{ id, state }`，比賽狀態（JSON 字串，最多 100000 字），只有房主寫。
- `events/座位/題號`：房客的作答，寫一次不能改，時間用伺服器時間；房主依伺服器收到的時間判斷有沒有趕上截止。
- `reactions/{uid}`：表情 `{ emoji: 0–5, at }`，每人只留最後一個（v11 新增）。只能寫自己的（必須是房間裡的玩家或觀戰者、房間沒過期），時間必須是伺服器時間，同一人兩次至少隔 800 毫秒；房主可以刪別人的，在大廳或結算時把已經離開的人的表情刪掉。題目作答中不能傳是由畫面檢查（規則看不到題目階段）。

> v11 的安全規則新增了 `parties/{房號}/reactions`，更新網站時要把 `database.rules.json` 重新貼到 Firebase console 並發布，否則多人表情會被拒絕（其他功能不受影響）。

細節與權限見 `js/party-room.js` 開頭的說明與 `database.rules.json`。

### 測試

```bash
node tests/party.test.js        # 多人規則與多人紀錄
node tests/party-room.test.js   # 多人房間（假伺服器＋模擬時鐘，不需要網路）
```

## 版本規則

每次發布前：

1. 把 `js/version.js` 的版本號加一。
2. 把所有頁面（`index.html`、`home.html`、`game.html`、`end.html`、`highscores.html`、`settings.html`、`duel.html`、`party.html`）裡的 `?v=` 改成相同的數字。

`sw.js` 會用 `importScripts` 讀取 `js/version.js` 的版本號，快取名稱（`qq-v版本`）與預先快取的 `?v=` 網址會自動跟著換，不需要另外修改；瀏覽器發現 `version.js` 變了就會安裝新的 service worker，並刪除舊快取。

新增或刪除頁面、js、css、圖片或音效時，要同步修改 `sw.js` 裡的檔案清單（`PAGES`、`VERSIONED`、`PLAIN`），否則該檔案不會被預先快取（清單中的檔案不存在時，service worker 會安裝失敗）。

連線對戰會比對各支手機的版本號，版本不同時會提示較舊的一方重新整理。

## 題庫與授權

- 部分題目來自 [Open Trivia Database](https://opentdb.com)，經挑選、翻譯與改作，採 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) 授權。
- id 以 `tw-` 開頭的題目為原創，採相同授權。
- 題庫檔案 `js/questions.js` 沿用 CC BY-SA 4.0。每題 `answers` 的第 0 個是正解，顯示時會洗牌。
- 題數（v12）：一般常識 100、科學 102、地理 96、歷史 92、動物 91、台灣 40，共 521 題。
- 查證來源：台灣分類與部分原創題見 `docs/QUESTION-SOURCES-TAIWAN.md`；v12 新增的 Open Trivia DB 題目（id 301 起）見 `docs/QUESTION-SOURCES-OPENTDB.md`。

---

## English

Quick Quiz is a trivia game made for phones first. Play alone against the clock, or get 2 to 8 people into a room, each on their own phone. The interface is in Chinese and English, and you can add it to your home screen.

**Play it: <https://robinhetw.github.io/quickQuestion/>**

### Playing alone

- **Timed Challenge**: 10 questions, 15 seconds each. A right answer scores 50 to 100 points depending on how fast you were, so a perfect game is 1000. Scores go on the leaderboard.
- **Practice**: 10 questions, no clock, 10 points each. These games stay off the leaderboard.
- **Help cards**: remove two wrong options, or swap the question. Each works once per game, and you can turn them off in Settings.
- **Keyboard**: `1` to `4` to answer, `Enter` for the next question, `Esc` to cancel a selected card.

After your first visit, the solo game also works offline.

### Playing online

The host creates a room and shares a 6-digit code, a QR code or a link.

**Two players**, 10 questions, with double points on the last one:

- **Same time**: both players answer. If both are right, the faster one gets 5 extra points.
- **Buzzer**: buzz first and you have 5 seconds to answer. Get it wrong and your rival has a go.
- A tie goes to at most 3 extra questions.

**2 to 8 players**:

- **Survival**: one wrong answer and you're out. The last player left wins. From question 11 the clock gets a second shorter each time, down to 5 seconds.
- **Points**: 10 questions, highest total wins.
- **Teams**: two teams, compared by average score so uneven teams are fair.

Anyone who joins mid-game watches first and plays in the next one.

### Questions

There are 521 questions in six topics: general knowledge, science, geography, history, animals and Taiwan. Some come from [Open Trivia Database](https://opentdb.com) and were translated and adapted; those with an id starting with `tw-` are original. The question bank, `js/questions.js`, is licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

### Run it locally

It's plain HTML, CSS and JavaScript with no build step, but it does need a local web server:

```bash
npx http-server -p 8080
```

Then open <http://localhost:8080/>.

Online play uses Firebase Realtime Database with anonymous sign-in. To use your own project, put its settings in `js/firebase-config.js` and publish the rules in `database.rules.json`. If the settings are empty, the solo game still works.

To run the tests for the 2 to 8 player modes:

```bash
node tests/party.test.js
node tests/party-room.test.js
```

The file list, release steps and database structure are in the Chinese section above.

Design and code © 2026 Robin He

---

網頁設計與程式 © 2026 Robin He
