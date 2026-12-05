import { describe, it, expect } from 'vitest';
import { interval, dateLabels, sign, verify, zone } from '../packages/domain/src/index.js';
import { backCardCount } from '../packages/contracts/src/index.js';
import { encryptLocator, decryptLocator } from '../packages/providers/src/core.js';
import { loadConfig } from '../packages/runtime/src/config.js';
describe('calendar and display rules', () => {
  it('limits decorative back cards independently of accurate counts', () =>
    expect([1, 2, 3, 10].map(backCardCount)).toEqual([0, 1, 2, 2]));
  it('uses the local month boundary in UTC', () =>
    expect(interval('2026-10', 'Asia/Shanghai', 'month')).toEqual({
      start: '2026-09-30T16:00:00.000Z',
      end: '2026-10-31T16:00:00.000Z',
    }));
  it('handles a 23-hour DST calendar day', () => {
    const r = interval('2026-03-08', 'America/New_York', 'day');
    expect(new Date(r.end).getTime() - new Date(r.start).getTime()).toBe(23 * 3600000);
  });
  it('rejects nonexistent dates and invalid zones', () => {
    expect(() => interval('2026-02-31', 'Asia/Shanghai', 'day')).toThrow();
    expect(() => zone('GMT+8')).toThrow();
  });
  it('labels yesterday by calendar date across midnight', () =>
    expect(dateLabels('2026-10-11', 'Asia/Shanghai', new Date('2026-10-11T16:01:00Z')).relativeLabel).toBe(
      '昨天',
    ));
  it('validates signed payloads and tampering', () => {
    const token = sign({ a: 1 }, 'key');
    expect(verify(token, 'key')).toEqual({ a: 1 });
    expect(() => verify(token + 'x', 'key')).toThrow();
  });
});
describe('provider plumbing', () => {
  it('encrypts result locators and detects modification', () => {
    const e = encryptLocator('https://private-url', 'secret');
    expect(e).not.toContain('https');
    expect(decryptLocator(e, 'secret')).toBe('https://private-url');
    expect(() => decryptLocator(e, 'wrong')).toThrow();
  });
  it('forbids development settings in production', () =>
    expect(() => loadConfig({ env: 'production', devAuth: true })).toThrow());
});
