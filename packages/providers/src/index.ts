import type { StyleId } from '../../contracts/src/index.js';
import type { Config } from '../../runtime/src/config.js';
import { ProviderError, type ImageProvider, type ProviderResult } from './core.js';
import {
  SeedreamProvider,
  isPosterStyle,
  isSeedreamStyle,
  SEEDREAM_STYLES,
  seedreamConfig,
  type SeedreamConfig,
} from './seedream/index.js';

/** Every style generates through Volcengine Ark · Seedream. */
export type AnyGenerationConfig = SeedreamConfig;
export { isSeedreamStyle, isPosterStyle };
export { styleVersion, styleSupportedRatios } from './seedream/index.js';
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
  model = config.model,
): AnyGenerationConfig {
  return {
    ...seedreamConfig(config.style, { seedreamModel: model }, seed, size),
    response_format: config.response_format,
    watermark: config.watermark,
  };
}
export function isCurrentGenerationConfig(config: AnyGenerationConfig) {
  if (!isSeedreamStyle(config.style)) return false;
  const spec = SEEDREAM_STYLES[config.style];
  return config.promptVersion === spec.promptVersion &&
    config.reference === spec.reference && config.outputTreatment === spec.outputTreatment;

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
