import type { StyleId } from '../../contracts/src/index.js';
import type { Config } from '../../runtime/src/config.js';
import { ProviderError, type ImageProvider, type ProviderResult } from './core.js';
import {
  SeedreamProvider,
  isPosterStyle,
  isSeedreamStyle,
  nearestSize,
  seedreamConfig,
  type SeedreamConfig,
} from './seedream/index.js';

/** Every style generates through Volcengine Ark · Seedream. */
export type AnyGenerationConfig = SeedreamConfig;
export { isSeedreamStyle, isPosterStyle };
export function isSeedreamConfig(config: any): config is SeedreamConfig {
  return config?.provider === 'seedream';
}
export function createGenerationConfig(
  style: StyleId,
  c: Config,
  seed: number,
  size?: { width?: unknown; height?: unknown },
): AnyGenerationConfig {
  return seedreamConfig(style, c, seed, size);
}
/** An explicit new variation adopts the current style; retries keep their saved configuration. */
export function refreshGenerationConfig(
  config: AnyGenerationConfig,
  seed: number,
  size?: { width?: unknown; height?: unknown },
): AnyGenerationConfig {
  // An explicit new variation uses the approved version; a failed-job retry is kept by Jobs.create.
  if (config.style === 'blackboard') {
    const { reference, ...current } = config;
    return { ...current, seed, size: '1728x2304', promptVersion: 'blackboard-v21' };
  }
  if (config.style === 'tile') return { ...config, seed, promptVersion: 'tile-v6' };
  if (config.style === 'gentle-sign')
    return { ...config, seed, size: '1728x2304', reference: 'gentle-sign-stencil', promptVersion: 'gentle-sign-v13' };
  if (config.style === 'comic-angel')
    return { ...config, seed, size: '1728x2304', reference: 'comic-angel-photo', promptVersion: 'comic-angel-v16-5' };
  if (config.style === 'red-masthead')
    return { ...config, seed, size: '1664x2496', reference: 'source-photo', promptVersion: 'red-masthead-v2', outputTreatment: 'red-masthead-source-insets-v1' };
  if (config.style === 'sketch-diary')
    return { ...config, seed, promptVersion: 'sketch-diary-v6-13' };
  if (isPosterStyle(config.style)) return { ...config, seed };
  return { ...config, seed, size: nearestSize(size?.width, size?.height) };
}
export function validGenerationConfig(config: any) {
  return (
    isSeedreamConfig(config) &&
    typeof config.model === 'string' &&
    !!config.model &&
    isSeedreamStyle(config.style)
  );
}
/** Works keep the photo's own shape unless their style is a fixed-format poster. */
export function followsPhoto(config: any) {
  // Saved comic-angel retries retain their original frame; only V16.5 uses the reviewed 3:4 canvas.
  if (config?.style === 'comic-angel') return config.promptVersion !== 'comic-angel-v16-5';
  return !isPosterStyle(config?.style);
}
/** Default worker provider. */
export class RoutingProvider implements ImageProvider {
  private seedream: SeedreamProvider;
  constructor(c: Config) {
    this.seedream = new SeedreamProvider(c);
  }
  generate(referenceUrl: string, config: AnyGenerationConfig) {
    if (!validGenerationConfig(config))
      throw new ProviderError('PROVIDER_PARAMETERS', '创作服务配置需要调整');
    return this.seedream.generate(referenceUrl, config);
  }
  download(result: ProviderResult) {
    return this.seedream.download(result);
  }
}
