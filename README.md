# LINE 群組照片／影音自動備份

老師在 LINE 群組傳照片、影片、語音，機器人自動備份到 Google 雲端硬碟的「當天日期」資料夾，並在 Google 試算表留下紀錄。

## 運作流程

```
老師傳照片/影片
   │
   ▼
LINE ──Webhook──▶ Vercel /api/webhook
                    1. 驗證簽章、確認是指定群組
                    2. 立刻回 LINE 200
                    3. 在試算表「紀錄」寫一列，狀態 = 待處理（這就是暫存）
                    4. 等 90 秒（讓 LINE 把影片轉檔完成）
                    5. 查試算表「資料夾」有沒有今天 → 沒有就在 Drive 建 2026-12-09 資料夾
                    6. 從 LINE 下載 → 串流上傳到 Drive
                    7. 更新紀錄：狀態 = 完成、雲端連結

每天 23:00（台灣時間）Vercel Cron 呼叫 /api/process
   → 把「待處理／等待轉檔／失敗」的再跑一次（最多重試 5 次）
```

雲端硬碟結構：

```
LINE備份（DRIVE_ROOT_FOLDER_ID）
├── 2026-12-08
│   ├── 081530_王老師_image_a1b2c3.jpg
│   └── 092011_陳老師_video_d4e5f6.mp4
└── 2026-12-09
    └── ...
```

檔名格式：`時分秒_傳送者_類型_訊息ID末6碼.副檔名`

試算表會自動建立兩個分頁：

| 分頁 | 用途 |
|---|---|
| 紀錄 | 每則訊息一列：接收時間、傳送者、類型、狀態、檔名、雲端連結、錯誤訊息… |
| 資料夾 | 日期 ↔ Drive 資料夾 ID 對照表 |

> 「紀錄」分頁請不要排序或刪除中間的列（程式用列號更新狀態），要篩選請用「篩選器檢視」。
> 若在 Drive 手動刪掉某天的資料夾，也要把「資料夾」分頁對應那一列刪掉。

---

## 設定步驟

### 1. Google 雲端：建資料夾與試算表

1. 在 Google 雲端硬碟建一個資料夾，例如「LINE備份」，打開它，網址最後那段就是 `DRIVE_ROOT_FOLDER_ID`。
2. 建一個空白 Google 試算表，網址 `/d/` 和 `/edit` 中間那段就是 `SHEET_ID`。分頁不用自己建。

### 2. Google Cloud：建立 OAuth 憑證

1. 到 <https://console.cloud.google.com/> 建立新專案。
2. 「API 和服務 → 程式庫」啟用 **Google Drive API** 和 **Google Sheets API**。
3. 「OAuth 同意畫面」：使用者類型選「外部」，填 App 名稱與你的信箱。
4. **重要**：在「目標對象 / 發布狀態」按「**發布應用程式**」改成「實際運作中」。
   若停在「測試中」，refresh token **7 天就會失效**，機器人會突然停止備份。
   （個人使用不需送審；授權時看到「Google 尚未驗證這個應用程式」，按「進階 → 前往」即可。）
5. 「憑證 → 建立憑證 → OAuth 用戶端 ID」，類型選「**電腦版應用程式**」，取得 Client ID 和 Client Secret。

### 3. 取得 refresh token（在自己電腦做一次）

```bash
cp .env.example .env
# 編輯 .env，填入 GOOGLE_CLIENT_ID、GOOGLE_CLIENT_SECRET
npm install
npm run token
```

瀏覽器會開啟 Google 登入頁，用**要存檔案的那個 Google 帳號**登入並允許，終端機會印出 `GOOGLE_REFRESH_TOKEN=...`。

### 4. LINE：建立 Messaging API Channel

1. <https://developers.line.biz/console/> 建立 Provider → Messaging API channel。
2. 「Basic settings」取得 **Channel secret**。
3. 「Messaging API」頁面最下方發行 **Channel access token (long-lived)**。
4. 到 LINE Official Account Manager（<https://manager.line.biz/>）→ 設定 → 帳號設定：
   - 「加入群組或多人聊天室」→ **接受邀請**
5. 回應設定：
   - 「自動回應訊息」→ **關閉**（不然群組裡會一直跳罐頭訊息）
   - 「Webhook」→ **開啟**

### 5. 部署到 Vercel

1. 把這個資料夾推到 Bitbucket（或 GitHub），在 Vercel「Add New → Project」匯入（Framework 選 **Other**）。
   或用 CLI：`npx vercel`。
