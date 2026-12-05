export function nativeCompilerDirectory(): string | null;
export function compileNativeMini(
  root?: string,
): Promise<{ wxmlFiles: number; wxssFiles: number; wxmlBytes: number; wxssBytes: number }>;
export function compileNativeStyleText(
  text: string,
): Promise<{ code: number | string; error: string; bytes: number }>;
