// 統一讀取 Vercel 環境變數

function required(name) {
  const v = process.env[name];
  if (!v) throw new Error(`缺少環境變數 ${name}`);
  return v;
}

function list(name, fallback = '') {
  return (process.env[name] ?? fallback)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export const env = {
  get lineSecret() { return required('LINE_CHANNEL_SECRET'); },
  get lineToken() { return required('LINE_CHANNEL_ACCESS_TOKEN'); },
  get googleClientId() { return required('GOOGLE_CLIENT_ID'); },
  get googleClientSecret() { return required('GOOGLE_CLIENT_SECRET'); },
  get googleRefreshToken() { return required('GOOGLE_REFRESH_TOKEN'); },
  get driveRootFolderId() { return required('DRIVE_ROOT_FOLDER_ID'); },
  get sheetId() { return required('SHEET_ID'); },

  // 允許備份的群組 ID（逗號分隔）。留空 = 所有群組都備份
  get allowedGroupIds() { return list('ALLOWED_GROUP_IDS'); },
  // 是否也備份 1 對 1 私訊（測試用）
  get allowDirectChat() { return process.env.ALLOW_DIRECT_CHAT === 'true'; },
  // 要備份的訊息類型：image, video, audio, file
  get saveTypes() { return list('SAVE_TYPES', 'image,video,audio'); },
  // 收到訊息後等幾秒再下載（預設 90 秒）
  get delaySeconds() { return Number(process.env.PROCESS_DELAY_SECONDS ?? 90); },
  get timezone() { return process.env.TIMEZONE || 'Asia/Taipei'; },
  get cronSecret() { return process.env.CRON_SECRET || ''; },
  get maxRetries() { return Number(process.env.MAX_RETRIES ?? 5); },
};