2. Vercel 專案 → Settings → Environment Variables，把 `.env.example` 裡的變數都填上，
   至少要有：`LINE_CHANNEL_SECRET`、`LINE_CHANNEL_ACCESS_TOKEN`、`GOOGLE_CLIENT_ID`、
   `GOOGLE_CLIENT_SECRET`、`GOOGLE_REFRESH_TOKEN`、`DRIVE_ROOT_FOLDER_ID`、`SHEET_ID`、`CRON_SECRET`。
3. 確認 Settings → Functions 的 **Fluid Compute 為開啟**（新專案預設開啟），函式才能跑到 300 秒。
4. 改完環境變數要 **Redeploy** 才會生效。

### 6. 接上 LINE Webhook

1. LINE Developers → Messaging API → Webhook URL 填：
   `https://你的專案.vercel.app/api/webhook`
2. 按「Verify」應顯示 Success，並開啟「Use webhook」。

### 7. 加入群組、鎖定群組

> `ALLOWED_GROUP_IDS` 沒填時是「設定模式」：**任何群組都不會備份**，機器人只回覆 `群組ID` 指令。

1. 把官方帳號邀請進老師群組。
2. 在群組輸入 `群組ID`，機器人會回覆一串 `C...` 開頭的 ID。
3. 把它填到 Vercel 的 `ALLOWED_GROUP_IDS`（多個用逗號分隔）並 Redeploy。
   之後只有這個群組的照片會被備份。

---

## 安全防護

| 防護 | 說明 |
|---|---|
| LINE 簽章驗證 | `/api/webhook` 每個請求都驗證 `x-line-signature`，偽造請求回 401，碰不到 Google |
| 群組白名單（預設拒絕） | 只備份 `ALLOWED_GROUP_IDS` 內的群組；沒填 = 全部不備份 |
| 自動退出陌生群組 | 名單有設定時，被邀進名單外的群組會回覆該群組 ID 並自動退出 |
| 補處理 API 只收標頭 | `/api/process` 只接受 `Authorization: Bearer <CRON_SECRET>`，不接受網址參數 |
| 單檔大小上限 | 超過 `MAX_FILE_MB`（預設 500MB）的檔案標記為「略過」，不下載也不重試 |

要新增第二個群組：先把群組 ID 加進 `ALLOWED_GROUP_IDS` 並 Redeploy，再邀請機器人。
若先邀請，機器人會退出並回覆群組 ID，把該 ID 加進名單後再邀一次即可。

Vercel 防火牆請**不要**開 Attack Challenge Mode，也不要對 Production 開 Deployment Protection，否則 LINE 的 Webhook 會被擋下。

---

## 手動補處理

在終端機執行（把 xxx 換成你的 CRON_SECRET）：

```bash
curl -H "Authorization: Bearer xxx" https://你的專案.vercel.app/api/process
```

會回傳 `{"total":3,"done":3,"failed":0,"skipped":0,"recalled":0}`。
為了安全，不支援在瀏覽器網址列用 `?key=` 的方式呼叫。

Vercel 免費方案 Cron 一天只能跑一次。若想更頻繁補處理，可以用免費的 <https://cron-job.org> 每 10 分鐘呼叫一次，並在它的設定裡加上 `Authorization` 標頭。

## 注意事項

- LINE 只保留訊息內容一段時間，過期會下載失敗（紀錄會寫「檔案可能已過期」）。正常情況 90 秒內就會處理完，不受影響。
- 一次傳很多張（例如 30 張）時，每張是獨立事件，會平行處理，同一天只會留下一個日期資料夾。
- 只有「機器人加入群組之後」傳的訊息才收得到，之前的歷史照片無法補抓。
- 老師在 LINE「收回」訊息時：還沒備份的不會下載；已經備份的**檔案保留**。兩種都會在「紀錄」標記「已收回」和收回時間。
  只從自己手機「刪除」訊息時 LINE 不會通知，無法得知。
- 想連 PDF、Word 等檔案也備份，把 `SAVE_TYPES` 設成 `image,video,audio,file`。

## 專案結構

```
api/webhook.js      LINE Webhook 入口
api/process.js      補處理（Cron / 手動）
lib/processor.js    下載 → 上傳 → 更新紀錄
lib/folders.js      日期資料夾（先查試算表，沒有才建立）
lib/sheet.js        Google 試算表讀寫
lib/drive.js        Google 雲端硬碟上傳
lib/line.js         LINE API
scripts/get-token.js 取得 Google refresh token
vercel.json         函式時間上限 300 秒、每日 Cron
```
