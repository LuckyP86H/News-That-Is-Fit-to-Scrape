// The files every page loads. CSS and JavaScript live under assets/ with a hash
// of their content in the name, so the Worker can cache them for a year and a
// change is a new file; exportEdition uploads them before any page that names
// them. Pure: the hash is computed here, with no Node APIs.

import { PLAYER_JS_SOURCE } from './player.ts';
import { APP_JS_SOURCE, BOOT_JS_SOURCE } from './scripts.ts';
import { SITE_CSS_SOURCE } from './styles.ts';

export interface SiteFile {
  key: string;
  body: string | Uint8Array;
  contentType: string;
}

/**
 * Drops regular comments and layout whitespace while preserving /*! ... *\/ banner
 * comments (such as the Hallmark stamp) at the top of the emitted stylesheet.
 * Spaces inside selectors and values stay, and quoted strings are untouched.
 */
export function minifyCss(css: string): string {
  const banners: string[] = [];
  const body = css
    .replace(/\/\*![\s\S]*?\*\//g, (comment) => {
      banners.push(`/*${comment.slice(3)}`);
      return '';
    })
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split(/("[^"\n]*")/)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part
            .replace(/\s+/g, ' ')
            .replace(/ ?([{};,]) ?/g, '$1')
            .replace(/: /g, ':')
            .replace(/;}/g, '}'),
    )
    .join('')
    .trim();
  return banners.length === 0 ? body : `${banners.join('\n')}\n${body}`;
}

/** Drops indentation, blank lines and whole-line comments; line breaks stay, so the meaning cannot change. */
export function minifyJs(js: string): string {
  return js
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('//'))
    .join('\n');
}

/** FNV-1a, run twice with different offsets: a cache-busting name, not a security hash. */
export function contentHash(text: string): string {
  const run = (seed: number): string => {
    let hash = seed;
    for (let i = 0; i < text.length; i++) {
      hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, '0');
  };
  return `${run(0x811c9dc5)}${run(0x2b992ddf).slice(0, 4)}`;
}

function asset(name: string, extension: 'css' | 'js', body: string): SiteFile {
  return {
    key: `assets/${name}-${contentHash(body)}.${extension}`,
    body,
    contentType: extension === 'css' ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8',
  };
}

export const SITE_ASSETS = {
  css: asset('site', 'css', minifyCss(SITE_CSS_SOURCE)),
  boot: asset('boot', 'js', minifyJs(BOOT_JS_SOURCE)),
  app: asset('app', 'js', minifyJs(APP_JS_SOURCE)),
  player: asset('player', 'js', minifyJs(PLAYER_JS_SOURCE)),
} as const;
