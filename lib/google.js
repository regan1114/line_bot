import { auth, drive as driveApi } from '@googleapis/drive';
import { sheets as sheetsApi } from '@googleapis/sheets';
import { env } from './config.js';

let client;
function getAuth() {
  if (!client) {
    client = new auth.OAuth2(env.googleClientId, env.googleClientSecret);
    client.setCredentials({ refresh_token: env.googleRefreshToken });
  }
  return client;
}

export const drive = () => driveApi({ version: 'v3', auth: getAuth() });
export const sheets = () => sheetsApi({ version: 'v4', auth: getAuth() });
