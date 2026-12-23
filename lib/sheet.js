import { sheets } from './google.js';
import { env } from './config.js';

export const LOG_SHEET = '紀錄';
export const FOLDER_SHEET = '資料夾';

export const STATUS = {
  PENDING: '待處理',
  TRANSCODING: '等待轉檔',
  DONE: '完成',
  FAILED: '失敗',
  RECALLED: '已收回', // 傳送者在 LINE 收回訊息；已備份的檔案會保留
  SKIPPED: '略過', // 例如檔案過大，不會再重試
};

// 「紀錄」分頁欄位（A~O）
const LOG_COLS = [
  ['receivedAt', '接收時間'],
  ['messageId', '訊息ID'],
  ['type', '類型'],
  ['userId', '傳送者ID'],
  ['userName', '傳送者名稱'],
  ['chatId', '群組ID'],
  ['status', '狀態'],
  ['fileName', '檔名'],
  ['link', '雲端連結'],
  ['dateFolder', '日期資料夾'],
  ['retries', '重試次數'],
  ['error', '錯誤訊息'],
  ['processedAt', '處理時間'],
  ['timestamp', '訊息時間戳'],
  ['recalledAt', '收回時間'],
];
const FOLDER_HEADERS = ['日期', '資料夾ID', '建立時間'];

const sid = () => env.sheetId;
const q = (title) => `'${title}'`;

function toRow(o) {
  return LOG_COLS.map(([k]) => o[k] ?? '');
}

function fromRow(row, rowNumber) {
  const o = { rowNumber };
  LOG_COLS.forEach(([k], i) => (o[k] = row?.[i] ?? ''));
  o.retries = Number(o.retries) || 0;
  o.timestamp = Number(o.timestamp) || 0;
  return o;
}

async function writeCell(cell, value) {
  await sheets().spreadsheets.values.update({
    spreadsheetId: sid(),
    range: `${q(LOG_SHEET)}!${cell}`,
    valueInputOption: 'RAW',
    requestBody: { values: [[value]] },
  });
}

let ensured = false;
/** 第一次使用時自動建立分頁與標題列 */
export async function ensureSheets() {
  if (ensured) return;
  const api = sheets();
  const meta = await api.spreadsheets.get({ spreadsheetId: sid(), fields: 'sheets.properties.title' });
  const titles = (meta.data.sheets || []).map((s) => s.properties.title);
  const wanted = [
    [LOG_SHEET, LOG_COLS.map(([, h]) => h)],
    [FOLDER_SHEET, FOLDER_HEADERS],
  ].filter(([t]) => !titles.includes(t));

  // 舊版建立的「紀錄」分頁沒有「收回時間」欄，補上標題
  if (titles.includes(LOG_SHEET)) {
    const head = await api.spreadsheets.values.get({ spreadsheetId: sid(), range: `${q(LOG_SHEET)}!O1` });
    if (!head.data.values?.[0]?.[0]) await writeCell('O1', '收回時間');
  }

  for (const [title, headers] of wanted) {
    try {
      await api.spreadsheets.batchUpdate({
        spreadsheetId: sid(),
        requestBody: {
          requests: [{ addSheet: { properties: { title, gridProperties: { frozenRowCount: 1 } } } }],
        },
      });
    } catch (e) {
      if (!/already exists/i.test(e.message)) throw e; // 另一個執行個體剛好也在建立
    }
    await api.spreadsheets.values.update({
      spreadsheetId: sid(),
      range: `${q(title)}!A1`,
      valueInputOption: 'RAW',
      requestBody: { values: [headers] },
    });
  }
  ensured = true;
}

// ---------- 紀錄 ----------

export async function appendLog(record) {
  await sheets().spreadsheets.values.append({
    spreadsheetId: sid(),
    range: `${q(LOG_SHEET)}!A:O`,
    valueInputOption: 'RAW', // RAW：訊息ID 這種長數字才不會被轉成科學記號
    insertDataOption: 'INSERT_ROWS',
    requestBody: { values: [toRow(record)] },
  });
}

export async function findLog(messageId) {
  const api = sheets();
  const col = await api.spreadsheets.values.get({ spreadsheetId: sid(), range: `${q(LOG_SHEET)}!B:B` });
  const idx = (col.data.values || []).findIndex((v) => String(v[0]) === String(messageId));
  if (idx < 1) return null; // -1 找不到；0 是標題列
  const row = idx + 1;
  const r = await api.spreadsheets.values.get({ spreadsheetId: sid(), range: `${q(LOG_SHEET)}!A${row}:O${row}` });
  return fromRow(r.data.values?.[0], row);
}

export async function listLogs() {
  const r = await sheets().spreadsheets.values.get({ spreadsheetId: sid(), range: `${q(LOG_SHEET)}!A2:O` });
  return (r.data.values || []).map((row, i) => fromRow(row, i + 2));
}

/** 更新 G~M 欄（狀態～處理時間） */
export async function updateLog(record, patch) {
  const m = { ...record, ...patch };
  const row = record.rowNumber;
  await sheets().spreadsheets.values.update({
    spreadsheetId: sid(),
    range: `${q(LOG_SHEET)}!G${row}:M${row}`,
    valueInputOption: 'RAW',
    requestBody: { values: [[m.status, m.fileName, m.link, m.dateFolder, m.retries, m.error, m.processedAt]] },
  });
  return m;
}

/** 只改狀態欄，不動檔名、連結等其他欄位 */
export async function setStatus(record, status) {
  await writeCell(`G${record.rowNumber}`, status);
  return { ...record, status };
}

/**
 * 標記為已收回。先寫「收回時間」再寫狀態：
 * 備份流程不會寫 O 欄，而且寫完結果後會回頭檢查 O 欄，
 * 所以就算兩邊同時進行，最後狀態一定是「已收回」，檔案連結也不會被蓋掉。
 */
export async function markRecalled(record, recalledAt) {
  await writeCell(`O${record.rowNumber}`, recalledAt);
  return setStatus({ ...record, recalledAt }, STATUS.RECALLED);
}

// ---------- 資料夾 ----------

export async function listFolderRows() {
  const r = await sheets().spreadsheets.values.get({ spreadsheetId: sid(), range: `${q(FOLDER_SHEET)}!A2:B` });
  return (r.data.values || []).map(([date, id]) => ({ date: String(date ?? ''), id: id ?? '' }));
}

export async function appendFolderRow(date, id, createdAt) {
  await sheets().spreadsheets.values.append({
    spreadsheetId: sid(),
    range: `${q(FOLDER_SHEET)}!A:C`,
    valueInputOption: 'RAW',
    insertDataOption: 'INSERT_ROWS',
    requestBody: { values: [[date, id, createdAt]] },
  });
}
