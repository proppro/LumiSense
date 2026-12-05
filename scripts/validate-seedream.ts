import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { STYLE_IDS, type StyleId } from '../packages/contracts/src/index.js';
import { loadConfig } from '../packages/runtime/src/config.js';
import { SeedreamProvider, seedreamConfig } from '../packages/providers/src/seedream/index.js';
import { normalizePhoto, prepareProviderReference, finishPainting } from '../packages/image-pipeline/src/index.js';
import { followsPhoto } from '../packages/providers/src/index.js';
// Manual check against the real Ark API with an authorized photo; results stay in .local/.
const [photoPath, styleArg] = process.argv.slice(2);
if (!photoPath || !(STYLE_IDS as readonly string[]).includes(styleArg))
  throw new Error(`Usage: pnpm validate:seedream <authorized-photo.jpg> <${STYLE_IDS.join('|')}>`);
const c = loadConfig();
if (!c.arkKey) throw new Error('ARK_API_KEY is required');
const style = styleArg as StyleId,
  photo = await normalizePhoto(await readFile(resolve(photoPath))),
  size = await import('sharp').then((m) => m.default(photo.normalized).metadata()),
  provider = new SeedreamProvider(c),
  config = seedreamConfig(style, c, 1234, size),
  reference = await prepareProviderReference(photo.normalized, config.reference),
  started = Date.now();
const referenceMime = config.reference === 'blackboard-3x4-v7' ? 'image/png' : 'image/jpeg';
const result = await provider.generate(`data:${referenceMime};base64,` + reference.toString('base64'), config);
const generated = await provider.download(result),
  output = await finishPainting(photo.normalized, generated, followsPhoto(config), config.promptVersion, config.outputTreatment),
  folder = resolve('.local/capability', new Date().toISOString().replaceAll(':', '-'));
await mkdir(folder, { recursive: true });
await Promise.all([
  writeFile(resolve(folder, 'source.jpg'), photo.normalized),
  writeFile(resolve(folder, 'generated.jpg'), generated),
  writeFile(resolve(folder, 'painting.jpg'), output.painting),
  writeFile(
    resolve(folder, 'report.json'),
    JSON.stringify(
      {
        model: config.model,
        style,
        size: config.size,
        elapsedMs: Date.now() - started,
        providerRequestId: result.providerRequestId,
        traceId: result.traceId,
        verdict: 'manual-review-required',
      },
      null,
      2,
    ),
  ),
]);
console.log('Saved private validation results:', folder);
