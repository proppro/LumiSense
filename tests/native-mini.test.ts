import { describe, it, expect } from 'vitest';
import {
  nativeCompilerDirectory,
  compileNativeMini,
  compileNativeStyleText,
} from '../scripts/native-mini.mjs';

describe.skipIf(!nativeCompilerDirectory())('installed WeChat native compilers', () => {
  it('reproduces the unsupported universal selector and accepts the replacement', async () => {
    const broken = await compileNativeStyleText('.reduce-motion *{animation:none!important}');
    expect(broken.code).not.toBe(0);
    expect(broken.error).toContain('unexpected token');
    const fixed = await compileNativeStyleText('.reduce-motion .spinner{animation:none!important}');
    expect(fixed.code).toBe(0);
  });
  it('compiles every shipped WXML and WXSS with the actual WeChat compiler', async () => {
    const result = await compileNativeMini();
    expect(result.wxmlFiles).toBe(12);
    expect(result.wxssFiles).toBeGreaterThan(11);
    expect(result.wxmlBytes).toBeGreaterThan(0);
    expect(result.wxssBytes).toBeGreaterThan(0);
  });
});
