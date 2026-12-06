type Interfaces = Record<string, { address: string; family: string | number; internal: boolean }[] | undefined>;
export function isLoopbackUrl(url: string): boolean;
export function detectLanIpv4(interfaces?: Interfaces): string;
export function planLanEnv(env?: NodeJS.ProcessEnv, interfaces?: Interfaces): {
  API_HOST: string;
  PUBLIC_BASE_URL: string;
  MINI_API_BASE_URL: string;
};
