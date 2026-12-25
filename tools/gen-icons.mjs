import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
}

function chunk(type, data) {
  const input = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([u32(data.length), input, u32(crc32(input))]);
}

function roundedRect(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - (hw - r);
  const dy = Math.abs(py - cy) - (hh - r);
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function ringSDF(px, py, cx, cy, r, t) {
  return Math.abs(Math.hypot(px - cx, py - cy) - r) - t;
}

function rot(px, py, cx, cy, deg) {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  const x = px - cx, y = py - cy;
  return [cx + x * c - y * s, cy + x * s + y * c];
}

// Original minimalist 4-color geometric prism card icon (no UNO trademarks/ovals)
function renderPNG(size) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const bg = [0x2c, 0x4c, 0x3f];
  const bgDark = [0x1c, 0x33, 0x2a];
  const ivory = [0xfb, 0xf9, 0xf4];
  const border = [0xd0, 0xc7, 0xb6];
  const charc = [0x2b, 0x29, 0x26];
  const red = [0xb9, 0x31, 0x2a];
  const amber = [0xd6, 0x98, 0x11];
  const green = [0x1e, 0x76, 0x4a];
  const blue = [0x1b, 0x5f, 0xa1];

  const ss = 2;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let rAcc = 0, gAcc = 0, bAcc = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          const rad = Math.hypot(u - 0.5, v - 0.5);
          const t = Math.min(1, rad / 0.72);
          let col = [
            bg[0] + (bgDark[0] - bg[0]) * t * 0.65,
            bg[1] + (bgDark[1] - bg[1]) * t * 0.65,
            bg[2] + (bgDark[2] - bg[2]) * t * 0.65
          ];

          // Subtle perimeter 4-color ring
          const ring = ringSDF(u, v, 0.5, 0.5, 0.435, 0.015);
          if (ring < 0) {
            if (u < 0.5 && v < 0.5) col = red;
            else if (u >= 0.5 && v < 0.5) col = amber;
            else if (u < 0.5 && v >= 0.5) col = green;
            else col = blue;
          }

          // Fanned background cards
          const [bx, by] = rot(u, v, 0.38, 0.52, -16);
          const dBack = roundedRect(bx, by, 0.38, 0.52, 0.185, 0.26, 0.036);
          if (dBack < 0) {
            col = dBack > -0.012 ? border : ivory;
            if (roundedRect(bx, by, 0.38, 0.52, 0.155, 0.23, 0.024) < 0) col = red;
          }

          // Main dark prism card in front
          const [fx, fy] = rot(u, v, 0.55, 0.49, 6);
          const dShadow = roundedRect(fx - 0.016, fy - 0.02, 0.55, 0.49, 0.22, 0.295, 0.042);
          if (dShadow < 0 && roundedRect(fx, fy, 0.55, 0.49, 0.22, 0.295, 0.042) >= 0) {
            col = [col[0] * 0.55, col[1] * 0.55, col[2] * 0.55];
          }
          const dFront = roundedRect(fx, fy, 0.55, 0.49, 0.22, 0.295, 0.042);
          if (dFront < 0) {
            col = dFront > -0.015 ? border : ivory;
            if (roundedRect(fx, fy, 0.55, 0.49, 0.185, 0.258, 0.028) < 0) {
              col = charc;
              // 4-quadrant geometric prism center
              const dx = fx - 0.55, dy = fy - 0.49;
              const gap = 0.014;
              const tile = 0.056;
              if (roundedRect(dx, dy, -tile - gap, -tile - gap, tile, tile, 0.016) < 0) col = red;
              else if (roundedRect(dx, dy, tile + gap, -tile - gap, tile, tile, 0.016) < 0) col = amber;
              else if (roundedRect(dx, dy, -tile - gap, tile + gap, tile, tile, 0.016) < 0) col = green;
              else if (roundedRect(dx, dy, tile + gap, tile + gap, tile, tile, 0.016) < 0) col = blue;
            }
          }

          rAcc += col[0]; gAcc += col[1]; bAcc += col[2];
        }
      }
      const off = y * (size * 3 + 1) + 1 + x * 3;
      raw[off] = Math.round(rAcc / (ss * ss));
      raw[off + 1] = Math.round(gAcc / (ss * ss));
      raw[off + 2] = Math.round(bAcc / (ss * ss));
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(size), u32(size), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

mkdirSync('icons', { recursive: true });
for (const n of [180, 192, 512]) {
  writeFileSync(`icons/app-${n}.png`, renderPNG(n));
}
console.log('Generated color-wild icons: 180, 192, 512');
