import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';

// Some Conch builds support Unicode mode but cannot parse property escapes.
// Compute the same Han membership as the build engine and emit explicit ranges.
function hanRanges() {
  const isHan = /^\p{Script=Han}$/u;
  const encode = point => `\\u{${point.toString(16)}}`;
  let ranges = '', start = -1;
  for (let point = 0; point <= 0x110000; point++) {
    if (point <= 0x10ffff && isHan.test(String.fromCodePoint(point))) {
      if (start < 0) start = point;
    } else if (start >= 0) {
      ranges += start === point - 1 ? encode(start) : `${encode(start)}-${encode(point - 1)}`;
      start = -1;
    }
  }
  return ranges;
}

export function portableRegex() {
  return {
    name: 'conch-portable-regex',
    setup(build) {
      build.onLoad({ filter: /[\\/](shared[\\/]public-sync-account|daily-rewards[\\/]codes)\.js$/ }, async ({ path }) => {
        const source = await readFile(path, 'utf8');
        const resolveDir = dirname(path);
        if (/[\\/]shared[\\/]public-sync-account\.js$/.test(path)) {
          return { resolveDir, contents: source.replaceAll(String.raw`[\p{Cc}\p{Zl}\p{Zp}]`, String.raw`[\x00-\x1f\x7f-\x9f\u2028\u2029]`) };
        }
        if (/[\\/]daily-rewards[\\/]codes\.js$/.test(path)) {
          const han = hanRanges();
          return { resolveDir, contents: source
            .replaceAll(String.raw`[\p{Script=Han}`, '[' + han)
            .replaceAll(String.raw`/\p{Script=Han}/`, `/[${han}]/`) };
        }
        return null;
      });
    },
  };
}

export const propertyEscape = /\\[pP]\{[^}]+\}/;
