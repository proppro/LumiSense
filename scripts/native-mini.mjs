import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { readdir, mkdir, stat, writeFile } from 'node:fs/promises';
import { join, resolve, relative } from 'node:path';
const execute = promisify(execFile);

export function nativeCompilerDirectory() {
  const directory =
    process.env.WECHAT_COMPILER_DIR ||
    join(
      process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)',
      'Tencent/微信web开发者工具/code/package.nw/node_modules/wcc-exec',
    );
  return existsSync(join(directory, 'wcc.exe')) && existsSync(join(directory, 'wcsc.exe')) ? directory : null;
}

export async function compileNativeMini(root = 'dist/miniprogram') {
  const directory = nativeCompilerDirectory();
  if (!directory) throw new Error('未找到微信原生编译器，请安装开发者工具或设置 WECHAT_COMPILER_DIR。');
  const mini = resolve(root),
    output = resolve('.local/native-check');
  await mkdir(output, { recursive: true });
  const files = [];
  async function walk(path) {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const file = join(path, entry.name);
      if (entry.isDirectory()) await walk(file);
      else files.push(relative(mini, file).replaceAll('\\', '/'));
    }
  }
  await walk(mini);
  const wxml = files.filter((file) => file.endsWith('.wxml'));
  const wxss = files.filter((file) => file.endsWith('.wxss'));
  // WXML that imports a view-layer script (<wxs src>) needs the script in the same compile.
  const wxs = files.filter((file) => file.endsWith('.wxs'));
  async function compile(executable, args) {
    try {
      await execute(join(directory, executable), args, {
        cwd: mini,
        windowsHide: true,
        timeout: 30000,
        maxBuffer: 16_000_000,
      });
    } catch (error) {
      throw new Error(executable + ': ' + (error.stderr || error.stdout || error.message));
    }
  }
  await compile('wcc.exe', ['-o', join(output, 'wxml.js'), ...wxml, ...wxs]);
  await compile('wcsc.exe', ['-js', '-pc', String(wxss.length), '-o', join(output, 'wxss.js'), ...wxss]);
  return {
    wxmlFiles: wxml.length,
    wxssFiles: wxss.length,
    wxmlBytes: (await stat(join(output, 'wxml.js'))).size,
    wxssBytes: (await stat(join(output, 'wxss.js'))).size,
  };
}

export async function compileNativeStyleText(text) {
  const directory = nativeCompilerDirectory();
  if (!directory) throw new Error('微信原生编译器不可用');
  const output = resolve('.local/native-check/fixture');
  await mkdir(output, { recursive: true });
  await writeFile(join(output, 'fixture.wxss'), text);
  try {
    await execute(join(directory, 'wcsc.exe'), ['-js', '-pc', '1', '-o', 'fixture.js', 'fixture.wxss'], {
      cwd: output,
      windowsHide: true,
      timeout: 10000,
      maxBuffer: 1_000_000,
    });
    return { code: 0, error: '', bytes: (await stat(join(output, 'fixture.js'))).size };
  } catch (error) {
    return {
      code: error.code,
      error: [error.stderr, error.stdout].filter(Boolean).join('\n') || error.message,
      bytes: 0,
    };
  }
}
