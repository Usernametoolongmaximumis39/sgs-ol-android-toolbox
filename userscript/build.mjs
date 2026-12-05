import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { GITHUB, META_FILE, SCRIPT_FILE, SCRIPT_NAME, SCRIPT_NAMESPACE, UPDATE_FILE, UPDATE_FORMAT } from './release-channel.mjs';
import { portableRegex, propertyEscape } from '../android/portable-regex.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const { version } = createRequire(import.meta.url)('../package.json');
const dist = process.argv[2] ? resolve(process.argv[2]) : join(root, 'dist');
await mkdir(dist, { recursive: true });
const output = join(dist, SCRIPT_FILE);
const metadata = `// ==UserScript==
// @name         ${SCRIPT_NAME}
// @namespace    ${SCRIPT_NAMESPACE}
// @version      ${version}
// @description  4399、安卓官服和网页重制版共用的三国杀OL工具箱
// @match        https://*.sanguosha.com/220/miniGame/*
// @run-at       document-start
// @grant        none
// @sandbox      raw
// @updateURL    ${GITHUB}${META_FILE}
// @downloadURL  ${GITHUB}${SCRIPT_FILE}
// ==/UserScript==`;

const notices = await Promise.all(['LICENSE', 'THIRD_PARTY_NOTICES.txt'].map(
  file => readFile(join(root, file), 'utf8'),
));
const { outputFiles: [bundle] } = await build({
    absWorkingDir: root,
    entryPoints: ['userscript/index.mjs'],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'chrome74',
    charset: 'ascii',
    minify: true,
    plugins: [portableRegex()],
    inject: ['android/src/compat.mjs'],
    legalComments: 'eof',
    alias: { '@toolbox/src': join(root, 'shared') },
    outfile: output,
    write: false,
    banner: { js: metadata },
    footer: { js: `/*\n${notices.map(notice => notice.trim().replace(/\r\n/g, '\n')).join('\n\n')}\n*/\n/* SGS4399_TOOLBOX_WEB_UI */\n/* SGS4399_TOOLBOX_CLOUD */\n/* SGS4399_TOOLBOX_END */` },
});
const script = Buffer.from(bundle.contents);

if (script.length >= 2096128 || propertyEscape.test(script.toString('utf8')))
  throw new Error('通用脚本超过安卓加载限制或含不兼容的正则表达式');
const manifest = { format: UPDATE_FORMAT, version, bytes: script.length, sha256: createHash('sha256').update(script).digest('hex') };
await writeFile(output, script);
await Promise.all([
  writeFile(join(dist, META_FILE), metadata + '\n'),
  writeFile(join(dist, UPDATE_FILE), JSON.stringify(manifest, null, 2) + '\n'),
]);
console.log(output);
