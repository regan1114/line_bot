// 在自己電腦執行一次，取得 Google refresh token
// 用法：先在 .env 填好 GOOGLE_CLIENT_ID、GOOGLE_CLIENT_SECRET，再執行 npm run token
import http from 'node:http';
import { exec } from 'node:child_process';
import { auth } from '@googleapis/drive';

const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET } = process.env;
if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) {
  console.error('請先在 .env 填入 GOOGLE_CLIENT_ID 與 GOOGLE_CLIENT_SECRET');
  process.exit(1);
}

const PORT = 53682;
const REDIRECT = `http://127.0.0.1:${PORT}/oauth2callback`;
const client = new auth.OAuth2(GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, REDIRECT);

const url = client.generateAuthUrl({
  access_type: 'offline',
  prompt: 'consent', // 確保一定會拿到 refresh token
  scope: [
    'https://www.googleapis.com/auth/drive',
    'https://www.googleapis.com/auth/spreadsheets',
  ],
});

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, REDIRECT);
  if (u.pathname !== '/oauth2callback') return res.end();
  const code = u.searchParams.get('code');
  if (!code) {
    res.end('授權失敗：' + (u.searchParams.get('error') || '沒有 code'));
    return;
  }
  try {
    const { tokens } = await client.getToken(code);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<h2>授權完成，可以關閉這個分頁，回到終端機。</h2>');
    console.log('\n===== 請把下面這行加到 Vercel 環境變數 =====\n');
    console.log(`GOOGLE_REFRESH_TOKEN=${tokens.refresh_token}`);
    console.log('\n（這個值等同你的 Google 帳號存取權，請勿外流）\n');
  } catch (e) {
    res.end('換取 token 失敗：' + e.message);
    console.error(e);
  } finally {
    server.close();
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('請在瀏覽器開啟以下網址並登入 Google 帳號授權：\n');
  console.log(url + '\n');
  exec(`${process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start ""' : 'xdg-open'} "${url}"`);
});
