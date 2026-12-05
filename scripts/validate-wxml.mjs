import { Script } from 'node:vm';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

// This checks binding syntax, not the full native WeChat compiler contract.
// Script parses the expression without executing any project template code.
export function validateWxml(source, filename = 'template.wxml') {
  let end = 0;
  for (const match of source.matchAll(/{{([\s\S]*?)}}/g)) {
    if (source.slice(end, match.index).includes('{{')) throw new Error(filename + ': unclosed binding');
    const line = source.slice(0, match.index).split('\n').length;
    try {
      new Script('(' + match[1] + ')', { filename, lineOffset: line - 1 });
    } catch (error) {
      throw new Error(filename + ':' + line + ': invalid WXML binding: ' + error.message);
    }
    end = match.index + match[0].length;
  }
  if (source.slice(end).includes('{{')) throw new Error(filename + ': unclosed binding');
}
export async function validateMiniTemplates(dir) {
  for (const file of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, file.name);
    if (file.isDirectory()) await validateMiniTemplates(path);
    else if (path.endsWith('.wxml')) validateWxml(await readFile(path, 'utf8'), path);
  }
}
