import { beforeAll, afterAll, afterEach, describe, it, expect, vi } from 'vitest';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { database, migrate, type Database } from '../packages/runtime/src/database.js';
import { loadConfig } from '../packages/runtime/src/config.js';
import { LocalStorage } from '../packages/storage/src/index.js';
import { createApp } from '../apps/api/src/app.js';
import { Worker } from '../apps/worker/src/processor.js';
import type { ImageProvider } from '../packages/providers/src/core.js';
import {
  createGenerationConfig,
  refreshGenerationConfig,
  validGenerationConfig,
  followsPhoto,
} from '../packages/providers/src/index.js';
import { SeedreamProvider, parseSeedreamResponse, type SeedreamConfig } from '../packages/providers/src/seedream/index.js';
import { finishPainting, normalizePhoto, padToPortrait, blackboardGuide } from '../packages/image-pipeline/src/index.js';
import { STYLE_COPY, STYLE_IDS } from '../packages/contracts/src/index.js';
import { hash, id } from '../packages/domain/src/index.js';

const size = async (b: Buffer) => {
  const m = await sharp(b).metadata();
  return [m.width, m.height];
};
const solid = (width: number, height: number, background = '#D4B969') =>
  sharp({ create: { width, height, channels: 3, background } })
    .jpeg()
    .toBuffer();

