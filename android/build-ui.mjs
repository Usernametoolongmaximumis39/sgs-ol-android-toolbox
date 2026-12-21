import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
if (process.argv[3]) await build({
  absWorkingDir: root,
  entryPoints: ['android/src/load-embedded.js'],
  outfile: process.argv[3],
  bundle: true, format: 'iife', minify: true, platform: 'browser', target: 'chrome74',
  charset: 'ascii', banner: { js: ';' },
});
const { outputFiles: [bundle] } = await build({
  absWorkingDir: root,
  entryPoints: ['android/src/overlay-ui.mjs'],
  alias: { '@toolbox/src': join(root, 'shared') },
  bundle: true,
  format: 'iife',
  minify: true,
  platform: 'browser',
  target: 'chrome90',
  legalComments: 'eof',
  write: false,
});

await writeFile(process.argv[2], `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src blob:; connect-src https: http:; base-uri 'none'; form-action 'none'">
<title>三国杀OL工具箱</title>
<style>html,body{margin:0;background:transparent;overflow:hidden}</style></head>
<body><script>${bundle.text.replace(/<\/script/gi, '<\\/script')}</script></body></html>`, 'utf8');
