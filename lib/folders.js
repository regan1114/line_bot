import { env } from './config.js';
import { createFolder, deleteFile } from './drive.js';
import { appendFolderRow, listFolderRows } from './sheet.js';
import { dateTimeStr } from './time.js';

const cache = new Map();

/**
 * 取得某日期的 Drive 資料夾 ID。
 * 1. 先查 Sheet「資料夾」分頁有沒有這天
 * 2. 沒有就在 Drive 建一個，寫進 Sheet
 * 3. 再讀一次 Sheet，以「最早寫入的那一列」為準。
 *    如果多張照片同時進來、各自建了資料夾，晚到的會把自己剛建的空資料夾刪掉，
 *    最後大家都放進同一個資料夾。
 */
export async function getDateFolder(date) {
  if (cache.has(date)) return cache.get(date);

  const firstFor = (rows) => rows.find((r) => r.date === date && r.id)?.id;
  let id = firstFor(await listFolderRows());

  if (!id) {
    const created = await createFolder(date, env.driveRootFolderId);
    await appendFolderRow(date, created, dateTimeStr());
    id = firstFor(await listFolderRows());
    if (id !== created) {
      await deleteFile(created).catch((e) => console.warn('刪除重複資料夾失敗', e.message));
    }
  }

  cache.set(date, id);
  return id;
}
