import { DateTime, IANAZone } from 'luxon';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
export class AppError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
    public retryable = false,
    public details?: Record<string, unknown>,
  ) {
    super(message);
  }
}
export const id = () => crypto.randomUUID();
export const secret = () => randomBytes(32).toString('base64url');
export const hash = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
export function requestHash(input: unknown) {
  return hash(JSON.stringify(input));
}
export function sign(value: unknown, key: string) {
  const body = Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${body}.${createHmac('sha256', key).update(body).digest('base64url')}`;
}
export function verify<T>(token: string, key: string): T {
  const [body, sig] = token.split('.');
  if (!body || !sig) throw new AppError('INVALID_SIGNATURE', '链接无效', 403);
  const expected = createHmac('sha256', key).update(body).digest();
  const actual = Buffer.from(sig, 'base64url');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
    throw new AppError('INVALID_SIGNATURE', '链接无效', 403);
  try {
    return JSON.parse(Buffer.from(body, 'base64url').toString());
  } catch {
    throw new AppError('INVALID_SIGNATURE', '链接无效', 403);
  }
}
export function zone(input: unknown): string {
  if (typeof input !== 'string' || !IANAZone.isValidZone(input))
    throw new AppError('TIMEZONE_INVALID', '请选择有效的作品显示时区');
  return input;
}
export function interval(value: string, tz: string, kind: 'day' | 'month') {
  zone(tz);
  const pattern = kind === 'day' ? /^\d{4}-\d{2}-\d{2}$/ : /^\d{4}-\d{2}$/;
  if (!pattern.test(value)) throw new AppError('INVALID_INPUT', '日期格式不正确');
  const start = DateTime.fromISO(kind === 'month' ? value + '-01' : value, { zone: tz });
  if (!start.isValid || start.toFormat(kind === 'month' ? 'yyyy-MM' : 'yyyy-MM-dd') !== value)
    throw new AppError('INVALID_INPUT', '日期不存在');
  return {
    start: start.toUTC().toISO()!,
    end: start
      .plus(kind === 'month' ? { months: 1 } : { days: 1 })
      .toUTC()
      .toISO()!,
  };
}
export function dateLabels(date: string, tz: string, now = new Date()) {
  const d = DateTime.fromISO(date, { zone: tz }),
    today = DateTime.fromJSDate(now, { zone: tz });
  const relativeLabel =
    date === today.toISODate() ? '今天' : date === today.minus({ days: 1 }).toISODate() ? '昨天' : '';
  return {
    relativeLabel,
    dateLabel: d.toFormat('M月d日'),
    weekdayLabel: ['周一', '周二', '周三', '周四', '周五', '周六', '周日'][d.weekday - 1],
  };
}
