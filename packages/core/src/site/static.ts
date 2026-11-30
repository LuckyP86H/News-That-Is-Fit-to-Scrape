// The open files under pub/static/ (outside Access, because browsers fetch a
// manifest without cookies and the operating system fetches icons on its own):
// robots.txt, the web app manifest and the install icons. Pure.
import { BRAND } from '../brand.ts';
import type { SiteFile } from './assets.ts';
import { ICON_PNG_BASE64 } from './icons.ts';

/**
 * The site's robots.txt, served open at /pub/static/robots.txt. The
 * whole site is private (Access, and `X-Robots-Tag: noindex` on every
 * response), so it disallows everything; exportEdition uploads it with
 * every export, which keeps it present after a backfill or a bucket reset.
 */
export const PUBLISHED_ROBOTS_TXT = 'User-agent: *\nDisallow: /\n';

const icon = (name: string, size: number, purpose: 'any' | 'maskable' = 'any') => ({
  src: `/pub/static/${name}`,
  sizes: `${size}x${size}`,
  type: 'image/png',
  purpose,
});

const WEB_MANIFEST = `${JSON.stringify(
  {
    name: BRAND.full,
    short_name: BRAND.zh,
    description: 'A private daily AI news digest in English and Chinese.',
    id: '/',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#0d1224',
    theme_color: '#0d1224',
    icons: [icon('icon-192.png', 192), icon('icon-512.png', 512), icon('icon-maskable-512.png', 512, 'maskable')],
  },
  null,
  2,
)}\n`;

const bytes = (base64: string): Uint8Array => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

/** Every static file, decoded on demand. */
export function siteStaticFiles(): SiteFile[] {
  return [
    { key: 'pub/static/robots.txt', body: PUBLISHED_ROBOTS_TXT, contentType: 'text/plain; charset=utf-8' },
    {
      key: 'pub/static/manifest.webmanifest',
      body: WEB_MANIFEST,
      contentType: 'application/manifest+json',
    },
    ...Object.entries(ICON_PNG_BASE64).map(([name, base64]) => ({
      key: `pub/static/${name}`,
      body: bytes(base64),
      contentType: 'image/png',
    })),
  ];
}
