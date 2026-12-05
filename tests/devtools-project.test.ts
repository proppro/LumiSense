import { describe, it, expect } from 'vitest';
import { readFile, access } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { miniProgramRoot } from '../scripts/devtools-project.mjs';

describe('native WeChat project entry', () => {
  it('rejects a build directory outside the imported project, including the previous nested entry', () => {
    expect(() =>
      miniProgramRoot(resolve('apps/miniprogram'), { miniprogramRoot: '../../dist/miniprogram/' }),
    ).toThrow('inside');
    expect(() => miniProgramRoot(process.cwd(), { miniprogramRoot: resolve('dist/miniprogram') })).toThrow(
      'relative',
    );
  });
  it('resolves the canonical project to the actual built app and all eight pages', async () => {
    const config = JSON.parse(await readFile('project.config.json', 'utf8'));
    const mini = miniProgramRoot(process.cwd(), config);
    expect(mini).toBe(resolve('dist/miniprogram'));
    expect(config.compileType).toBe('miniprogram');
    const app = JSON.parse(await readFile(join(mini, 'app.json'), 'utf8'));
    expect(app.pages).toHaveLength(8);
    for (const file of ['app.js', 'custom-tab-bar/lens.wxs', ...['js', 'json', 'wxml', 'wxss'].map((extension) => 'custom-tab-bar/index.' + extension)])
      await expect(access(join(mini, file))).resolves.toBeUndefined();
    for (const helper of ['services/client.js', 'stores/state.js', 'pages/cover/art/hero.js', 'pages/generating/spring-motion.js'])
      await expect(access(join(mini, helper))).rejects.toMatchObject({ code: 'ENOENT' });
    for (const page of app.pages)
      for (const extension of ['js', 'json', 'wxml', 'wxss'])
        await expect(access(join(mini, page + '.' + extension))).resolves.toBeUndefined();
    for (const path of Object.values(app.usingComponents) as string[])
      for (const extension of ['js', 'json', 'wxml', 'wxss'])
        await expect(access(join(mini, path.replace(/^\//, '') + '.' + extension))).resolves.toBeUndefined();
  });
});
