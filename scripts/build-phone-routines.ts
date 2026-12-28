/**
 * Builds the hidden page the phone app runs the engine in: one file under a policy that lets it
 * load nothing.
 */
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../', import.meta.url));
export const routinePage = join(project, 'apps/mobile/assets/routines/routines.html');

export async function buildPhoneRoutines(out = routinePage): Promise<string> {
  const code = await build({
    entryPoints: [join(project, 'apps/mobile/routines/page.ts')],
    bundle: true,
    write: false,
    minify: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    tsconfig: join(project, 'tsconfig.json'),
    loader: { '.wasm': 'binary' },
  });
  const licenses = await readFile(join(project, 'vendor/LICENSE'), 'utf8');
  const script = code.outputFiles[0]!.text.replace(/<\/script/gi, '<\\/script');
  const digest = createHash('sha256').update(script).digest('base64');
  const policy = [
    "default-src 'none'",
    `script-src 'sha256-${digest}' 'wasm-unsafe-eval'`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta http-equiv="x-dns-prefetch-control" content="off">
<title>Routines</title>
</head>
<body>
<template id="licenses">${licenses.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</template>
<script type="module">${script}</script>
</body>
</html>
`;
  await mkdir(dirname(out), { recursive: true });
  const staged = `${out}.${process.pid}`;
  await writeFile(staged, page);
  await rename(staged, out);
  return out;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  console.log('Phone routines:', await buildPhoneRoutines());
}
