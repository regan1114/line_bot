// LINE Webhook：POST /api/webhook
import { waitUntil } from '@vercel/functions';
import { env } from '../lib/config.js';
import { getSenderName, replyText, verifySignature } from '../lib/line.js';
import { STATUS, appendLog, ensureSheets, findLog } from '../lib/sheet.js';
import { processMessageIds } from '../lib/processor.js';
import { dateTimeStr, sleep } from '../lib/time.js';

// 函式最長 300 秒，留 30 秒緩衝
const BUDGET_MS = 270 * 1000;

function isAllowed(source) {
  if (source.type === 'user') return env.allowDirectChat;
  const chatId = source.groupId || source.roomId;
  const allow = env.allowedGroupIds;
  return allow.length === 0 || allow.includes(chatId);
}

async function handleEvents(events, startedAt) {
  const ids = [];
  try {
    await ensureSheets();
    for (const ev of events) {
      if (ev.type !== 'message') continue;
      const { message, source } = ev;

      // 在群組輸入「群組ID」或 /groupid，機器人回覆該群組的 ID（設定 ALLOWED_GROUP_IDS 用）
      if (message.type === 'text' && /^(\/groupid|群組ID)$/i.test(message.text.trim())) {
        const id = source.groupId || source.roomId || source.userId;
        await replyText(ev.replyToken, `此聊天室 ID：\n${id}`);
        continue;
      }

      if (!env.saveTypes.includes(message.type)) continue;
      if (!isAllowed(source)) continue;
      // 影片/圖片若由外部網址提供（非 LINE 伺服器），無法用 content API 下載
      if (message.contentProvider && message.contentProvider.type !== 'line') continue;

      // LINE 重送的事件，已經記錄過就略過
      if (await findLog(message.id)) continue;

      await appendLog({
        receivedAt: dateTimeStr(ev.timestamp),
        messageId: message.id,
        type: message.type,
        userId: source.userId || '',
        userName: await getSenderName(source),
        chatId: source.groupId || source.roomId || source.userId || '',
        status: STATUS.PENDING,
        fileName: message.fileName || '',
        retries: 0,
        timestamp: ev.timestamp,
      });
      ids.push(message.id);
    }

    if (!ids.length) return;

    // 先等一段時間，讓 LINE 把影片轉檔完成再下載
    await sleep(env.delaySeconds * 1000);
    await processMessageIds(ids, startedAt + BUDGET_MS);
  } catch (e) {
    console.error('webhook 背景處理錯誤', e);
  }
}

export async function POST(request) {
  const startedAt = Date.now();
  const raw = await request.text();

  if (!verifySignature(raw, request.headers.get('x-line-signature'))) {
    return new Response('Invalid signature', { status: 401 });
  }

  const events = JSON.parse(raw || '{}').events || [];
  // LINE 要求快速回應 200；真正的工作放到背景
  if (events.length) waitUntil(handleEvents(events, startedAt));
  return new Response('OK');
}

export function GET() {
  return new Response('LINE webhook is running');
}
