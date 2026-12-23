// 補處理：GET /api/process
// - Vercel Cron 每天自動呼叫（自動帶 Authorization: Bearer CRON_SECRET）
// - 手動執行：curl -H "Authorization: Bearer <CRON_SECRET>" https://你的網址/api/process
//   只接受標頭，不接受網址參數，避免密碼留在瀏覽器紀錄或伺服器日誌
import crypto from 'node:crypto';
import { env } from '../lib/config.js';
import { processPending } from '../lib/processor.js';

// 先各自雜湊成同樣長度，再用固定時間比對，避免被逐字猜出密碼
function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export async function GET(request) {
  const startedAt = Date.now();
  const secret = env.cronSecret;
  const auth = request.headers.get('authorization') || '';
  const given = auth.replace(/^Bearer\s+/i, '');

  if (!secret || !auth || !safeEqual(given, secret)) {
    return new Response('Unauthorized', { status: 401 });
  }

  const result = await processPending({ deadline: startedAt + 270 * 1000 });
  return Response.json(result);
}
