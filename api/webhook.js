// LINE Webhook：POST /api/webhook
import { waitUntil } from '@vercel/functions';
import { env } from '../lib/config.js';
import { getSenderName, leaveChat, replyText, verifySignature } from '../lib/line.js';
import { STATUS, appendLog, ensureSheets, findLog, markRecalled } from '../lib/sheet.js';
import { processMessageIds } from '../lib/processor.js';
import { dateTimeStr, sleep } from '../lib/time.js';

// 函式最長 300 秒，留 30 秒緩衝
const BUDGET_MS = 270 * 1000;

const chatIdOf = (source) => source.groupId || source.roomId || '';

// 預設拒絕：只有名單內的群組才備份；名單沒填 = 全部不備份
function isAllowed(source) {
  if (source.type === 'user') return env.allowDirectChat;
  return env.allowedGroupIds.includes(chatIdOf(source));
}

// 名單有設定、但這個群組不在名單內 → 自動退出
// （名單沒填時是設定模式，不退出，讓你能用「群組ID」查詢 ID）
function shouldLeave(source) {
  const allow = env.allowedGroupIds;
  return source.type !== 'user' && allow.length > 0 && !allow.includes(chatIdOf(source));
}

// 傳送者收回訊息：只在試算表標記，不刪除已備份的檔案
async function handleUnsend(ev) {
  const id = ev.unsend.messageId;
  await ensureSheets();
  let rec = await findLog(id);
  if (!rec) {
    // 可能剛傳就收回，紀錄還沒寫完，稍等再查一次；仍找不到就是文字等沒有備份的訊息
    await sleep(5000);
    rec = await findLog(id);
  }
  if (rec && !rec.recalledAt) await markRecalled(rec, dateTimeStr(ev.timestamp));
}

async function handleEvents(events, startedAt) {
  const ids = [];
  try {
    for (const ev of events) {
      const source = ev.source || {};

      if ((ev.type === 'join' || ev.type === 'message') && shouldLeave(source)) {
        console.warn('未授權的群組，自動退出', chatIdOf(source));
        if (ev.replyToken) {
          // 附上 ID，日後若要授權這個群組，把 ID 加進 ALLOWED_GROUP_IDS 即可
          await replyText(ev.replyToken, `此群組未授權使用備份功能，機器人將自動離開。\n群組 ID：${chatIdOf(source)}`)
            .catch(() => {});
        }
        await leaveChat(source).catch((e) => console.error(e.message));
        continue;
      }

      if (ev.type === 'unsend') {
        // 單獨處理錯誤，避免影響同一批的其他照片
        if (isAllowed(source)) await handleUnsend(ev).catch((e) => console.error('標記收回失敗', e));
        continue;
      }

      if (ev.type !== 'message') continue;
      const { message } = ev;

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

      // 第一次用到試算表時才建立分頁（退出群組、回覆 ID 不需要碰 Google）
      await ensureSheets();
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
