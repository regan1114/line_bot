import crypto from 'node:crypto';
import { env } from './config.js';

const API = 'https://api.line.me';
const DATA = 'https://api-data.line.me';

export function verifySignature(rawBody, signature) {
  if (!signature) return false;
  const expected = crypto.createHmac('sha256', env.lineSecret).update(rawBody).digest();
  const given = Buffer.from(signature, 'base64');
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

function lineFetch(url, init = {}) {
  return fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${env.lineToken}`, ...(init.headers || {}) },
  });
}

/** 取得傳送者顯示名稱，失敗回傳空字串 */
export async function getSenderName(source) {
  if (!source?.userId) return '';
  let path;
  if (source.type === 'group') path = `/v2/bot/group/${source.groupId}/member/${source.userId}`;
  else if (source.type === 'room') path = `/v2/bot/room/${source.roomId}/member/${source.userId}`;
  else path = `/v2/bot/profile/${source.userId}`;
  try {
    const r = await lineFetch(API + path);
    if (!r.ok) return '';
    return (await r.json()).displayName || '';
  } catch {
    return '';
  }
}

/** 影片／音訊轉檔狀態：processing | succeeded | failed */
export async function getTranscodingStatus(messageId) {
  const r = await lineFetch(`${DATA}/v2/bot/message/${messageId}/content/transcoding`);
  if (!r.ok) throw new Error(`查詢轉檔狀態失敗 HTTP ${r.status}`);
  return (await r.json()).status;
}

/** 下載訊息內容，回傳 fetch Response（body 為串流） */
export async function getContent(messageId) {
  const r = await lineFetch(`${DATA}/v2/bot/message/${messageId}/content`);
  if (!r.ok) {
    const hint = r.status === 404 ? '（檔案可能已過期被 LINE 刪除）' : '';
    throw new Error(`LINE 下載失敗 HTTP ${r.status}${hint}`);
  }
  return r;
}

/** 讓機器人退出群組或多人聊天室 */
export async function leaveChat(source) {
  const path = source.type === 'group'
    ? `/v2/bot/group/${source.groupId}/leave`
    : source.type === 'room'
      ? `/v2/bot/room/${source.roomId}/leave`
      : null;
  if (!path) return;
  const r = await lineFetch(API + path, { method: 'POST' });
  if (!r.ok) throw new Error(`退出群組失敗 HTTP ${r.status}`);
}

export async function replyText(replyToken, text) {
  await lineFetch(`${API}/v2/bot/message/reply`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ replyToken, messages: [{ type: 'text', text }] }),
  });
}
