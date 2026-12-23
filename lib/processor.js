import { env } from './config.js';
import { getContent, getTranscodingStatus } from './line.js';
import { uploadStream } from './drive.js';
import { getDateFolder } from './folders.js';
import { STATUS, ensureSheets, findLog, listLogs, setStatus, updateLog } from './sheet.js';
import { dateStr, dateTimeStr, timeCompact } from './time.js';

const EXT = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/heic': '.heic',
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'audio/m4a': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/mp4': '.m4a',
  'audio/aac': '.aac',
  'audio/mpeg': '.mp3',
};

const clean = (s) => String(s || '').replace(/[\\/:*?"<>|\r\n]+/g, '_').trim();

/** 例：140322_王老師_image_a1b2c3.jpg ；檔案類訊息保留原檔名 */
function buildFileName(rec, mimeType) {
  const prefix = `${timeCompact(rec.timestamp)}_${clean(rec.userName) || '未知'}`;
  if (rec.type === 'file' && rec.fileName) return `${prefix}_${clean(rec.fileName)}`;
  const ext = EXT[mimeType] || '';
  return `${prefix}_${rec.type}_${String(rec.messageId).slice(-6)}${ext}`;
}

/** 寫入處理結果；若處理期間訊息被收回，狀態改為「已收回」（已上傳的檔案與連結保留） */
async function saveResult(rec, patch) {
  const saved = await updateLog(rec, patch);
  try {
    const latest = await findLog(rec.messageId);
    if (latest?.recalledAt) return await setStatus(latest, STATUS.RECALLED);
  } catch (e) {
    // 結果已經寫入，這裡出錯不能當成處理失敗，否則會重複上傳
    console.warn('檢查收回狀態失敗', rec.messageId, e.message);
  }
  return saved;
}

/** 檔案太大：標記為「略過」，之後的補處理也不會再重試 */
function skipTooLarge(rec, bytes) {
  const limitMb = Math.round(env.maxFileBytes / 1048576);
  const sizeText = bytes ? `（${Math.round(bytes / 1048576)}MB）` : '';
  return saveResult(rec, {
    status: STATUS.SKIPPED,
    error: `檔案超過大小上限 ${limitMb}MB${sizeText}，未備份`,
    processedAt: dateTimeStr(),
  });
}

/** 處理單一則訊息：下載 → 上傳 → 更新紀錄。不會丟出例外。 */
export async function processRecord(rec) {
  if (!rec || rec.recalledAt) return rec; // 已收回的不下載
  if ([STATUS.DONE, STATUS.SKIPPED, STATUS.RECALLED].includes(rec.status)) return rec;
  try {
    if (rec.type === 'video' || rec.type === 'audio') {
      const st = await getTranscodingStatus(rec.messageId);
      if (st === 'processing') {
        return await saveResult(rec, { status: STATUS.TRANSCODING, processedAt: dateTimeStr() });
      }
      if (st === 'failed') throw new Error('LINE 端轉檔失敗');
    }

    const res = await getContent(rec.messageId);
    const mimeType = (res.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim();
    const maxBytes = env.maxFileBytes;

    // LINE 有告知檔案大小時，超過上限就直接略過，不下載
    const length = Number(res.headers.get('content-length')) || 0;
    if (length > maxBytes) {
      await res.body?.cancel().catch(() => {});
      return await skipTooLarge(rec, length);
    }

    const dateFolder = dateStr(rec.timestamp || Date.now());
    const parentId = await getDateFolder(dateFolder);
    const name = buildFileName(rec, mimeType);

    // 沒告知大小時，邊傳邊計算，超過上限就中斷
    const state = {};
    let file;
    try {
      file = await uploadStream({ name, mimeType, parentId, webStream: res.body, maxBytes, state });
    } catch (e) {
      if (state.exceeded) return await skipTooLarge(rec);
      throw e;
    }

    return await saveResult(rec, {
      status: STATUS.DONE,
      fileName: name,
      link: file.webViewLink || `https://drive.google.com/file/d/${file.id}/view`,
      dateFolder,
      error: '',
      processedAt: dateTimeStr(),
    });
  } catch (e) {
    console.error('處理失敗', rec.messageId, e);
    try {
      return await saveResult(rec, {
        status: STATUS.FAILED,
        retries: rec.retries + 1,
        error: String(e?.message || e).slice(0, 500),
        processedAt: dateTimeStr(),
      });
    } catch (e2) {
      console.error('寫入失敗狀態也失敗', e2);
      return rec;
    }
  }
}

/** 依訊息 ID 逐一處理（webhook 延遲後呼叫） */
export async function processMessageIds(ids, deadline) {
  await ensureSheets();
  for (const id of ids) {
    if (Date.now() > deadline) {
      console.warn('時間不夠，剩下的交給補處理排程');
      break;
    }
    await processRecord(await findLog(id));
  }
}

/**
 * 補處理：把「待處理／等待轉檔／失敗（未超過重試上限）」的紀錄再跑一次。
 * minAgeMs：只處理收到超過這段時間的訊息，避免和正在等待中的 webhook 重複處理。
 */
export async function processPending({ minAgeMs = 5 * 60 * 1000, deadline }) {
  await ensureSheets();
  const now = Date.now();
  const todo = (await listLogs()).filter(
    (r) =>
      r.messageId &&
      !r.recalledAt &&
      (r.status === STATUS.PENDING ||
        r.status === STATUS.TRANSCODING ||
        (r.status === STATUS.FAILED && r.retries < env.maxRetries)) &&
      now - r.timestamp >= minAgeMs,
  );

  const result = { total: todo.length, done: 0, failed: 0, skipped: 0, recalled: 0 };
  for (const rec of todo) {
    if (Date.now() > deadline) {
      result.skipped++;
      continue;
    }
    // 重新讀取，避免處理到排隊期間才被收回的訊息
    const after = await processRecord(await findLog(rec.messageId));
    if (!after || after.status === STATUS.RECALLED) result.recalled++;
    else if (after.status === STATUS.DONE) result.done++;
    else result.failed++;
  }
  return result;
}
