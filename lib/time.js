import { env } from './config.js';

function parts(ts) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: env.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const o = {};
  for (const p of fmt.formatToParts(new Date(ts))) o[p.type] = p.value;
  return o;
}

/** 2026-12-09 */
export function dateStr(ts = Date.now()) {
  const p = parts(ts);
  return `${p.year}-${p.month}-${p.day}`;
}

/** 2026-12-09 14:03:22 */
export function dateTimeStr(ts = Date.now()) {
  const p = parts(ts);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

/** 140322 */
export function timeCompact(ts = Date.now()) {
  const p = parts(ts);
  return `${p.hour}${p.minute}${p.second}`;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