describe('Seedream styles', () => {
  const c = loadConfig({ env: 'test', arkKey: 'test-only-ark' });
  it('keeps existing styles in order and appends Geometric Storybook', () => {
    expect(STYLE_IDS).toEqual(['watercolor', 'lineart', 'collage', 'doodle', 'blackboard', 'crayon', 'oilpaint', 'tag', 'tile', 'newspaper', 'gentle-sign', 'comic-angel', 'red-masthead', 'sugar-rush', 'sketch-diary', 'geometric-storybook']);
    expect(Object.keys(STYLE_COPY)).toEqual([...STYLE_IDS]);
    expect(STYLE_COPY.collage.subtitle).toBe('纸纹海报');
    expect(STYLE_COPY.doodle.subtitle).toBe('手绘涂鸦照');
  });
  it('builds a Seedream request for every style', () => {
    const collage = createGenerationConfig('collage', c, 7),
      doodle = createGenerationConfig('doodle', c, 7),
      watercolor = createGenerationConfig('watercolor', c, 7, { width: 900, height: 600 });
    expect(collage).toMatchObject({
      provider: 'seedream',
      style: 'collage',
      size: '1728x2304',
      watermark: false,
    });
    expect(collage).not.toHaveProperty('reference');
    expect(doodle).toMatchObject({ provider: 'seedream', style: 'doodle', reference: 'portrait-3x4' });
    // Painting styles follow the photo's own shape.
    expect(watercolor).toMatchObject({ provider: 'seedream', style: 'watercolor', size: '2496x1664' });
    expect(watercolor).not.toHaveProperty('reference');
    expect(createGenerationConfig('lineart', c, 7, { width: 600, height: 1300 })).toMatchObject({
      style: 'lineart',
      size: '1440x2560',
    });
    expect([collage, doodle, watercolor].every(validGenerationConfig)).toBe(true);
    expect(refreshGenerationConfig(collage, 9, { width: 900, height: 600 })).toEqual({ ...collage, seed: 9 });
    expect(refreshGenerationConfig(watercolor, 9, { width: 1000, height: 1000 })).toEqual({
      ...watercolor,
      seed: 9,
      size: '2048x2048',
    });
    expect(validGenerationConfig({ provider: 'seedream', model: 'x', style: 'oil' })).toBe(false);
    // Requests saved by the removed MiniMax integration are no longer replayed.
    expect(validGenerationConfig({ model: 'image-01-live', prompt: 'x' })).toBe(false);
  });
  it('maps Ark responses to friendly provider errors', () => {
    expect(parseSeedreamResponse({ data: [{ url: 'https://ark.example/a.jpeg' }] }, 200).imageUrl).toBe(
      'https://ark.example/a.jpeg',
    );
    const code = (body: any, status: number) => {
      try {
        parseSeedreamResponse(body, status);
      } catch (e: any) {
        return [e.code, e.retryable, e.unknownOutcome];
      }
    };
    expect(code({ error: { code: 'InputImageSensitiveContentDetected' } }, 400)).toEqual([
      'CONTENT_REJECTED',
      false,
      false,
    ]);
    for (const providerCode of ['InputTextSensitiveContentDetected', 'InputTextRiskDetection']) {
      const rejected = { error: { code: providerCode } };
      expect(code(rejected, 400)).toEqual(['PROVIDER_TEXT_REJECTED', false, false]);
      expect(() => parseSeedreamResponse(rejected, 400)).toThrow('这款样式的创作指令未通过审核');
    }
    expect(code({ error: { code: 'RateLimitExceeded.EndpointRPMExceeded' } }, 429)).toEqual([
      'PROVIDER_RATE_LIMITED',
      true,
      false,
    ]);
    expect(code({ error: { code: 'AuthenticationError' } }, 401)?.[0]).toBe('PROVIDER_AUTH');
    expect(code({ error: { code: 'AccountOverdueError' } }, 403)?.[0]).toBe('PROVIDER_BALANCE');
    expect(code({ error: { code: 'InvalidParameter' } }, 400)?.[0]).toBe('PROVIDER_PARAMETERS');
    expect(code({ error: { code: 'InternalServiceError' } }, 500)).toEqual(['PROVIDER_FAILED', true, false]);
    expect(code({ data: [] }, 200)).toEqual(['PROVIDER_OUTCOME_UNKNOWN', false, true]);
  });
  afterEach(() => vi.unstubAllGlobals());
  it('sends the source and one shared wing diagram in a single comic-angel request', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      new Response(JSON.stringify({ data: [{ url: 'https://ark.example/angel.jpg' }] })));
    vi.stubGlobal('fetch', fetchMock);
    const config = createGenerationConfig('comic-angel', c, 2, { width: 1080, height: 1920 });
    const photo = 'data:image/jpeg;base64,AAAA';
    await new SeedreamProvider(c).generate(photo, config);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const root = 'packages/providers/src/seedream/comic-angel/v16-5';
    const approved = 'packages/providers/src/seedream/comic-angel/v16-5-review';
    expect(await readFile(root + '/prompt.txt')).toEqual(await readFile(approved + '/prompt.txt'));
    expect(await readFile(root + '/wing-reference.jpg')).toEqual(await readFile(approved + '/wing-reference.jpg'));
    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    expect(body).toMatchObject({
      image: [photo, 'data:image/jpeg;base64,' + (await readFile(root + '/wing-reference.jpg')).toString('base64')],
      prompt: (await readFile(root + '/prompt.txt', 'utf8')).trim(),
      size: '1728x2304',
    });
    expect(config).toMatchObject({ promptVersion: 'comic-angel-v16-5', reference: 'comic-angel-photo' });
    expect(followsPhoto(config)).toBe(false);
  });
  it('keeps comic-angel V15 retries on their saved prompt and crop while new variations adopt V16.5', async () => {
    const bodies: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ data: [{ url: 'https://ark.example/angel.jpg' }] }));
    }));
    const legacy: SeedreamConfig = {
      ...createGenerationConfig('comic-angel', c, 1), promptVersion: 'comic-angel-v15', size: '1440x2560',
    };
    const before = structuredClone(legacy);
    const current = refreshGenerationConfig(legacy, 2, { width: 942, height: 1596 });
    expect(current).toMatchObject({ promptVersion: 'comic-angel-v16-5', size: '1728x2304', reference: 'comic-angel-photo' });
    expect(followsPhoto(legacy)).toBe(true);
    expect(followsPhoto(current)).toBe(false);
    const provider = new SeedreamProvider(c), photo = 'data:image/jpeg;base64,AAAA';
    await provider.generate(photo, legacy);
    await provider.generate(photo, current);
    await provider.generate(photo, legacy);
    const root = 'packages/providers/src/seedream/comic-angel';
    expect(bodies[0].prompt).toBe((await readFile(root + '/v15/prompt.txt', 'utf8')).trim());
    expect(bodies[1].prompt).toBe((await readFile(root + '/v16-5/prompt.txt', 'utf8')).trim());
    expect(bodies[0].size).toBe('1440x2560');
    expect(bodies[1].size).toBe('1728x2304');
    expect(bodies[2]).toEqual(bodies[0]);
    expect(legacy).toEqual(before);
    const source = await solid(942, 1596), generated = await solid(1440, 2560);
    expect(await size((await finishPainting(source, generated, followsPhoto(legacy), legacy.promptVersion)).painting))
      .toEqual([1440, 2440]);
  });
  it('sends one photo and the approved masthead layout in a single fixed 2:3 request', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      new Response(JSON.stringify({ data: [{ url: 'https://ark.example/masthead.jpg' }] })));
    vi.stubGlobal('fetch', fetchMock);
    const config = createGenerationConfig('red-masthead', c, 2, { width: 1200, height: 900 });
    const photo = 'data:image/jpeg;base64,AAAA';
    await new SeedreamProvider(c).generate(photo, config);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const root = 'packages/providers/src/seedream/red-masthead/v2';
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toMatchObject({
      image: [photo, 'data:image/jpeg;base64,' + (await readFile(root + '/layout.jpg')).toString('base64')],
      prompt: (await readFile(root + '/prompt.txt', 'utf8')).trim(),
      size: '1664x2496',
      watermark: false,
    });
    expect(config).toMatchObject({ promptVersion: 'red-masthead-v2', reference: 'source-photo', outputTreatment: 'red-masthead-source-insets-v1' });
    expect(followsPhoto(config)).toBe(false);
    expect(refreshGenerationConfig(config, 3, { width: 900, height: 900 })).toEqual({ ...config, seed: 3 });
  });
  it('sends the source photo, layout, and optics in one Sugar Rush request', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      new Response(JSON.stringify({ data: [{ url: 'https://ark.example/sugar-rush.jpg' }] })));
    vi.stubGlobal('fetch', fetchMock);
    const config = createGenerationConfig('sugar-rush', c, 2, { width: 1200, height: 900 });
    const photo = 'data:image/jpeg;base64,AAAA';
    await new SeedreamProvider(c).generate(photo, config);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const root = 'packages/providers/src/seedream/sugar-rush/v5';
    const references = await Promise.all(['layout.jpg', 'optics.jpg'].map(async (file) =>
      'data:image/jpeg;base64,' + (await readFile(root + '/' + file)).toString('base64')));
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toMatchObject({
      image: [photo, ...references],
      prompt: (await readFile(root + '/prompt.txt', 'utf8')).trim(),
      size: '1728x2304',
      watermark: false,
    });
    expect(config).toMatchObject({ promptVersion: 'sugar-rush-v5', reference: 'source-photo' });
    expect(followsPhoto(config)).toBe(false);
    expect(refreshGenerationConfig(config, 3, { width: 900, height: 900 })).toEqual({ ...config, seed: 3 });
  });
  it('sends one photo with the approved Geometric Storybook v7 prompt and reference', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      new Response(JSON.stringify({ data: [{ url: 'https://ark.example/storybook.jpg' }] })));
    vi.stubGlobal('fetch', fetchMock);
    const config = createGenerationConfig('geometric-storybook', c, 2, { width: 720, height: 1280 });
    const photo = 'data:image/jpeg;base64,AAAA';
    await new SeedreamProvider(c).generate(photo, config);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const root = 'packages/providers/src/seedream/geometric-storybook/v7';
    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    expect(body).toMatchObject({
      image: [photo, 'data:image/jpeg;base64,' + (await readFile(root + '/style.jpg')).toString('base64')],
      prompt: (await readFile(root + '/prompt.txt', 'utf8')).trim(),
      size: '1728x2304',
      response_format: 'url',
      watermark: false,
    });
    expect(config).toMatchObject({ promptVersion: 'geometric-storybook-v7', reference: 'source-photo' });
    expect(followsPhoto(config)).toBe(false);
  });
  it.each(['sketch-diary-v6-1', 'sketch-diary-v6-2', 'sketch-diary-v6-3', 'sketch-diary-v6-4', 'sketch-diary-v6-5', 'sketch-diary-v6-6', 'sketch-diary-v6-7', 'sketch-diary-v6-8', 'sketch-diary-v6-9', 'sketch-diary-v6-10', 'sketch-diary-v6-11', 'sketch-diary-v6-12', 'sketch-diary-v6-13', 'sketch-diary-v6-14'] as const)('sends the saved %s prompt and its ordered references', async (promptVersion) => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      new Response(JSON.stringify({ data: [{ url: 'https://ark.example/sketch.jpg' }] })));
    vi.stubGlobal('fetch', fetchMock);
    const current = createGenerationConfig('sketch-diary', c, 2, { width: 1200, height: 900 });
    expect(current.promptVersion).toBe('sketch-diary-v6-13');
    const config = { ...current, promptVersion };
    const photo = 'data:image/jpeg;base64,AAAA';
    await new SeedreamProvider(c).generate(photo, config);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    expect(body.image[0]).toBe(photo);
    expect(body.image.slice(1).map((uri: string) => hash(Buffer.from(uri.split(',')[1], 'base64')))).toEqual([
      promptVersion === 'sketch-diary-v6-14' ? 'd83d0f0309100bbedd06851fe7461819b48badae988e5817f279caa7eb8747c3' : 'd46893da0c3fa343e4deaa160d579899905b8d7b119be4c6628002598f48127f',
      ...((promptVersion === 'sketch-diary-v6-12' || promptVersion === 'sketch-diary-v6-13' || promptVersion === 'sketch-diary-v6-14') ? [] : [
        promptVersion === 'sketch-diary-v6-7' || promptVersion === 'sketch-diary-v6-8' || promptVersion === 'sketch-diary-v6-9' || promptVersion === 'sketch-diary-v6-10' || promptVersion === 'sketch-diary-v6-11'
          ? '4a672226021db9d3c83ae2e7fbcb208d6933245653b1e7373cb3825ec30040dd'
          : 'a6ab91668f485fcb4b629e925da7e45ef315a5fa7acff4c7f4e94efe3a9ce52b',
      ]),
      ...(promptVersion === 'sketch-diary-v6-8' ? [] : ['e41607d2a01978a162d564b3da08a5197363120e43d1a8813b5672ef007f60da']),
    ]);
    if (promptVersion === 'sketch-diary-v6-1')
      expect(hash(body.prompt)).toBe('d4a2d3dc33a667f4d6762cd6b4057773a28fe41b8b43fa583eabcd96a7ea3a1c');
    else {
      const file = 'prompt-' + promptVersion.slice('sketch-diary-'.length) + '.txt';
      const prompt = await readFile('packages/providers/src/seedream/sketch-diary/v6-1/' + file, 'utf8');
      expect(body.prompt).toBe(prompt.trim());
    }
    expect(body.size).toBe('1728x2304');
    expect(refreshGenerationConfig(config, 3)).toEqual({ ...current, seed: 3 });
  });
  it('sends just the source with the v13 stencil prompt and retains saved v4 requests', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      new Response(JSON.stringify({ data: [{ url: 'https://ark.example/sign.jpg' }] })));
    vi.stubGlobal('fetch', fetchMock);
    const current = createGenerationConfig('gentle-sign', c, 2);
    const legacy: SeedreamConfig = { ...current, seed: 1, promptVersion: 'gentle-sign-v4', reference: 'gentle-sign-3x4' };
    expect(refreshGenerationConfig(legacy, 2)).toEqual(current);
    const provider = new SeedreamProvider(c), photo = 'data:image/jpeg;base64,AAAA';
    await provider.generate(photo, current);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = (index: number) => JSON.parse(String(fetchMock.mock.calls[index][1].body));
    const root = 'packages/providers/src/seedream/gentle-sign';
    expect(body(0)).toMatchObject({
      image: photo, size: '1728x2304', prompt: (await readFile(root + '/v13/prompt.txt', 'utf8')).trim(),
    });
    await provider.generate(photo, legacy);
    expect(body(1)).toMatchObject({
      image: [photo, 'data:image/jpeg;base64,' + (await readFile(root + '/v4/style.jpg')).toString('base64')],
      prompt: (await readFile(root + '/v4/prompt.txt', 'utf8')).trim(),
    });
  });
  it('uses exactly one request per photo with the approved single-call crayon v7 assets', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      expect(body.model).toBe('doubao-seedream-5-0-flash-260915');
      return new Response(JSON.stringify({ data: [{ url: 'https://ark.example/crayon.jpg' }] }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const approved = (await readFile('docs/crayon-review-2026-11-01/prompt-v7-single.txt', 'utf8')).trim();
    const reference = await readFile('docs/crayon-review-2026-11-01/references/style-board.jpg');
    expect((await readFile('packages/providers/src/seedream/crayon/prompt.txt', 'utf8')).trim()).toBe(approved);
    expect(await readFile('packages/providers/src/seedream/crayon/style.jpg')).toEqual(reference);
    const config = createGenerationConfig('crayon', c, 1, { width: 900, height: 600 });
    expect(config).toMatchObject({ style: 'crayon', promptVersion: 'crayon-v7', size: '2496x1664' });
    expect(config).not.toHaveProperty('reference');
    const provider = new SeedreamProvider(c);
    for (const [index, photo] of ['AAAA', 'BBBB', 'CCCC'].entries()) {
      await provider.generate('data:image/jpeg;base64,' + photo, config);
      expect(fetchMock).toHaveBeenCalledTimes(index + 1);
      const body = JSON.parse(fetchMock.mock.calls[index][1].body);
      expect(body.prompt).toBe(approved);
      expect(body.image).toEqual(['data:image/jpeg;base64,' + photo, 'data:image/jpeg;base64,' + reference.toString('base64')]);
      expect(body).toMatchObject({ size: '2496x1664', response_format: 'url', watermark: false });
    }
  });
  it('uses exactly one request per photo with the approved single-call oilpaint v9 assets', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      expect(body.model).toBe('doubao-seedream-5-0-flash-260915');
      return new Response(JSON.stringify({ data: [{ url: 'https://ark.example/oilpaint.jpg' }] }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const approved = (await readFile('docs/oilpaint-review-2026-11-02/versions/v9/seedream/oilpaint/prompt.txt', 'utf8')).trim();
    const reference = await readFile('docs/oilpaint-review-2026-11-02/versions/v9/seedream/oilpaint/style.jpg');
    expect((await readFile('packages/providers/src/seedream/oilpaint/prompt.txt', 'utf8')).trim()).toBe(approved);
    expect(await readFile('packages/providers/src/seedream/oilpaint/style.jpg')).toEqual(reference);
    const config = createGenerationConfig('oilpaint', c, 1, { width: 900, height: 600 });
    expect(config).toMatchObject({ style: 'oilpaint', promptVersion: 'oilpaint-v9', size: '1728x2304' });
    expect(config).not.toHaveProperty('reference');
    const provider = new SeedreamProvider(c);
    for (const [index, photo] of ['AAAA', 'BBBB', 'CCCC'].entries()) {
      await provider.generate('data:image/jpeg;base64,' + photo, config);
      expect(fetchMock).toHaveBeenCalledTimes(index + 1);
      const body = JSON.parse(fetchMock.mock.calls[index][1].body);
      expect(body.prompt).toBe(approved);
      expect(body.image).toEqual(['data:image/jpeg;base64,' + photo, 'data:image/jpeg;base64,' + reference.toString('base64')]);
      expect(body).toMatchObject({ size: '1728x2304', response_format: 'url', watermark: false });
    }
  });
  it('uses the approved tag v6 assets in one request per photo without cropping the input', async () => {
    const bodies: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: any) => {
      bodies.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ data: [{ url: 'https://ark.example/tag.jpg' }] }), { status: 200 });
    }));
    const approved = (await readFile('docs/tag-v6-painterly-review-2026-11-03/prompt-v6.txt', 'utf8')).trim();
    const reference = await readFile('docs/tag-v6-painterly-review-2026-11-03/references/style.jpg');
    const config = createGenerationConfig('tag', c, 1, { width: 1086, height: 643 });
    expect(config).toMatchObject({ style: 'tag', promptVersion: 'tag-v6', size: '1728x2304' });
    expect(config).not.toHaveProperty('reference');
    expect(followsPhoto(config)).toBe(false);
    expect(refreshGenerationConfig(config, 2, { width: 600, height: 1300 })).toEqual({ ...config, seed: 2 });
    for (const [index, photo] of ['AAAA', 'BBBB', 'CCCC'].entries()) {
      await new SeedreamProvider(c).generate('data:image/jpeg;base64,' + photo, config);
      expect(bodies).toHaveLength(index + 1);
      expect(bodies[index]).toEqual({ model: c.seedreamModel, prompt: approved,
        image: ['data:image/jpeg;base64,' + photo, 'data:image/jpeg;base64,' + reference.toString('base64')],
        size: '1728x2304', response_format: 'url', watermark: false });
    }
  });
  it('keeps an uncertain tag outcome unknown without another provider request', async () => {
    const request = vi.fn(async () => { throw new TypeError('network interrupted'); });
    vi.stubGlobal('fetch', request);
    await expect(new SeedreamProvider(c).generate('data:image/jpeg;base64,AAAA', createGenerationConfig('tag', c, 1)))
      .rejects.toMatchObject({ code: 'PROVIDER_OUTCOME_UNKNOWN', unknownOutcome: true });
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('sends the original photo first and the same approved v21 style reference and prompt for every upload', async () => {
    const bodies: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: any) => {
      bodies.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ data: [{ url: 'https://ark.example/blackboard.png' }] }), { status: 200 });
    }));
    const config = createGenerationConfig('blackboard', c, 1, { width: 900, height: 600 });
    expect(config.size).toBe('1728x2304');
    expect(config).toMatchObject({ promptVersion: 'blackboard-v21' });
    expect(config).not.toHaveProperty('reference');
    expect(refreshGenerationConfig(config, 2, { width: 600, height: 1300 }).size).toBe('1728x2304');
    const photos = ['data:image/jpeg;base64,AAAA', 'data:image/jpeg;base64,BBBB'];
    for (const photo of photos) await new SeedreamProvider(c).generate(photo, config);
    const approved = (await readFile('docs/blackboard-seedream-review-2026-11-01/prompt-v21.txt', 'utf8')).trim();
    const style = await readFile('docs/blackboard-seedream-review-2026-11-01/inputs/style-user-v21.png');
    expect(await readFile('packages/providers/src/seedream/blackboard/style.png')).toEqual(style);
    expect((await readFile('packages/providers/src/seedream/blackboard/prompt.txt', 'utf8')).trim()).toBe(approved);
    for (let i = 0; i < bodies.length; i++) {
      expect(bodies[i].image).toEqual([photos[i], 'data:image/png;base64,' + style.toString('base64')]);
      expect(bodies[i].prompt).toBe(approved);
      expect(bodies[i].size).toBe('1728x2304');
    }
  });
  it.each(['legacy-v2', 'legacy-v7', 'legacy-v8'] as const)('keeps %s requests and references on retry while new variations upgrade', async (version) => {
    const bodies: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: any) => {
      bodies.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ data: [{ url: 'https://ark.example/legacy.png' }] }), { status: 200 });
    }));
    const { promptVersion, ...base } = createGenerationConfig('blackboard', c, 1);
    const legacy: SeedreamConfig = version === 'legacy-v7'
      ? { ...base, promptVersion: 'blackboard-v7', reference: 'blackboard-3x4-v7' }
      : version === 'legacy-v8' ? { ...base, promptVersion: 'blackboard-v8' } : base;
    const before = structuredClone(legacy);
    await new SeedreamProvider(c).generate('data:image/jpeg;base64,AAAA', legacy);
    const current = refreshGenerationConfig(legacy, 2);
    await new SeedreamProvider(c).generate('data:image/jpeg;base64,BBBB', current);
    // Request the old version again after v21 to catch cache-key collisions.
    await new SeedreamProvider(c).generate('data:image/jpeg;base64,AAAA', legacy);
    const references = version === 'legacy-v8' ? [] : version === 'legacy-v7' ? ['style-02.png', 'style-04.png'] : ['style-1.png', 'style-2.png', 'style-3.png'];
    if (references.length) expect(bodies[0].image).toHaveLength(references.length + 1);
    else expect(bodies[0].image).toBe('data:image/jpeg;base64,AAAA');
    for (let i = 0; i < references.length; i++) {
      const expected = await readFile(`packages/providers/src/seedream/blackboard/${version}/${references[i]}`);
      expect(bodies[0].image[i + 1]).toBe('data:image/png;base64,' + expected.toString('base64'));
    }
    expect(bodies[0].prompt).toBe((await readFile(`packages/providers/src/seedream/blackboard/${version}/prompt.txt`, 'utf8')).trim());
    expect(bodies[2]).toEqual(bodies[0]);
    const currentReference = await readFile('packages/providers/src/seedream/blackboard/style.png');
    expect(bodies[1].image).toEqual(['data:image/jpeg;base64,BBBB', 'data:image/png;base64,' + currentReference.toString('base64')]);
    expect(current).toMatchObject({ promptVersion: 'blackboard-v21', seed: 2 });
    expect(current).not.toHaveProperty('reference');
    expect(legacy).toEqual(before);
  });
  it.each([[436, 249], [1280, 1707], [320, 1500]])('keeps all source edges and orientation in a gray guide (%i x %i)', async (width, height) => {
    // Asymmetric quadrants expose horizontal/vertical mirroring, stretching, cropping and retained color.
    const input = await sharp(Buffer.from(`<svg width="${width}" height="${height}"><rect width="100%" height="100%" fill="#f00"/><rect x="${width / 2}" width="50%" height="50%" fill="#fff"/><rect y="${height / 2}" width="50%" height="50%" fill="#000"/><rect x="${width / 2}" y="${height / 2}" width="50%" height="50%" fill="#00f"/></svg>`)).png().toBuffer();
    const guide = await blackboardGuide(input);
    expect(await size(guide)).toEqual([1728, 2304]);
    const { data, info } = await sharp(guide).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const pixel = (x: number, y: number) => [...data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3)];
    expect(pixel(0, 0)).toEqual([27, 44, 39]);
    const scale = Math.min(1417 / width, 1290 / height), w = Math.round(width * scale), h = Math.round(height * scale);
    const left = Math.round((1728 - w) / 2), top = Math.round(2304 * 0.62 - h / 2);
    const corners = [pixel(left + 3, top + 3), pixel(left + w - 4, top + 3), pixel(left + 3, top + h - 4), pixel(left + w - 4, top + h - 4)];
    expect(corners.every(([r, g, b]) => r === g && g === b)).toBe(true);
    expect(corners[1]).toEqual([255, 255, 255]);
    expect(corners[2]).toEqual([0, 0, 0]);
    expect(corners[0][0]).toBeGreaterThan(corners[3][0]);
    expect(pixel(left - 2, top + 3)).toEqual([27, 44, 39]);
    expect(pixel(left + 3, top - 2)).toEqual([27, 44, 39]);
  });
  it('sends the photo first and the bundled style reference second', async () => {
    let sent: any;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: any) => {
        sent = { url, auth: init.headers.Authorization, body: JSON.parse(init.body) };
        return new Response(JSON.stringify({ data: [{ url: 'https://ark.example/r.jpeg' }] }), {
          status: 200,
        });
      }),
    );
    const r = await new SeedreamProvider(c).generate(
      'data:image/jpeg;base64,AAAA',
      createGenerationConfig('doodle', c, 1) as any,
    );
    expect(r.imageUrl).toBe('https://ark.example/r.jpeg');
    expect(sent.url).toBe('https://ark.cn-beijing.volces.com/api/v3/images/generations');
    expect(sent.auth).toBe('Bearer test-only-ark');
    expect(sent.body).toMatchObject({
      model: 'doubao-seedream-5-0-flash-260915',
      size: '1728x2304',
      response_format: 'url',
      watermark: false,
    });
    expect(sent.body.image).toHaveLength(2);
    expect(sent.body.image[0]).toBe('data:image/jpeg;base64,AAAA');
    expect(sent.body.image[1]).toMatch(/^data:image\/jpeg;base64,\/9j\//);
    expect(sent.body.prompt).toMatch(/^Use image 1 as the only source of the person/);
    expect(sent.body).not.toHaveProperty('seed');
  });
  it('sends only the photo, with the style prompt, for painting styles', async () => {
    let body: any;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: any) => {
        body = JSON.parse(init.body);
        return new Response(JSON.stringify({ data: [{ url: 'https://ark.example/w.jpeg' }] }), {
          status: 200,
        });
      }),
    );
    for (const style of ['watercolor', 'lineart'] as const) {
      await new SeedreamProvider(c).generate(
        'data:image/jpeg;base64,BBBB',
        createGenerationConfig(style, c, 1, { width: 900, height: 600 }) as any,
      );
      expect(body.image).toBe('data:image/jpeg;base64,BBBB');
      expect(body.size).toBe('2496x1664');
      expect(body.prompt).toMatch(style === 'watercolor' ? /watercolor/ : /pencil line/);
    }
  });
  it('pads narrow photos and crops wide photos to 3:4 for the doodle style', async () => {
    expect(await size(await padToPortrait(await solid(600, 1300)))).toEqual([1080, 1440]);
    expect(await size(await padToPortrait(await solid(1600, 900)))).toEqual([1080, 1440]);
    expect(await size(await padToPortrait(await solid(900, 1200)))).toEqual([1080, 1440]);
  });
  it('keeps the 3:4 poster frame instead of following the photo', async () => {
    // A near-3:4 photo would normally trim the painting to its own shape.
    const photo = await solid(900, 1100),
      poster = await solid(1728, 2304, '#F7F1E5');
    expect(await size((await finishPainting(photo, poster, false)).painting)).toEqual([1728, 2304]);
    expect(await size((await finishPainting(photo, poster)).painting)).not.toEqual([1728, 2304]);
  });
  it('centers the compact Sketch Diary stack with the title above the artwork', async () => {
    const photo = await solid(900, 1100);
    const poster = await sharp(Buffer.from('<svg width="864" height="1152"><rect width="864" height="1152" fill="white"/><rect x="90" y="100" width="684" height="410" fill="#007e76"/><rect x="310" y="900" width="244" height="92" fill="#b12c39"/></svg>')).png().toBuffer();
    const scanCenter = async (version: string) => {
      const { painting } = await finishPainting(photo, poster, false, version);
      expect(await size(painting)).toEqual([1728, 2304]);
      const strip = (left: number) =>
        sharp(painting).extract({ left, top: 0, width: 1, height: 2304 }).raw().toBuffer();
      const [center, side] = await Promise.all([strip(864), strip(530)]);
      const ink = (data: Buffer, y: number) => Math.min(...data.subarray(y * 3, y * 3 + 3)) < 100;
      const rows = Array.from({ length: 2304 }, (_, y) => ink(side, y) ? 'art' : ink(center, y) ? 'title' : 'paper');
      const titleY = Math.round((rows.indexOf('title') + rows.lastIndexOf('title')) / 2);
      return { rows, titleColor: [...center.subarray(titleY * 3, titleY * 3 + 3)] };
    };
    const { rows: compact, titleColor } = await scanCenter('sketch-diary-v6-5');
    const firstTitle = compact.indexOf('title'), lastTitle = compact.lastIndexOf('title');
    const firstArt = compact.indexOf('art'), lastArt = compact.lastIndexOf('art');
    expect(firstTitle).toBeGreaterThan(0);
    expect(firstArt - lastTitle - 1).toBeGreaterThanOrEqual(72);
    expect(firstArt - lastTitle - 1).toBeLessThanOrEqual(80);
    expect(Math.abs(firstTitle - (2303 - lastArt))).toBeLessThanOrEqual(3);
    expect(titleColor[1] - titleColor[0]).toBeGreaterThan(80);
    const { rows: legacy, titleColor: legacyColor } = await scanCenter('sketch-diary-v6-4');
    expect(legacy.indexOf('art')).toBeLessThan(legacy.indexOf('title'));
    expect(legacyColor[0] - legacyColor[1]).toBeGreaterThan(80);
    const { rows: illustration, titleColor: accentColor } = await scanCenter('sketch-diary-v6-12');
    // An isolated illustration detail keeps its original order, color and spacing.
    expect(illustration.indexOf('title') - illustration.lastIndexOf('art')).toBeGreaterThan(500);
    expect(accentColor[0] - accentColor[1]).toBeGreaterThan(80);
    const { rows: untitled, titleColor: detailColor } = await scanCenter('sketch-diary-v6-13');
    const firstInk = untitled.findIndex(row => row !== 'paper');
    const lastInk = Math.max(untitled.lastIndexOf('art'), untitled.lastIndexOf('title'));
    // Erasing a heading keeps the illustration at its approved size and position.
    expect(Math.abs(lastInk - firstInk + 1 - 2304 * 0.58)).toBeLessThan(4);
    expect(Math.abs((firstInk + lastInk) / 2 - 2304 * 0.57)).toBeLessThan(3);
    expect(untitled.indexOf('art')).toBeLessThan(untitled.indexOf('title'));
    expect(detailColor[0] - detailColor[1]).toBeGreaterThan(80);
    expect(await scanCenter('sketch-diary-v6-14')).toEqual({ rows: untitled, titleColor: detailColor });
  });
});

