// 補處理：GET /api/process
// - Vercel Cron 每天自動呼叫（帶 Authorization: Bearer CRON_SECRET）
// - 也可以手動在瀏覽器開 /api/process?key=CRON_SECRET
import { env } from '../lib/config.js';
import { processPending } from '../lib/processor.js';

export async function GET(request) {
  const startedAt = Date.now();
  const secret = env.cronSecret;
  const url = new URL(request.url);
  const given =
    request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || url.searchParams.get('key') || '';

  if (!secret || given !== secret) {
    return new Response('Unauthorized', { status: 401 });
  }

  const result = await processPending({ deadline: startedAt + 270 * 1000 });
  return Response.json(result);
}
