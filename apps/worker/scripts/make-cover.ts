// Draws the podcast cover art (content/podcast/cover.png, 1400×1400): two
// speakers' waveforms over a dark field, with "AI NEWS" in block letters.
// Run once, and again after changing the design:
//   node apps/worker/scripts/make-cover.ts
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';

const SIZE = 1400;
const pixels = Buffer.alloc(SIZE * SIZE * 3);

type Colour = [number, number, number];
function fill(x0: number, y0: number, width: number, height: number, [r, g, b]: Colour): void {
  for (let y = Math.max(0, y0); y < Math.min(SIZE, y0 + height); y++) {
    for (let x = Math.max(0, x0); x < Math.min(SIZE, x0 + width); x++) pixels.set([r, g, b], (y * SIZE + x) * 3);
  }
}

// Background: a vertical fade from deep navy to a lighter blue.
for (let y = 0; y < SIZE; y++) {
  const t = y / SIZE;
  fill(0, y, SIZE, 1, [Math.round(14 + 14 * t), Math.round(20 + 26 * t), Math.round(40 + 48 * t)]);
}

// Two voices: alternating bars in two colours.
const BARS = 27;
for (let i = 0; i < BARS; i++) {
  const envelope = Math.sin((Math.PI * (i + 0.5)) / BARS);
  const height = Math.round(70 + 420 * envelope * (0.55 + 0.45 * Math.abs(Math.sin(i * 1.7))));
  const colour: Colour = i % 2 === 0 ? [255, 176, 82] : [92, 214, 196];
  fill(106 + i * 44, 560 - Math.round(height / 2), 28, height, colour);
}

const GLYPHS: Record<string, string[]> = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  N: ['10001', '11001', '11001', '10101', '10011', '10011', '10001'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  ' ': ['000', '000', '000', '000', '000', '000', '000'],
};
const text = 'AI NEWS';
const CELL = 28;
const width = [...text].reduce((w, c) => w + ((GLYPHS[c]?.[0]?.length ?? 0) + 1) * CELL, -CELL);
let x = Math.round((SIZE - width) / 2);
for (const char of text) {
  const glyph = GLYPHS[char] ?? [];
  glyph.forEach((row, dy) => {
    [...row].forEach((bit, dx) => {
      if (bit === '1') fill(x + dx * CELL, 960 + dy * CELL, CELL, CELL, [244, 247, 252]);
    });
  });
  x += ((glyph[0]?.length ?? 0) + 1) * CELL;
}

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, tail]);
}
const header = Buffer.alloc(13);
header.writeUInt32BE(SIZE, 0);
header.writeUInt32BE(SIZE, 4);
header.set([8, 2, 0, 0, 0], 8); // 8-bit RGB
const rows = Buffer.alloc(SIZE * (SIZE * 3 + 1));
for (let y = 0; y < SIZE; y++) pixels.copy(rows, y * (SIZE * 3 + 1) + 1, y * SIZE * 3, (y + 1) * SIZE * 3);
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', header),
  chunk('IDAT', deflateSync(rows, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);
const path = fileURLToPath(new URL('../../../content/podcast/cover.png', import.meta.url));
writeFileSync(path, png);
console.log(`wrote ${path} (${png.length} bytes)`);
