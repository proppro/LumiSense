import { describe, expect, it, vi } from 'vitest';
import { detectLanIpv4, isLoopbackUrl, planLanEnv } from '../scripts/lan-ip.mjs';
import { miniHarness } from './helpers/mini';

const ipv4 = (address: string, internal = false) => ({ address, family: 'IPv4', internal });
const wifi = { WLAN: [ipv4('192.168.10.25')] };
const unsuitable = {
  Loopback: [ipv4('127.0.0.1', true)],
  Ethernet: [ipv4('169.254.1.2'), ipv4('192.168.999.2')],
};

describe('LAN device debugging', () => {
  it('recognizes loopback URLs without treating LAN or hosted URLs as loopback', () => {
    for (const url of ['http://127.0.0.1:3000', 'http://localhost:3000', 'http://[::1]:3000']) {
      expect(isLoopbackUrl(url)).toBe(true);
    }
    for (const url of ['http://192.168.10.25:3000', 'https://api.example.invalid', 'not a URL']) {
      expect(isLoopbackUrl(url)).toBe(false);
    }
  });

  it('prefers physical Wi-Fi over virtual adapters and ignores unsuitable addresses', () => {
    expect(detectLanIpv4({
      ...unsuitable,
      'VMware Network Adapter VMnet8': [ipv4('192.168.226.1')],
      'vEthernet (WSL)': [{ ...ipv4('172.24.0.1'), family: 4 }],
      ...wifi,
    })).toBe('192.168.10.25');
    expect(detectLanIpv4(unsuitable)).toBe('');
  });

  it('uses matching detected LAN origins for the API and Mini Program', () => {
    expect(planLanEnv({ APP_ENV: 'development', PUBLIC_BASE_URL: 'http://localhost:3000' }, wifi)).toEqual({
      API_HOST: '0.0.0.0',
      PUBLIC_BASE_URL: 'http://192.168.10.25:3000',
      MINI_API_BASE_URL: 'http://192.168.10.25:3000',
    });
    expect(planLanEnv({ API_PORT: '4000' }, wifi).MINI_API_BASE_URL).toBe('http://192.168.10.25:4000');
  });

  it('preserves explicit addresses without a detected adapter', () => {
    const config = {
      API_HOST: '127.0.0.1',
      PUBLIC_BASE_URL: 'https://api.example.invalid',
      MINI_API_BASE_URL: 'https://api.example.invalid',
    };
    expect(planLanEnv(config, {})).toEqual(config);
  });

  it('rejects production, missing LAN addresses, and invalid ports', () => {
    expect(() => planLanEnv({ APP_ENV: 'production' }, wifi)).toThrow('disabled in production');
    expect(() => planLanEnv({}, unsuitable)).toThrow('No private LAN IPv4');
    expect(() => planLanEnv({ API_PORT: '65536' }, wifi)).toThrow('API_PORT');
  });

  it.each([
    { platform: 'ios', apiBase: 'http://127.0.0.1:3000', calls: 1 },
    { platform: 'devtools', apiBase: 'http://127.0.0.1:3000', calls: 0 },
    { platform: 'ios', apiBase: 'https://api.example.invalid', calls: 0 },
  ])('warns $calls time(s) for $platform at $apiBase', async ({ platform, apiBase, calls }) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const call = vi.fn((o) => o.success({ statusCode: 200, data: { data: {} } }));
    const { load } = miniHarness({ apiBase, wx: { getDeviceInfo: () => ({ platform }), request: call } });
    try {
      const { request } = load('services/client.ts');
      await request('/api/v1/styles', 'GET', undefined, undefined, false);
      await request('/api/v1/styles', 'GET', undefined, undefined, false);
      expect(warn).toHaveBeenCalledTimes(calls);
      expect(call).toHaveBeenCalledTimes(2);
      expect(call).toHaveBeenCalledWith(expect.objectContaining({ url: apiBase + '/api/v1/styles' }));
    } finally {
      warn.mockRestore();
    }
  });
});
