import { sheets } from './google.js';
import { env } from './config.js';

export const LOG_SHEET = '紀錄';
export const FOLDER_SHEET = '資料夾';

export const STATUS = {
  PENDING: '待處理',
  TRANSCODING: '等待轉檔',
  DONE: '完成',
  FAILED: '失敗',
};

// 「紀錄」分頁欄位（A~N）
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
    range: `${q(LOG_SHEET)}!A:N`,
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
  const r = await api.spreadsheets.values.get({ spreadsheetId: sid(), range: `${q(LOG_SHEET)}!A${row}:N${row}` });
  return fromRow(r.data.values?.[0], row);
}

export async function listLogs() {
  const r = await sheets().spreadsheets.values.get({ spreadsheetId: sid(), range: `${q(LOG_SHEET)}!A2:N` });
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
