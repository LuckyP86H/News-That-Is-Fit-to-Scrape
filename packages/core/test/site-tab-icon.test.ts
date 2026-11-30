// The browser-tab icon has a background for each theme.
import { describe, expect, test } from 'vitest';
import { siteStaticFiles } from '../src/publish.ts';
import { APP_JS_SOURCE } from '../src/site/scripts.ts';

describe('tab icon', () => {
  const files = new Map(siteStaticFiles().map((f) => [f.key, f.body]));

  test('each theme has its own 64 px PNG', () => {
    const bodies = ['light', 'paper', 'dark'].map((theme) => {
      const body = files.get(`pub/static/tab-${theme}.png`);
      if (!(body instanceof Uint8Array)) throw new Error(`No tab icon for ${theme}`);
      const png = Buffer.from(body);
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([64, 64]);
      return png.toString('base64');
    });
    expect(new Set(bodies).size).toBe(3);
  });

  test('the script picks the file by theme, on load and on change', () => {
    expect(APP_JS_SOURCE).toContain("'/pub/static/tab-' + theme + '.png'");
    expect(APP_JS_SOURCE.match(/tabIcon\(\);/g)).toHaveLength(2);
  });
});
