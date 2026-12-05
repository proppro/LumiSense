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
import { SeedreamProvider, parseSeedreamResponse } from '../packages/providers/src/seedream/index.js';
import { finishPainting, normalizePhoto, padToPortrait } from '../packages/image-pipeline/src/index.js';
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

const approvedAssetHashes = {
  'watercolor': ['e98d6ee03c46d492bfc009fcf9558cf5e0a2057f44fb202399292ab678f002bc'],
  'lineart': ['20fb48aab6584a94c243fc62c0861fda4d82eef6a17461354e41b3e9901e8ca1'],
  'collage': ['ed8b426879dcc0ad299f3e18aae14a5ec26c7bc5df8f22f54319cbe8d5b2b70d', '554a57f3728ffb7486b1d6e825a9dcecfabc5d5f6e011ed5373f8daede1d94b9'],
  'doodle': ['82b41fe4b1f0ab1ddc367e0cbc66fc9e650a8cb6682bcc9a1a1614b859c80f9e', 'bb5cfebaa9aa6cb34aa9371148fd5835b09e620fdbef01de95257d0885a144a1'],
  'blackboard': ['daf625cc2ab4f51b2a0757dd5effb054db3ec18b7236596a88bfe4d2a5d6dd73', '67beebd8668feb29f6ea7dfe55f2e3ec3e8453ab5198a87a5381a5ee86fda316'],
  'crayon': ['46f23576f67261f31c9693c0eb4952d2e9344fda4a408221f78fd00ad9ea2027', '5ce9169ba6fdc9033206bbd28e2aeb78bfc324e2d47fec0b7ca46873bf505f40'],
  'oilpaint': ['8c1b3ab498369bda089dea53289b3af8e0866ae213c9164e8a4902e5230313fe', '91d509c12be6946b354717f7cfd920e8328fcd57bf02dd08728ecf9bb57a7b91'],
  'tag': ['86c556080e6368a624233efdbd7701549c0332bbb2c82dc4d93bffc087d0418f', 'fde82aa1f0a6423558f3a9f78ca072e48a62f95457d2fbef320b2f9d451bc3e9'],
  'tile': ['f4a116bc69c2d61f44e4873726f7ec0040f5be2a633611053aff62e09dbf6db2', '21df5decb2cf9a63947fe922cd39fa505982b260cd8b7449454fb76b045482f4'],
  'newspaper': ['7e6893ec84d30bc97a6516688cc9fa6ac1b35992dc1490796c1f470613f72995', 'b13ecdb32803336801f23c2e6a8c60bfcaefd03ffefa28a6e753933b9908fd53'],
  'gentle-sign': ['52692bae4068c420e554596dc77e15840429b70a47120b2511959eae2eff60da'],
  'comic-angel': ['6ee52eb5e7560f10e4e39c7eb19738771f3e7296a3a083c734a881ada6b2b844', 'de6cb7a4da896e47891e0960b0b537ff3c499ff5fbfbdbab16924b0d5fd660ea'],
  'red-masthead': ['22838febc22ec2cf4f8aa4d085d88e1aa793765e4a06b25d3cc69ede6ad3ab22', '6d94062540c4eb964154fb728af630805236f01b0810bc850991a3eac7684499'],
  'sugar-rush': ['90908fb8c847b34781ddeebeb2bd5b33bd0889044319ab194231c0c95a6e2601', '5ff129cd27bc949327a2ce32b3274b262bd780ad4e5cc0dcec8d27e57416aaa4', '1c0ef5f5a91445c28e116f011d106428d6cb1415825b6c840d3804ad9411ff07'],
  'sketch-diary': ['3731c9f5311e6c09a741931e8bd13404b2ca873071026945f1ef019a4ab7459d', 'd46893da0c3fa343e4deaa160d579899905b8d7b119be4c6628002598f48127f', 'e41607d2a01978a162d564b3da08a5197363120e43d1a8813b5672ef007f60da'],
  'geometric-storybook': ['94afdec8ed5e33c1c8b5192136f0344a4a8f56d60fe5175f178416ad303846b3', 'a5733dd06d529cb8149f82831403e0bc613a9fecee68edf78f877406e6669b11'],
};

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
  it.each(STYLE_IDS)('uses the approved prompt and ordered image references for %s', async (style) => {
    const photo = 'data:image/jpeg;base64,AAAA';
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      new Response(JSON.stringify({ data: [{ url: 'https://ark.example/painting.jpg' }] })));
    vi.stubGlobal('fetch', fetchMock);
    await new SeedreamProvider(c).generate(photo, createGenerationConfig(style, c, 1));
    expect(fetchMock).toHaveBeenCalledOnce();
    const { prompt, image } = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    const [promptHash, ...referenceHashes] = approvedAssetHashes[style];
    expect(hash(prompt.replace(/\r\n/g, '\n'))).toBe(promptHash);
    if (!referenceHashes.length) expect(image).toBe(photo);
    else {
      expect(image[0]).toBe(photo);
      expect(image.slice(1).map((uri: string) => hash(Buffer.from(uri.split(',')[1], 'base64')))).toEqual(referenceHashes);
    }
  });
  it('sends the source and one shared wing diagram in a single comic-angel request', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      new Response(JSON.stringify({ data: [{ url: 'https://ark.example/angel.jpg' }] })));
    vi.stubGlobal('fetch', fetchMock);
    const config = createGenerationConfig('comic-angel', c, 2, { width: 1080, height: 1920 });
    const photo = 'data:image/jpeg;base64,AAAA';
    await new SeedreamProvider(c).generate(photo, config);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const root = 'packages/providers/src/seedream/comic-angel';
    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    expect(body).toMatchObject({
      image: [photo, 'data:image/jpeg;base64,' + (await readFile(root + '/wing-reference.jpg')).toString('base64')],
      prompt: (await readFile(root + '/prompt.txt', 'utf8')).trim(),
      size: '1728x2304',
    });
    expect(config).toMatchObject({ promptVersion: 'comic-angel-v16-5', reference: 'comic-angel-photo' });
    expect(followsPhoto(config)).toBe(false);
  });
  it('sends one photo and the approved masthead layout in a single fixed 2:3 request', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      new Response(JSON.stringify({ data: [{ url: 'https://ark.example/masthead.jpg' }] })));
    vi.stubGlobal('fetch', fetchMock);
    const config = createGenerationConfig('red-masthead', c, 2, { width: 1200, height: 900 });
    const photo = 'data:image/jpeg;base64,AAAA';
    await new SeedreamProvider(c).generate(photo, config);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const root = 'packages/providers/src/seedream/red-masthead';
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
    const root = 'packages/providers/src/seedream/sugar-rush';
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
    const root = 'packages/providers/src/seedream/geometric-storybook';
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
  it('uses the current untitled sketch-diary layout for new variations', () => {
    const current = createGenerationConfig('sketch-diary', c, 2);
    expect(current).toMatchObject({ promptVersion: 'sketch-diary-v6-13', reference: 'source-photo' });
    expect(refreshGenerationConfig({ ...current, promptVersion: 'sketch-diary-v6-10' }, 3)).toEqual({ ...current, seed: 3 });
  });
  it('sends just the source with the v13 stencil prompt', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      new Response(JSON.stringify({ data: [{ url: 'https://ark.example/sign.jpg' }] })));
    vi.stubGlobal('fetch', fetchMock);
    const current = createGenerationConfig('gentle-sign', c, 2);
    const provider = new SeedreamProvider(c), photo = 'data:image/jpeg;base64,AAAA';
    await provider.generate(photo, current);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = (index: number) => JSON.parse(String(fetchMock.mock.calls[index][1].body));
    const root = 'packages/providers/src/seedream/gentle-sign';
    expect(body(0)).toMatchObject({
      image: photo, size: '1728x2304', prompt: (await readFile(root + '/prompt.txt', 'utf8')).trim(),
    });
  });
  it('uses exactly one request per photo with the approved single-call crayon v7 assets', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      expect(body.model).toBe('doubao-seedream-5-0-flash-260915');
      return new Response(JSON.stringify({ data: [{ url: 'https://ark.example/crayon.jpg' }] }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const approved = (await readFile('packages/providers/src/seedream/crayon/prompt.txt', 'utf8')).trim();
    const reference = await readFile('packages/providers/src/seedream/crayon/style.jpg');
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
    const approved = (await readFile('packages/providers/src/seedream/oilpaint/prompt.txt', 'utf8')).trim();
    const reference = await readFile('packages/providers/src/seedream/oilpaint/style.jpg');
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
    const approved = (await readFile('packages/providers/src/seedream/tag/prompt.txt', 'utf8')).trim();
    const reference = await readFile('packages/providers/src/seedream/tag/style.jpg');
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
    const approved = (await readFile('packages/providers/src/seedream/blackboard/prompt.txt', 'utf8')).trim();
    const style = await readFile('packages/providers/src/seedream/blackboard/style.png');
    for (let i = 0; i < bodies.length; i++) {
      expect(bodies[i].image).toEqual([photos[i], 'data:image/png;base64,' + style.toString('base64')]);
      expect(bodies[i].prompt).toBe(approved);
      expect(bodies[i].size).toBe('1728x2304');
    }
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
  it('preserves the approved untitled Sketch Diary footprint', async () => {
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
    const { rows: untitled, titleColor: detailColor } = await scanCenter('sketch-diary-v6-13');
    const firstInk = untitled.findIndex(row => row !== 'paper');
    const lastInk = Math.max(untitled.lastIndexOf('art'), untitled.lastIndexOf('title'));
    // Erasing a heading keeps the illustration at its approved size and position.
    expect(Math.abs(lastInk - firstInk + 1 - 2304 * 0.58)).toBeLessThan(4);
    expect(Math.abs((firstInk + lastInk) / 2 - 2304 * 0.57)).toBeLessThan(3);
    expect(untitled.indexOf('art')).toBeLessThan(untitled.indexOf('title'));
    expect(detailColor[0] - detailColor[1]).toBeGreaterThan(80);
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
    // A failed job with no reusable result also adopts the current configuration.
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
  it('upgrades an obsolete failed job and its reference before making a fresh request', async () => {
    const source = await upload(await solid(900, 1400));
    const response = await call('POST', '/api/v1/generations', { sourceAssetId: source, styleId: 'gentle-sign' }, id());
    expect(response.statusCode).toBe(202);
    const saved = (await db.query('SELECT * FROM generation_jobs WHERE id=$1', [response.json().data.id])).rows[0];
    const legacy = { ...saved.generation_config, reference: 'gentle-sign-3x4', promptVersion: 'gentle-sign-v4' };
    await db.query("UPDATE generation_jobs SET status='failed',generation_config=$2,prompt_version='gentle-sign-v4',style_version='4',reference_asset_id=normalized_source_asset_id WHERE id=$1", [saved.id, JSON.stringify(legacy)]);
    const retried = await call('POST', '/api/v1/generations/' + saved.id + '/retry', {}, id());
    expect(retried.statusCode, retried.body).toBe(202);
    const childId = retried.json().data.id;
    const pending = (await db.query('SELECT reference_asset_id,generation_config,prompt_version,style_version FROM generation_jobs WHERE id=$1', [childId])).rows[0];
    expect(pending).toMatchObject({ reference_asset_id: null, prompt_version: 'gentle-sign-v13', style_version: '13' });
    expect(pending.generation_config).toMatchObject({ reference: 'gentle-sign-stencil', promptVersion: 'gentle-sign-v13', size: '1728x2304', seed: saved.seed });
    const before = seen.length;
    await worker.tick();
    expect(seen).toHaveLength(before + 1);
    expect(seen.at(-1)!.config).toEqual(pending.generation_config);
    expect(await size(Buffer.from(seen.at(-1)!.url.split(',')[1], 'base64'))).toEqual([771, 1200]);
    const job = (await call('GET', '/api/v1/generations/' + childId)).json().data;
    expect(job.status).toBe('succeeded');
    const exported = (await call('POST', '/api/v1/works/' + job.workId + '/export', { variant: 'painting' })).json().data;
    expect([exported.width, exported.height]).toEqual([1728, 2304]);
  });
});
