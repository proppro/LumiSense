import { describe, it, expect } from 'vitest';
import { privateBaseUrl } from '../packages/runtime/src/assets.js';

describe('provider reference URL', () => {
  it('treats loopback and LAN base URLs as unreachable for the image provider', () => {
    for (const url of ['http://127.0.0.1:3000', 'http://localhost:3000', 'http://192.168.1.8:3000', 'http://10.0.0.2', 'http://[::1]:3000'])
      expect(privateBaseUrl(url)).toBe(true);
  });
  it('keeps public base URLs as signed links', () => {
    for (const url of ['https://api.example.invalid', 'https://8.8.8.8']) expect(privateBaseUrl(url)).toBe(false);
  });
});
