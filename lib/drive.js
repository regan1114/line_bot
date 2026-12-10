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

/** 以串流方式上傳，不把整個檔案載入記憶體 */
export async function uploadStream({ name, mimeType, parentId, webStream }) {
  const res = await drive().files.create({
    requestBody: { name, parents: [parentId] },
    media: { mimeType, body: Readable.fromWeb(webStream) },
    fields: 'id,webViewLink',
    supportsAllDrives: true,
  });
  return res.data;
}
