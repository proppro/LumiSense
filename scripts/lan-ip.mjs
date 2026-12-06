import { networkInterfaces } from 'node:os';

export function isLoopbackUrl(url) {
  try {
    return ['127.0.0.1', 'localhost', '::1'].includes(new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase());
  } catch {
    return false;
  }
}

function isPrivateIpv4(address) {
  if (!/^(?:\d{1,3}\.){3}\d{1,3}$/.test(address)) return false;
  const octets = address.split('.').map(Number);
  if (octets.some((n) => n > 255)) return false;
  const [a, b] = octets;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

export function detectLanIpv4(interfaces = networkInterfaces()) {
  const candidates = [];
  for (const [name, entries] of Object.entries(interfaces)) {
    const virtual = /vmware|vmnet|virtualbox|vbox|vethernet|hyper-v|wsl|docker|bridge|tailscale|zerotier|utun|tun\d|tap\d|loopback|npcap|vpn/i.test(name);
    const physical = /wi-?fi|wlan|en0|eth|ethernet|以太网|无线/i.test(name);
    for (const { address, family, internal } of entries ?? []) {
      if ((family !== 'IPv4' && family !== 4) || internal || !isPrivateIpv4(address)) continue;
      const subnet = address.startsWith('192.168.') ? 6 : address.startsWith('10.') ? 4 : 2;
      candidates.push({ address, score: (virtual ? -100 : 0) + (physical ? 20 : 0) + subnet });
    }
  }
  candidates.sort((a, b) => b.score - a.score || a.address.localeCompare(b.address));
  return candidates[0]?.address ?? '';
}

export function planLanEnv(env = process.env, interfaces = networkInterfaces()) {
  if (env.APP_ENV === 'production') throw new Error('LAN debugging is disabled in production.');
  const port = Number(env.API_PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('API_PORT must be an integer between 1 and 65535.');
  const explicit = (value) => (value && !isLoopbackUrl(value) ? value : '');
  const publicBase = explicit(env.PUBLIC_BASE_URL);
  const miniBase = explicit(env.MINI_API_BASE_URL);
  const lan = publicBase && miniBase ? '' : detectLanIpv4(interfaces);
  if ((!publicBase || !miniBase) && !lan) {
    throw new Error('No private LAN IPv4 address detected. Connect to Wi-Fi/Ethernet or set PUBLIC_BASE_URL and MINI_API_BASE_URL explicitly.');
  }
  const detected = lan ? `http://${lan}:${port}` : '';
  return {
    API_HOST: env.API_HOST?.trim() || '0.0.0.0',
    PUBLIC_BASE_URL: publicBase || detected,
    MINI_API_BASE_URL: miniBase || detected,
  };
}
