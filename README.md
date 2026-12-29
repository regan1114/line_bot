# LINE 群組照片／影音自動備份

老師在 LINE 群組傳照片、影片、語音，機器人會自動備份到 Google 雲端硬碟的「當天日期」資料夾，並在 Google 試算表留下紀錄。需要的話，還可以讓 Synology 或 QNAP NAS 再自動存一份。

## 目錄

1. [運作方式](#1-運作方式)
2. [儲存空間總覽](#2-儲存空間總覽)
3. [Google 設定（雲端硬碟、試算表、授權）](#3-google-設定)
4. [LINE 設定](#4-line-設定)
5. [部署到 Vercel](#5-部署到-vercel)
6. [接上 Webhook、鎖定群組、測試](#6-接上-webhook鎖定群組測試)
7. [NAS 備份：Synology](#7-nas-備份synology)
8. [NAS 備份：QNAP](#8-nas-備份qnap)
9. [環境變數一覽](#9-環境變數一覽)
10. [日常使用與維護](#10-日常使用與維護)
11. [安全防護](#11-安全防護)
12. [常見問題排除](#12-常見問題排除)
13. [專案結構](#13-專案結構)

---

## 1. 運作方式

```
老師在群組傳照片／影片
   │
   ▼
LINE ──Webhook──▶ Vercel /api/webhook
                    1. 驗證 LINE 簽章，立刻回 200
                    2. 確認是名單內的群組
                    3. 在試算表「紀錄」寫一列，狀態 = 待處理
                    4. 等 90 秒，讓 LINE 把影片轉檔完成
                    5. 查試算表「資料夾」有沒有當天日期，沒有就在雲端硬碟建立
                    6. 從 LINE 下載，同時上傳到雲端硬碟
                    7. 更新紀錄：狀態 = 完成，附上雲端連結
   │
   ▼
Google 雲端硬碟「LINE備份」──（選用）NAS 自動下載──▶ Synology／QNAP

每天 23:00 左右（台灣時間）Vercel 自動呼叫 /api/process
   → 把「待處理／等待轉檔／失敗」的再處理一次，失敗最多重試 5 次
```

- 程式用 Node.js 寫成，在 Vercel 上執行，Vercel 不會保存照片。
- 只收得到機器人**加入群組之後**的訊息，之前的歷史照片無法補抓。

---

## 2. 儲存空間總覽

| 儲存空間 | 存什麼 | 必要嗎 | 誰負責寫入 |
|---|---|---|---|
| **Google 雲端硬碟** | 照片、影片、語音原檔 | 必要 | 本程式 |
| **Google 試算表** | 每則訊息的備份紀錄，可下載成 Excel | 必要 | 本程式 |
| **Synology NAS** | 雲端硬碟檔案的第二份 | 選用 | NAS 的 Cloud Sync |
| **QNAP NAS** | 雲端硬碟檔案的第二份 | 選用 | NAS 的 HBS 3 |

NAS 是由 NAS 自己去雲端硬碟下載，**不用改程式，也不用把 NAS 開放給外網連入**。NAS 關機或斷網時，備份到 Google 不受影響，恢復後再補下載。

### Google 雲端硬碟

```
LINE備份（DRIVE_ROOT_FOLDER_ID 指定的資料夾）
├── 2026-12-08
│   ├── 081530_王老師_image_345678.jpg
│   └── 092011_陳老師_video_456789.mp4
└── 2026-12-09
    └── ...
```

- 日期資料夾依**訊息傳送時間**（台灣時間）分類，當天第一次有檔案時才建立。
- 檔名格式：`時分秒_傳送者_類型_訊息ID末6碼.副檔名`
- 檔案存在授權的那個 Google 帳號底下，使用它的雲端空間。
- 資料夾權限維持「限制」即可，不要設成「知道連結的任何人」。要給其他人看，用「共用」加對方的 Gmail，權限給「檢視者」。

### Google 試算表（Excel）

程式會自動建立兩個分頁，不用自己建。

**「紀錄」分頁**：每則訊息一列。

| 欄 | 標題 | 說明 |
|---|---|---|
| A | 接收時間 | 訊息傳送時間（台灣時間） |
| B | 訊息ID | LINE 的訊息編號，用來避免重複備份 |
| C | 類型 | image、video、audio、file |
| D、E | 傳送者ID、傳送者名稱 | |
| F | 群組ID | |
| G | 狀態 | 見下表 |
| H、I | 檔名、雲端連結 | |
| J | 日期資料夾 | |
| K、L | 重試次數、錯誤訊息 | |
| M | 處理時間 | 最後一次處理的時間 |
| N | 訊息時間戳 | 程式內部使用 |
| O | 收回時間 | 老師收回訊息的時間 |

| 狀態 | 意思 |
|---|---|
| 待處理 | 已收到，等待下載 |
| 等待轉檔 | LINE 還在處理影片或語音，之後會自動補處理 |
| 完成 | 已存到雲端硬碟 |
| 失敗 | 看「錯誤訊息」欄；未達重試上限會自動再試 |
| 已收回 | 老師收回了訊息；已備份的檔案會保留 |
| 略過 | 檔案超過大小上限，沒有備份 |

**「資料夾」分頁**：日期與雲端硬碟資料夾 ID 的對照表，用來避免重複建立同一天的資料夾。

使用時請注意：

- **「紀錄」請不要排序，也不要插入或刪除中間的列**，程式用列號更新狀態。要篩選請用「資料 → 篩選器檢視」。
- **必須是 Google 試算表格式**，不能用上傳的 `.xlsx` 檔代替，程式無法寫入 Excel 檔。
- 要 Excel 檔時，在試算表選「檔案 → 下載 → Microsoft Excel (.xlsx)」。
- 紀錄裡有老師的姓名與 LINE ID，請不要公開分享。

---

## 3. Google 設定

### 3-1. 建立資料夾與試算表

1. 在雲端硬碟建一個資料夾，例如「LINE備份」。
   打開後網址 `folders/` 後面那段就是 **`DRIVE_ROOT_FOLDER_ID`**。
2. 建一個空白 Google 試算表。
   網址 `/d/` 和 `/edit` 中間那段就是 **`SHEET_ID`**。

### 3-2. 啟用 API

到 <https://console.cloud.google.com/> 建立專案，在「API 和服務 → 程式庫」啟用：

- Google Drive API
- Google Sheets API

### 3-3. 設定並發布應用程式

進入「Google Auth Platform」（或「API 和服務 → OAuth 同意畫面」），使用者類型選「外部」。

1. 在「**品牌**」頁填寫：
   - 應用程式名稱、支援電子郵件、開發人員聯絡信箱
   - 首頁：`https://你的專案.vercel.app/`
   - 隱私權政策：`https://你的專案.vercel.app/privacy.html`
   - 授權網域：`你的專案.vercel.app`
   - **不要上傳標誌**，否則需要送審
2. 在「**目標對象**」頁按「**發布應用程式**」，狀態要變成「**實際運作中**」。

> 首頁和隱私權政策網址要等 Vercel 部署後才有，所以可以先做[第 5 章](#5-部署到-vercel)的匯入部署，再回來填。
>
> 停在「測試中」的話，授權 **7 天就會失效**，備份會突然停止。

### 3-4. 建立用戶端並取得授權

1. 在「**用戶端**」頁建立用戶端，類型選「**電腦版應用程式**」，取得 **`GOOGLE_CLIENT_ID`** 和 **`GOOGLE_CLIENT_SECRET`**。
2. 在自己的電腦執行（需要 Node.js 20.6 以上）：

   ```bash
   npm install
   cp .env.example .env
   ```

3. 打開 `.env`，填入 Client ID 和 Client Secret，再執行：

   ```bash
   npm run token
   ```

4. 瀏覽器會開啟 Google 登入頁：
   - 選擇**擁有資料夾和試算表的帳號**
   - 看到「Google 尚未驗證這個應用程式」時，按「進階 → 前往」
   - 雲端硬碟和試算表**兩個權限都要勾**
5. 終端機印出的就是 **`GOOGLE_REFRESH_TOKEN`**。

> refresh token 可以存取你整個雲端硬碟，請勿外流或貼到公開的地方。

---

## 4. LINE 設定

### 4-1. 建立官方帳號並啟用 Messaging API

1. 到 <https://entry.line.biz/> 建立 LINE 官方帳號。
2. 到 <https://manager.line.biz/> 進入該帳號 →「設定 → Messaging API → 啟用 Messaging API」，選擇或建立 Provider。

### 4-2. 調整帳號設定

在 LINE Official Account Manager 的「設定」：

| 位置 | 項目 | 設定 |
|---|---|---|
| 帳號設定 | 加入群組或多人聊天室 | **接受邀請** |
| 回應設定 | 聊天、自動回應訊息、加入好友的歡迎訊息 | **關閉** |
| 回應設定 | Webhook | **開啟**（要先填好 Webhook 網址才能切換） |

### 4-3. 取得兩個金鑰

到 <https://developers.line.biz/console/> → Provider → 你的 channel：

- 「Basic settings」分頁：**`LINE_CHANNEL_SECRET`**
- 「Messaging API」分頁最下方，Channel access token (long-lived) 按 **Issue**：**`LINE_CHANNEL_ACCESS_TOKEN`**

---

## 5. 部署到 Vercel

1. 把程式碼推到 GitHub（GitLab、Bitbucket 也可以）。
2. Vercel「Add New → Project」匯入 repo：
   - Framework Preset：**Other**
   - Root Directory：`./`
   - Build Command、Output Directory：維持預設
3. 在專案的 Environment Variables 填入[第 9 章](#9-環境變數一覽)的必填變數，環境選 **Production**，金鑰類開啟 **Sensitive**。
4. 確認專案設定的 **Fluid Compute** 為開啟，函式才能執行到 300 秒。
5. **每次改完環境變數都要 Redeploy** 才會生效。

之後推到 `main` 分支就會自動部署正式版。

找不到環境變數頁面時，可以改用指令：

```bash
npx vercel link
npx vercel env add GOOGLE_REFRESH_TOKEN production --sensitive
```

### 更換 Git 平台

在**同一個** Vercel 專案的「Settings → Git」按 Disconnect，再連接新的 repo。環境變數、網址和 LINE Webhook 都會保留。不要另外建立新專案。

---

## 6. 接上 Webhook、鎖定群組、測試

### 6-1. 設定 Webhook

在 LINE Developers Console 的「Messaging API」分頁：

1. Webhook URL 填 `https://你的專案.vercel.app/api/webhook`
2. 按 **Verify**，要顯示 Success
3. 開啟 **Use webhook**
4. 建議一併開啟 **Webhook redelivery**（失敗時自動重送，程式會避免重複備份）和 **Error statistics aggregation**

### 6-2. 鎖定群組

> `ALLOWED_GROUP_IDS` 沒填時，**任何群組都不會備份**，機器人只會回覆「群組ID」指令。

1. 把官方帳號加為好友，邀進群組。
2. 在群組輸入 `群組ID`，機器人會回覆一串 `C` 開頭的 ID。
3. 填到 Vercel 的 `ALLOWED_GROUP_IDS`，然後 Redeploy。

**新增第二個群組**：先把新 ID 加進名單（用逗號分隔）並 Redeploy，再邀請機器人。如果先邀請，機器人會回覆該群組的 ID 並自動退出，把 ID 加進名單後再邀一次即可。

### 6-3. 測試

在群組傳一張照片，等約 2 分鐘，確認：

- [ ] 試算表「紀錄」出現一列，狀態變成「完成」
- [ ] 雲端硬碟出現當天日期的資料夾，照片在裡面
- [ ] 傳一段影片，也能正常備份

都正常後，再設定 NAS。

---

## 7. NAS 備份：Synology

使用套件 **Cloud Sync**，需要 DSM 6.0 以上。

### 設定步驟

1. 在「套件中心」安裝並開啟 **Cloud Sync**。
2. 雲端服務選 **Google Drive**，用存放備份的那個 Google 帳號登入並允許存取。
3. 設定任務：

   | 項目 | 設定 |
   |---|---|
   | 本地路徑 | NAS 上的新資料夾，例如 `/LINE備份` |
   | 遠端路徑 | 只選「**LINE備份**」，不要選根目錄 |
   | 同步方向 | **僅下載遠端異動** |
   | 當檔案從來源資料夾刪除時，不刪除目標資料夾的檔案 | **勾選** |
   | 將 Google 文件轉換成微軟 Office 或 jpeg 格式 | 要一併備份試算表時才勾選（見下方） |

4. 檢查設定後按「套用」。之後雲端有新檔案，就會自動下載到 NAS。

### 一併備份試算表

1. 在雲端硬碟把試算表**移動**到「LINE備份」資料夾裡。移動不會改變 `SHEET_ID`，程式不用調整。
2. 勾選「將 Google 文件轉換成微軟 Office 或 jpeg 格式」。

NAS 上的是轉換出來的 Office 檔，在上面修改**不會**寫回 Google 試算表。

### 注意

- Cloud Sync **不支援**「與我共用」和捷徑裡的檔案，所以一定要用資料夾**擁有者**的帳號登入。

參考：[Synology 官方說明：使用 Cloud Sync 備份 Google Drive](https://kb.synology.com/zh-tw/DSM/tutorial/How_to_back_up_the_data_in_my_Google_Drive_with_Synology)

---

## 8. NAS 備份：QNAP

使用 **HBS 3（Hybrid Backup Sync）**。

> ⚠️ 要建立的是 **Active Sync Job（主動同步）**，方向是 Google Drive → NAS。
> **不要選 One-way Sync（單向同步）**，它是從 NAS 往外送，方向相反，可能影響到雲端的檔案。

### 設定步驟

1. 在 App Center 安裝並開啟 **HBS 3**。
2. 到「儲存空間」按「建立」，選 **Google Drive**，用存放備份的那個 Google 帳號登入並授權。
3. 到「**Sync**（同步）」按「建立」，選 **Active Sync Job**，來源選剛才的 Google Drive。
4. 設定工作：

   | 項目 | 設定 |
   |---|---|
   | Action（動作） | **Copy（複製）** |
   | 來源資料夾 | Google Drive 的「**LINE備份**」 |
   | 目的地資料夾 | NAS 上的**新的空資料夾** |
   | 排程 | 用 Scheduler 定時執行，例如每小時或每天凌晨 |
   | 移除目的地的多餘檔案（如果有這個選項） | **不要勾選** |

5. **建立前再確認一次**：來源是 Google Drive，目的地是 NAS。
6. 建立後按「立即同步」，到 File Station 檢查檔案。

### 三種 Action 的差別

| Action | 行為 | 建議 |
|---|---|---|
| **Copy** | 只新增和更新；雲端刪除時 NAS 保留 | ✅ 使用這個 |
| Mirror | NAS 與雲端完全一致；雲端刪除時 NAS 也刪除 | 不建議 |
| **Move** | 同步後**刪除 Google Drive 上的檔案** | ❌ 不要選 |

### 注意

- QNAP 文件列出的即時同步只適用於目的地是雲端的情況，這裡請用排程。
- 試算表請定期在 Google 試算表下載成 Excel，再放到 NAS。本文件沒有確認 HBS 3 是否會轉換 Google 試算表。
- 選單名稱會因 QTS 和 HBS 3 的版本略有不同。

參考：[QNAP 官方說明：用 Active Sync 從 Google Drive 同步到 NAS](https://www.qnap.com/zh-tw/how-to/faq/article/how-do-i-perform-a-one-way-sync-from-google-drive-to-the-nas)、[Creating an active sync job](https://docs.qnap.com/application/hybrid-backup-sync/3v21.x/en-us/creating-an-active-sync-job-105A6E14.html)

### 兩種 NAS 都要注意

- **刪除要做兩次**：依照上面的設定，雲端刪掉的檔案在 NAS 還會保留。老師要求刪除照片時，雲端和 NAS 都要刪。
- **不要把 NAS 管理介面開放到外網**，這個備份方式不需要。
- **更新隱私權政策**：開始使用 NAS 後，請在 `public/privacy.html` 補充檔案也會存放在 NAS。
- 設定完請實際傳一張照片，確認它最後有出現在 NAS。

---

## 9. 環境變數一覽

### 必填

| 變數 | 說明 | Sensitive |
|---|---|---|
| `LINE_CHANNEL_SECRET` | LINE Channel secret | ✅ |
| `LINE_CHANNEL_ACCESS_TOKEN` | LINE Channel access token | ✅ |
| `GOOGLE_CLIENT_ID` | Google OAuth 用戶端 ID | |
| `GOOGLE_CLIENT_SECRET` | Google OAuth 用戶端密鑰 | ✅ |
| `GOOGLE_REFRESH_TOKEN` | `npm run token` 取得 | ✅ |
| `DRIVE_ROOT_FOLDER_ID` | 備份根資料夾 ID | |
| `SHEET_ID` | 試算表 ID | |
| `CRON_SECRET` | 補處理 API 的密碼，可用 `openssl rand -hex 24` 產生 | ✅ |
| `ALLOWED_GROUP_IDS` | 要備份的群組 ID，多個用逗號分隔；沒填就不備份 | |

### 選填

| 變數 | 預設 | 說明 |
|---|---|---|
| `SAVE_TYPES` | `image,video,audio` | 要備份的類型；加上 `file` 可備份 PDF、Word 等 |
| `MAX_FILE_MB` | `500` | 單檔大小上限（MB） |
| `PROCESS_DELAY_SECONDS` | `90` | 收到後等幾秒再下載，請勿超過 200 |
| `MAX_RETRIES` | `5` | 失敗重試上限 |
| `TIMEZONE` | `Asia/Taipei` | 時區 |
| `ALLOW_DIRECT_CHAT` | `false` | 是否備份 1 對 1 私訊（測試用） |

---

## 10. 日常使用與維護

### 老師收回或刪除訊息

| 情況 | 結果 |
|---|---|
| 備份前**收回** | 不下載，標記「已收回」 |
| 備份後**收回** | 檔案保留，標記「已收回」 |
| 只從自己手機**刪除** | LINE 不會通知，照常備份 |

需要刪除已收回的檔案時，在「紀錄」用篩選器檢視找出「已收回」，點連結後手動刪除；有 NAS 的話也要一起刪。建議事先告知群組成員，收回訊息不會刪除已備份的檔案。

### 手動補處理

把 `xxx` 換成你的 `CRON_SECRET`：

```bash
curl -H "Authorization: Bearer xxx" https://你的專案.vercel.app/api/process
```

回應範例：`{"total":3,"done":3,"failed":0,"skipped":0,"recalled":0}`

| 欄位 | 意思 |
|---|---|
| total | 這次找到要補處理的筆數 |
| done | 完成 |
| failed | 沒有完成（包含還在轉檔、檔案過大） |
| skipped | 這次時間不夠，留到下次 |
| recalled | 已被收回 |

只會處理 5 分鐘以前的訊息，避免和正在進行的備份重複。

### 手動刪掉日期資料夾時

要同時刪掉試算表「資料夾」分頁對應的那一列，再到 Vercel Redeploy，否則當天的新檔案會上傳失敗。

---

## 11. 安全防護

| 防護 | 說明 |
|---|---|
| LINE 簽章驗證 | 偽造的請求回 401，碰不到 Google |
| 群組白名單 | 只備份名單內的群組，沒填就全部不備份 |
| 自動退出陌生群組 | 名單有設定時，被邀進名單外的群組會自動退出 |
| 補處理 API 只收標頭 | 不接受網址參數，避免密碼留在瀏覽紀錄 |
| 單檔大小上限 | 超過 `MAX_FILE_MB` 的檔案不備份 |

另外請做到：

- `.env` 已被 git 忽略，**不要**把任何金鑰提交到 repo，公開的 repo 更要注意。
- Google 和 LINE 帳號都開啟兩步驟驗證。
- Vercel **不要**開 Attack Challenge Mode，也不要對 Production 開 Deployment Protection，否則 LINE 的 Webhook 會被擋下。

金鑰外流時：

- **LINE**：在 Developers Console 重新發行 Channel secret 和 access token。
- **Google**：在 Google 帳戶的第三方存取權移除此應用程式，再重新執行 `npm run token`。
- 換好後更新 Vercel 的環境變數並 Redeploy。

---

## 12. 常見問題排除

先用瀏覽器開 `https://你的專案.vercel.app/api/webhook`，顯示 `LINE webhook is running` 代表程式有啟動。其他錯誤可以到 Vercel 專案的 **Logs** 查看。

| 狀況 | 可能原因與處理 |
|---|---|
| 部署出現 `No entrypoint found` | Framework Preset 要選 **Other**，並確認 `vercel.json` 有 `"framework": null` |
| LINE Verify 顯示 401 | `LINE_CHANNEL_SECRET` 不正確，或改完沒有 Redeploy |
| 傳了照片，試算表沒有反應 | 檢查 `ALLOWED_GROUP_IDS` 是否已填並 Redeploy、Use webhook 是否開啟 |
| 機器人無法加入群組 | 「加入群組或多人聊天室」要設為接受邀請 |
| 機器人一進群組就離開 | 該群組不在 `ALLOWED_GROUP_IDS` |
| 登入 Google 出現 `403 access_denied` | 應用程式還在「測試中」，要先發布 |
| 突然全部失敗，出現 `invalid_grant` | Google 授權失效，重新執行 `npm run token` 並更新 Vercel |
| 錯誤訊息出現 `File not found` | 資料夾被刪除，或 `DRIVE_ROOT_FOLDER_ID` 填錯 |
| 錯誤訊息出現「檔案可能已過期」 | LINE 只保留檔案一段時間，過期無法補抓 |
| 狀態一直是「等待轉檔」 | 每天 23:00 會自動補處理，也可以手動執行 |
| 雲端有檔案，NAS 沒有 | 檢查 NAS 的同步任務、登入帳號，以及遠端資料夾是否選對 |

---

## 13. 專案結構

```
api/webhook.js        LINE Webhook 入口
api/process.js        補處理（每日自動／手動）
lib/processor.js      下載 → 上傳 → 更新紀錄
lib/folders.js        日期資料夾（先查試算表，沒有才建立）
lib/sheet.js          Google 試算表讀寫
lib/drive.js          Google 雲端硬碟上傳
lib/line.js           LINE API
lib/google.js         Google 授權
lib/config.js         環境變數
lib/time.js           時區與日期
public/               首頁與隱私權政策
scripts/get-token.js  取得 Google refresh token
vercel.json           函式時間上限、每日排程
```