describe('Seedream styles through the job pipeline', () => {
  let db: Database, ctx: Awaited<ReturnType<typeof createApp>>, worker: Worker, folder: string, token: string;
  const seen: { url: string; config: any }[] = [];
  const provider: ImageProvider = {
    generate: async (url, config) => {
      seen.push({ url, config });
      if (config.style === 'red-masthead') return { imageUrl: 'https://fixture.invalid/red-masthead.jpg' };
      if (config.style === 'comic-angel') return { imageUrl: 'https://fixture.invalid/comic-angel.jpg' };
      return { imageUrl: config.promptVersion === 'gentle-sign-v13'
        ? 'https://fixture.invalid/stencil.jpg'
        : 'https://fixture.invalid/poster.jpg' };
    },
    download: ({ imageUrl }) => {
      if (imageUrl.endsWith('/red-masthead.jpg'))
        return sharp(Buffer.from('<svg width="1664" height="2496"><rect width="1664" height="2496" fill="white"/><rect x="75" y="1015" width="195" height="370" fill="#9f1318"/><rect x="81" y="1021" width="183" height="358" fill="#B7C9A8"/></svg>')).jpeg().toBuffer();
      if (imageUrl.endsWith('/comic-angel.jpg')) return solid(1728, 2304, '#B7C9A8');
      if (imageUrl.endsWith('/stencil.jpg'))
        return sharp(Buffer.from('<svg width="576" height="768"><rect width="576" height="768" fill="white"/><ellipse cx="288" cy="384" rx="110" ry="165" fill="black"/></svg>')).jpeg().toBuffer();
      return solid(1728, 2304, '#B7C9A8');
    },
  };
  const call = (method: any, url: string, payload?: any, key?: string) =>
    ctx.app.inject({
      method,
      url,
      payload,
      headers: { authorization: 'Bearer ' + token, ...(key ? { 'idempotency-key': key } : {}) },
    });
  async function upload(photo: Buffer) {
    const ticket = (
      await call('POST', '/api/v1/uploads', {
        filename: 'p.jpg',
        mimeType: 'image/jpeg',
        byteSize: photo.length,
      })
    ).json().data;
    const boundary = 'seedreamtest';
    const uploaded = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/uploads/${ticket.id}/file`,
      payload: Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="p.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
        ),
        photo,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
      headers: {
        authorization: 'Bearer ' + token,
        'x-upload-ticket': ticket.ticket,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
    });
    expect(uploaded.statusCode, uploaded.body).toBe(202);
    await worker.validateUploads();
    const state = await call('GET', `/api/v1/uploads/${ticket.id}`);
    expect(state.json().data.state, state.body).toBe('ready');
    return ticket.assetId as string;
  }
  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'lumisense-seedream-'));
    // The Ark key alone opens every style.
    const c = loadConfig({
      env: 'test',
      localDbPath: 'memory',
      localStoragePath: folder,
      arkKey: 'test-only-ark',
      generationEnabled: true,
    });
    db = await database(c);
    await migrate(db);
    ctx = await createApp(c, db, new LocalStorage(folder));
    worker = new Worker(db, ctx.assets, provider);
    token = (
      await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/dev',
        payload: { deviceId: 'seedream-owner' },
      })
    ).json().data.token;
  });
  afterAll(async () => {
    await ctx?.app.close();
    await db?.close();
    await rm(folder, { recursive: true, force: true });
  });
  it('reports availability per style', async () => {
    const data = (await call('GET', '/api/v1/styles')).json().data;
    expect(data.generationEnabled).toBe(true);
    expect(data.styles.find((s: any) => s.id === 'blackboard').version).toBe('21');
    expect(Object.fromEntries(data.styles.map((s: any) => [s.id, s.enabled]))).toEqual({
      watercolor: true,
      lineart: true,
      collage: true,
      doodle: true,
      blackboard: true,
      crayon: true,
      oilpaint: true,
      tag: true,
      tile: true,
      newspaper: true,
      'gentle-sign': true,
      'comic-angel': true,
      'red-masthead': true,
      'sugar-rush': true,
      'sketch-diary': true,
      'geometric-storybook': true,
    });
    expect((await ctx.app.inject({ method: 'GET', url: '/assets/doodle.jpg' })).statusCode).toBe(200);
    expect((await ctx.app.inject({ method: 'GET', url: '/assets/collage.jpg' })).statusCode).toBe(200);
    const cover = await ctx.app.inject({ method: 'GET', url: '/assets/blackboard.jpg' });
    expect(cover.statusCode).toBe(200);
    expect(await size(cover.rawPayload)).toEqual([420, 560]);
    expect(data.styles.find((s: any) => s.id === 'oilpaint')).toMatchObject({ version: '9', enabled: true, subtitle: '颜料油画' });
    const oilCover = await ctx.app.inject({ method: 'GET', url: '/assets/oilpaint.jpg' });
    expect(oilCover.statusCode).toBe(200);
    expect(await size(oilCover.rawPayload)).toEqual([420, 560]);
    expect(data.styles.find((s: any) => s.id === 'tag')).toMatchObject({ version: '6', enabled: true, subtitle: '北欧手绘吊牌' });
    expect(data.styles.find((s: any) => s.id === 'tile')).toMatchObject({ version: '6', enabled: true, subtitle: '彩色玻璃窗' });
    expect(data.styles.find((s: any) => s.id === 'gentle-sign')).toMatchObject({ version: '13', enabled: true, subtitle: '温柔警示牌' });
    expect(data.styles.find((s: any) => s.id === 'comic-angel')).toMatchObject({ version: '16.5', enabled: true, subtitle: '实景漫画天使' });
    const angelCover = await ctx.app.inject({ method: 'GET', url: '/assets/comic-angel.jpg' });
    expect(angelCover.statusCode).toBe(200);
    expect(await size(angelCover.rawPayload)).toEqual([420, 560]);
    expect(data.styles.find((s: any) => s.id === 'red-masthead')).toMatchObject({
      version: '2.1', enabled: true, name: '红字封面', supportedRatios: ['2:3'],
    });
    const mastheadCover = await ctx.app.inject({ method: 'GET', url: '/assets/red-masthead.jpg' });
    expect(mastheadCover.statusCode).toBe(200);
    expect(await size(mastheadCover.rawPayload)).toEqual([420, 630]);
    expect(data.styles.find((s: any) => s.id === 'sugar-rush')).toMatchObject({
      version: '5', enabled: true, name: '糖分过载', supportedRatios: ['3:4'],
    });
    expect(data.styles.find((s: any) => s.id === 'sketch-diary')).toMatchObject({
      version: '6.13', enabled: true, name: '手绘小记', supportedRatios: ['3:4'],
    });
    const sketchCover = await ctx.app.inject({ method: 'GET', url: '/assets/sketch-diary.jpg' });
    expect(data.styles.find((s: any) => s.id === 'geometric-storybook')).toMatchObject({
      version: '7', name: '蜡笔小像', subtitle: 'Q 版手绘胸像', enabled: true,
    });
    const storybookCover = await ctx.app.inject({ method: 'GET', url: '/assets/geometric-storybook.jpg' });
    expect(storybookCover.statusCode).toBe(200);
    expect(await size(storybookCover.rawPayload)).toEqual([420, 560]);
    expect(sketchCover.statusCode).toBe(200);
    expect(await size(sketchCover.rawPayload)).toEqual([420, 560]);
    const sugarRushCover = await ctx.app.inject({ method: 'GET', url: '/assets/sugar-rush.jpg' });
    expect(sugarRushCover.statusCode).toBe(200);
    expect(await size(sugarRushCover.rawPayload)).toEqual([420, 560]);
    const tileCover = await ctx.app.inject({ method: 'GET', url: '/assets/tile.jpg' });
    expect(tileCover.statusCode).toBe(200);
    expect(await size(tileCover.rawPayload)).toEqual([420, 560]);
    const tagCover = await ctx.app.inject({ method: 'GET', url: '/assets/tag.jpg' });
    expect(tagCover.statusCode).toBe(200);
    expect(await size(tagCover.rawPayload)).toEqual([420, 560]);
    const crayon = data.styles.find((s: any) => s.id === 'crayon');
    expect(crayon).toMatchObject({ version: '7', enabled: true, subtitle: '粗蜡笔手账' });
    const crayonCover = await ctx.app.inject({ method: 'GET', url: '/assets/crayon.jpg' });
    expect(crayonCover.statusCode).toBe(200);
    expect(await size(crayonCover.rawPayload)).toEqual([420, 560]);
  });
  it('creates and exports a crayon work with one generation, including idempotent resubmission', async () => {
    const source = await upload(await solid(900, 1200));
    const key = id(), before = seen.length;
    const payload = { sourceAssetId: source, styleId: 'crayon' };
    const r = await call('POST', '/api/v1/generations', payload, key);
    expect(r.statusCode).toBe(202);
    const repeated = await call('POST', '/api/v1/generations', payload, key);
    expect(repeated.json().data.id).toBe(r.json().data.id);
    await worker.tick();
    await worker.tick();
    expect(seen.length - before).toBe(1);
    expect(seen.at(-1)!.config).toMatchObject({ style: 'crayon', promptVersion: 'crayon-v7', size: '1728x2304' });
    expect(seen.at(-1)!.config).not.toHaveProperty('reference');
    expect(await size(Buffer.from(seen.at(-1)!.url.split(',')[1], 'base64'))).toEqual([900, 1200]);
    const job = (await call('GET', '/api/v1/generations/' + r.json().data.id)).json().data;
    expect(job).toMatchObject({ status: 'succeeded', styleId: 'crayon' });
    const saved = (await db.query('SELECT prompt_version,style_version FROM generation_jobs WHERE id=$1', [job.id])).rows[0];
    expect(saved).toEqual({ prompt_version: 'crayon-v7', style_version: '7' });
    const work = (await call('GET', '/api/v1/works/' + job.workId)).json().data;
    expect(work).toMatchObject({ styleId: 'crayon', styleName: STYLE_COPY.crayon.name, preferredExportVariant: 'painting' });
    const exported = (await call('POST', '/api/v1/works/' + job.workId + '/export', { variant: 'painting' })).json().data;
    expect([exported.width, exported.height]).toEqual([1728, 2304]);
  });
  it('creates a comic-angel work with the reviewed photo preparation and exports at the fixed 3:4 ratio', async () => {
    const photo = await solid(942, 1596);
    const source = await upload(photo);
    const payload = { sourceAssetId: source, styleId: 'comic-angel' };
    const key = id(), before = seen.length;
    const response = await call('POST', '/api/v1/generations', payload, key);
    expect(response.statusCode, response.body).toBe(202);
    const jobId = response.json().data.id;
    expect((await call('POST', '/api/v1/generations', payload, key)).json().data.id).toBe(jobId);
    await worker.tick();
    await worker.tick();
    expect(seen.length - before).toBe(1);
    expect(seen.at(-1)!.config).toMatchObject({
      style: 'comic-angel', promptVersion: 'comic-angel-v16-5', reference: 'comic-angel-photo', size: '1728x2304',
    });
    const { reference } = await normalizePhoto(photo);
    expect(Buffer.from(seen.at(-1)!.url.split(',')[1], 'base64')).toEqual(reference);
    const job = (await call('GET', '/api/v1/generations/' + jobId)).json().data;
    expect(job).toMatchObject({ status: 'succeeded', styleId: 'comic-angel' });
    const saved = (await db.query('SELECT prompt_version,style_version FROM generation_jobs WHERE id=$1', [jobId])).rows[0];
    expect(saved).toEqual({ prompt_version: 'comic-angel-v16-5', style_version: '16.5' });
    const exported = (await call('POST', '/api/v1/works/' + job.workId + '/export', { variant: 'painting' })).json().data;
    expect([exported.width, exported.height]).toEqual([1728, 2304]);
  });
  it('creates and exports a red masthead work with the reviewed source preparation and frame', async () => {
    const photo = await solid(900, 1200);
    const source = await upload(photo);
    const key = id(), before = seen.length;
    const payload = { sourceAssetId: source, styleId: 'red-masthead' };
    const response = await call('POST', '/api/v1/generations', payload, key);
    expect(response.statusCode, response.body).toBe(202);
    const jobId = response.json().data.id;
    expect((await call('POST', '/api/v1/generations', payload, key)).json().data.id).toBe(jobId);
    await worker.tick();
    expect(seen.length - before).toBe(1);
    expect(seen.at(-1)!.config).toMatchObject({
      style: 'red-masthead', promptVersion: 'red-masthead-v2', reference: 'source-photo', size: '1664x2496', outputTreatment: 'red-masthead-source-insets-v1',
    });
    expect(Buffer.from(seen.at(-1)!.url.split(',')[1], 'base64')).toEqual((await normalizePhoto(photo)).reference);
    const job = (await call('GET', '/api/v1/generations/' + jobId)).json().data;
    expect(job).toMatchObject({ status: 'succeeded', styleId: 'red-masthead' });
    const saved = (await db.query('SELECT prompt_version,style_version FROM generation_jobs WHERE id=$1', [jobId])).rows[0];
    expect(saved).toEqual({ prompt_version: 'red-masthead-v2', style_version: '2.1' });
    const work = (await call('GET', '/api/v1/works/' + job.workId)).json().data;
    expect(work).toMatchObject({ styleId: 'red-masthead', styleName: '红字封面' });
    const stored = (await db.query('SELECT painting_asset_id,owner_id FROM works WHERE id=$1', [job.workId])).rows[0];
    const painted = await ctx.assets.read(stored.painting_asset_id, stored.owner_id);
    const insetPixel = await sharp(painted).extract({ left: 150, top: 1150, width: 1, height: 1 }).removeAlpha().raw().toBuffer();
    expect(Math.abs(insetPixel[0] - 212)).toBeLessThan(5);
    expect(Math.abs(insetPixel[1] - 185)).toBeLessThan(5);
    expect(Math.abs(insetPixel[2] - 105)).toBeLessThan(5);
    const exported = (await call('POST', '/api/v1/works/' + job.workId + '/export', { variant: 'painting' })).json().data;
    expect([exported.width, exported.height]).toEqual([1664, 2496]);
  });
  it('creates and exports a oilpaint work with one generation, including idempotent resubmission', async () => {
    const source = await upload(await solid(1085, 722));
    const key = id(), before = seen.length;
    const payload = { sourceAssetId: source, styleId: 'oilpaint' };
    const r = await call('POST', '/api/v1/generations', payload, key);
    expect(r.statusCode).toBe(202);
    const repeated = await call('POST', '/api/v1/generations', payload, key);
    expect(repeated.json().data.id).toBe(r.json().data.id);
    await worker.tick();
    await worker.tick();
    expect(seen.length - before).toBe(1);
    expect(seen.at(-1)!.config).toMatchObject({ style: 'oilpaint', promptVersion: 'oilpaint-v9', size: '1728x2304' });
    expect(seen.at(-1)!.config).not.toHaveProperty('reference');
    expect(await size(Buffer.from(seen.at(-1)!.url.split(',')[1], 'base64'))).toEqual([1085, 722]);
    const job = (await call('GET', '/api/v1/generations/' + r.json().data.id)).json().data;
    expect(job).toMatchObject({ status: 'succeeded', styleId: 'oilpaint' });
    const saved = (await db.query('SELECT prompt_version,style_version FROM generation_jobs WHERE id=$1', [job.id])).rows[0];
    expect(saved).toEqual({ prompt_version: 'oilpaint-v9', style_version: '9' });
    const work = (await call('GET', '/api/v1/works/' + job.workId)).json().data;
    expect(work).toMatchObject({ styleId: 'oilpaint', styleName: STYLE_COPY.oilpaint.name, preferredExportVariant: 'painting' });
    const exported = (await call('POST', '/api/v1/works/' + job.workId + '/export', { variant: 'painting' })).json().data;
    expect([exported.width, exported.height]).toEqual([1728, 2304]);
  });
  it.each([
    ['tag', 'tag-v6', '6', undefined],
    ['tile', 'tile-v6', '6', undefined],
    ['newspaper', 'newspaper-v3', '3', undefined],
    ['gentle-sign', 'gentle-sign-v13', '13', 'gentle-sign-stencil'],
    ['sugar-rush', 'sugar-rush-v5', '5', 'source-photo'],
    ['sketch-diary', 'sketch-diary-v6-13', '6.13', 'source-photo'],
    ['geometric-storybook', 'geometric-storybook-v7', '7', 'source-photo'],
  ] as const)('creates and exports %s at fixed 3:4 with one generation', async (style, promptVersion, version, referenceMode) => {
    const source = await upload(await solid(1086, 643));
    const key = id(), before = seen.length;
    const payload = { sourceAssetId: source, styleId: style };
    const r = await call('POST', '/api/v1/generations', payload, key);
    expect(r.statusCode, r.body).toBe(202);
    const repeated = await call('POST', '/api/v1/generations', payload, key);
    expect(repeated.json().data.id).toBe(r.json().data.id);
    await worker.tick();
    await worker.tick();
    expect(seen.length - before).toBe(1);
    expect(seen.at(-1)!.config).toMatchObject({ style, promptVersion, size: '1728x2304' });
    const reference = seen.at(-1)!.config.reference;
    expect(reference).toBe(referenceMode);
    expect(await size(Buffer.from(seen.at(-1)!.url.split(',')[1], 'base64'))).toEqual([1086, 643]);
    const job = (await call('GET', '/api/v1/generations/' + r.json().data.id)).json().data;
    expect(job).toMatchObject({ status: 'succeeded', styleId: style });
    const saved = (await db.query('SELECT prompt_version,style_version FROM generation_jobs WHERE id=$1', [job.id])).rows[0];
    expect(saved).toEqual({ prompt_version: promptVersion, style_version: version });
    const work = (await call('GET', '/api/v1/works/' + job.workId)).json().data;
    expect(work).toMatchObject({ styleId: style, styleName: STYLE_COPY[style].name, preferredExportVariant: 'painting' });
    const exported = (await call('POST', '/api/v1/works/' + job.workId + '/export', { variant: 'painting' })).json().data;
    expect([exported.width, exported.height]).toEqual([1728, 2304]);
    if (style === 'gentle-sign') {
      const painting = (await db.query(
        'SELECT painting_asset_id FROM works WHERE id=$1', [job.workId],
      )).rows[0].painting_asset_id;
      const rendered = await ctx.assets.read(painting);
      const pixel = (left: number, top: number) => sharp(rendered).extract({ left, top, width: 1, height: 1 }).raw().toBuffer();
      const sky = await pixel(1600, 200), yellow = await pixel(1110, 896), ink = await pixel(728, 908);
      expect(sky[2]).toBeGreaterThan(sky[0]);
      expect(yellow[0]).toBeGreaterThan(180);
      expect(ink[0]).toBeLessThan(120);
    }
  });
  it('creates a doodle work from a 3:4 padded photo and keeps the 3:4 poster', async () => {
    const source = await upload(await solid(600, 1300));
    const r = await call('POST', '/api/v1/generations', { sourceAssetId: source, styleId: 'doodle' }, id());
    expect(r.statusCode).toBe(202);
    await worker.tick();
    const job = (await call('GET', '/api/v1/generations/' + r.json().data.id)).json().data;
    expect(job.status).toBe('succeeded');
    expect(seen.at(-1)!.config).toMatchObject({ provider: 'seedream', style: 'doodle' });
    const reference = Buffer.from(seen.at(-1)!.url.split(',')[1], 'base64');
    expect(await size(reference)).toEqual([1080, 1440]);
    const painting = (
      await db.query(
        'SELECT a.width,a.height,w.style_name_snapshot FROM works w JOIN assets a ON a.id=w.painting_asset_id WHERE w.id=$1',
        [job.workId],
      )
    ).rows[0];
    expect([painting.width, painting.height]).toEqual([1728, 2304]);
    expect(painting.style_name_snapshot).toBe(STYLE_COPY.doodle.name);
  });
  it('sends the collage photo without padding', async () => {
    const source = await upload(await solid(900, 600));
    const r = await call('POST', '/api/v1/generations', { sourceAssetId: source, styleId: 'collage' }, id());
    expect(r.statusCode).toBe(202);
    await worker.tick();
    expect((await call('GET', '/api/v1/generations/' + r.json().data.id)).json().data.status).toBe(
      'succeeded',
    );
    expect(await size(Buffer.from(seen.at(-1)!.url.split(',')[1], 'base64'))).toEqual([900, 600]);
  });
  it('creates watercolor works through Seedream at the photo ratio', async () => {
    const source = await upload(await solid(900, 1200));
    const r = await call('POST', '/api/v1/generations', { sourceAssetId: source, styleId: 'watercolor' }, id());
    expect(r.statusCode).toBe(202);
    await worker.tick();
    const job = (await call('GET', '/api/v1/generations/' + r.json().data.id)).json().data;
    expect(job.status).toBe('succeeded');
    expect(seen.at(-1)!.config).toMatchObject({ provider: 'seedream', style: 'watercolor', size: '1728x2304' });
    const provider = (
      await db.query(
        'SELECT t.provider FROM generation_attempts t JOIN generation_jobs j ON j.id=t.job_id WHERE j.id=$1',
        [r.json().data.id],
      )
    ).rows[0].provider;
    expect(provider).toBe('seedream');
  });
  it('stores and exports a blackboard work without cropping source or the fixed output', async () => {
    const source = await upload(await solid(900, 1100));
    const r = await call('POST', '/api/v1/generations', { sourceAssetId: source, styleId: 'blackboard' }, id());
    expect(r.statusCode).toBe(202);
    await worker.tick();
    const job = (await call('GET', '/api/v1/generations/' + r.json().data.id)).json().data;
    expect(job.status).toBe('succeeded');
    expect(seen.at(-1)!.config).toMatchObject({ style: 'blackboard', size: '1728x2304' });
    expect(seen.at(-1)!.url).toMatch(/^data:image\/jpeg;base64,/);
    const sent = Buffer.from(seen.at(-1)!.url.split(',')[1], 'base64');
    expect(await size(sent)).toEqual([900, 1100]);
    const channels = (await sharp(sent).stats()).channels;
    expect(channels[0].mean - channels[2].mean).toBeGreaterThan(80);
    const saved = (await db.query('SELECT j.prompt_version,j.style_version,j.generation_config,a.mime_type,a.object_key FROM generation_jobs j JOIN assets a ON a.id=j.reference_asset_id WHERE j.id=$1', [job.id])).rows[0];
    expect(saved).toMatchObject({ prompt_version: 'blackboard-v21', style_version: '21', mime_type: 'image/jpeg' });
    expect(saved.object_key).toMatch(/\.jpg$/);
    const work = (await call('GET', '/api/v1/works/' + job.workId)).json().data;
    expect(work).toMatchObject({ styleId: 'blackboard', styleName: STYLE_COPY.blackboard.name, preferredExportVariant: 'painting' });
    const exported = (await call('POST', '/api/v1/works/' + job.workId + '/export', { variant: 'painting' })).json().data;
    expect([exported.width, exported.height]).toEqual([1728, 2304]);

    // "Generate again" on a v7 work must discard its old grayscale guide.
    // A failed-job retry, covered separately, must retain the original configuration.
    const legacy = { ...saved.generation_config, reference: 'blackboard-3x4-v7', promptVersion: 'blackboard-v7' };
    await db.query("UPDATE generation_jobs SET generation_config=$2,prompt_version='blackboard-v7',style_version='7',reference_asset_id=normalized_source_asset_id WHERE id=$1", [job.id, JSON.stringify(legacy)]);
    const again = await call('POST', `/api/v1/works/${job.workId}/regenerate`, {}, id());
    expect(again.statusCode).toBe(202);
    const childId = again.json().data.id;
    const pending = (await db.query('SELECT reference_asset_id,generation_config,prompt_version,style_version FROM generation_jobs WHERE id=$1', [childId])).rows[0];
    expect(pending.reference_asset_id).toBeNull();
    expect(pending).toMatchObject({ prompt_version: 'blackboard-v21', style_version: '21' });
    expect(pending.generation_config).not.toHaveProperty('reference');
    await worker.tick();
    expect((await call('GET', '/api/v1/generations/' + childId)).json().data.status).toBe('succeeded');
    expect(seen.at(-1)!.url).toMatch(/^data:image\/jpeg;base64,/);
    expect(await size(Buffer.from(seen.at(-1)!.url.split(',')[1], 'base64'))).toEqual([900, 1100]);
  });
  it('retries a failed v7 job using its saved guide, prompt version and style version', async () => {
    const source = await upload(await solid(900, 600));
    const r = await call('POST', '/api/v1/generations', { sourceAssetId: source, styleId: 'blackboard' }, id());
    expect(r.statusCode).toBe(202);
    const saved = (await db.query('SELECT * FROM generation_jobs WHERE id=$1', [r.json().data.id])).rows[0];
    const guide = await blackboardGuide(await ctx.assets.read(saved.normalized_source_asset_id, saved.owner_id));
    const referenceId = await ctx.assets.save(saved.owner_id, 'source_reference', guide, saved.normalized_source_asset_id);
    const legacy = { ...saved.generation_config, reference: 'blackboard-3x4-v7', promptVersion: 'blackboard-v7' };
    await db.query("UPDATE generation_jobs SET status='failed',generation_config=$2,prompt_version='blackboard-v7',style_version='7',reference_asset_id=$3 WHERE id=$1", [saved.id, JSON.stringify(legacy), referenceId]);
    const retried = await call('POST', `/api/v1/generations/${saved.id}/retry`, {}, id());
    expect(retried.statusCode).toBe(202);
    const childId = retried.json().data.id;
    const pending = (await db.query('SELECT reference_asset_id,generation_config,prompt_version,style_version FROM generation_jobs WHERE id=$1', [childId])).rows[0];
    expect(pending).toMatchObject({ reference_asset_id: referenceId, generation_config: legacy, prompt_version: 'blackboard-v7', style_version: '7' });
    await worker.tick();
    expect((await call('GET', '/api/v1/generations/' + childId)).json().data.status).toBe('succeeded');
    expect(seen.at(-1)!.config).toEqual(legacy);
    expect(Buffer.from(seen.at(-1)!.url.split(',')[1], 'base64').equals(guide)).toBe(true);
  });
});
