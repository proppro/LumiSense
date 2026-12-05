import { resolve, relative, isAbsolute, sep } from 'node:path';

export function miniProgramRoot(projectDirectory, config) {
  const root = resolve(projectDirectory);
  const path = config.miniprogramRoot ?? '';
  if (typeof path !== 'string' || isAbsolute(path))
    throw new Error('miniprogramRoot must be a relative directory inside the imported project');
  const mini = resolve(root, path);
  const offset = relative(root, mini);
  if (offset === '..' || offset.startsWith('..' + sep) || isAbsolute(offset))
    throw new Error('miniprogramRoot must stay inside the imported project; import the workspace root');
  return mini;
}
