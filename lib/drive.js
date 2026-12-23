import { Readable } from 'node:stream';
import { drive } from './google.js';

export async function createFolder(name, parentId) {
  const res = await drive().files.create({
    requestBody: { name, parents: [parentId], mimeType: 'application/vnd.google-apps.folder' },
    fields: 'id',
    supportsAllDrives: true,
  });
  return res.data.id;
}

export async function deleteFile(id) {
  await drive().files.delete({ fileId: id, supportsAllDrives: true });
}

/**
 * 計算串流位元組數，超過 maxBytes 就中斷。
 * 中斷時 state.exceeded = true，上傳會失敗，Drive 不會留下不完整的檔案。
 */
export function limitStream(webStream, maxBytes, state = {}) {
  let total = 0;
  return webStream.pipeThrough(
    new TransformStream({
      transform(chunk, controller) {
        total += chunk.byteLength;
        if (total > maxBytes) {
          state.exceeded = true;
          controller.error(new Error(`檔案超過大小上限 ${Math.round(maxBytes / 1048576)}MB`));
          return;
        }
        controller.enqueue(chunk);
      },
    }),
  );
}

/** 以串流方式上傳，不把整個檔案載入記憶體 */
export async function uploadStream({ name, mimeType, parentId, webStream, maxBytes, state }) {
  const body = maxBytes ? limitStream(webStream, maxBytes, state) : webStream;
  const res = await drive().files.create({
    requestBody: { name, parents: [parentId] },
    media: { mimeType, body: Readable.fromWeb(body) },
    fields: 'id,webViewLink',
    supportsAllDrives: true,
  });
  return res.data;
}
