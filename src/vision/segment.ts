import type { Glyph, ImageRGBA } from "./types.ts";

export type InkColor = "red" | "black" | "unknown";

export type CornerParts = {
  rank: Glyph;
  suit: Glyph;
  color: InkColor;
};

type Roi = { x0: number; y0: number; x1: number; y1: number };

/** Two windows: a normal index, and a slightly larger one for big indices. */
const ROIS: Roi[] = [
  { x0: 0.006, y0: 0.012, x1: 0.22, y1: 0.345 },
  { x0: 0.0, y0: 0.0, x1: 0.28, y1: 0.42 },
];

/** Every corner window. The matcher decides which one is actually a rank and a suit. */
export function segmentAttempts(img: ImageRGBA): CornerParts[] {
  const found: CornerParts[] = [];
  for (const flip of [false, true]) {
    for (const roi of ROIS) {
      const parts = segmentRoi(img, roi, flip);
      if (parts) found.push(parts);
    }
  }
  return found;
}

function segmentRoi(img: ImageRGBA, roi: Roi, flip: boolean): CornerParts | null {
  const x0 = clamp(Math.round(img.width * (flip ? 1 - roi.x1 : roi.x0)), 0, img.width - 2);
  const y0 = clamp(Math.round(img.height * (flip ? 1 - roi.y1 : roi.y0)), 0, img.height - 2);
  const x1 = clamp(Math.round(img.width * (flip ? 1 - roi.x0 : roi.x1)), x0 + 2, img.width);
  const y1 = clamp(Math.round(img.height * (flip ? 1 - roi.y0 : roi.y1)), y0 + 2, img.height);
  let crop = cropImage(img, x0, y0, x1 - x0, y1 - y0);
  if (flip) crop = rotate180(crop);
  return segmentCrop(crop);
}

function segmentCrop(img: ImageRGBA): CornerParts | null {
  const { width: w, height: h } = img;
  if (w < 12 || h < 16) return null;
  const gray = new Uint8Array(w * h);
  const redInk = new Uint8Array(w * h);
  const src = img.data;
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    const r = src[p];
    const g = src[p + 1];
    const b = src[p + 2];
    gray[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    if (r > 85 && r > g + 32 && r > b + 32) redInk[i] = 1;
  }
  if (stdDev(gray) < 16) return null;

  let bin = thresholdInk(gray, redInk);
  bin = closeBinary(bin, w, h);
  const comps = components(bin, w, h).filter((c) => c.area >= 12 && !isFrame(c, w, h));
  if (!comps.length) return null;
  // The index sits on the left. A pip beside it can be much larger, so it must
  // not set the size cutoff that would throw away the narrow "1" in "10".
  const left = comps.filter((c) => c.x + c.w / 2 <= w * 0.62);
  if (!left.length) return null;
  const maxArea = Math.max(...left.map((c) => c.area));
  const kept = left.filter((c) => c.area >= maxArea * 0.1);
  if (kept.length < 2) return null;

  const bands = clusterBands(kept);
  if (bands.length < 2) return null;
  const rankBand = bands[0];
  const suitBand = bands[1];
  const rankBottom = Math.max(...rankBand.map((c) => c.y + c.h));
  const rankTop = Math.min(...rankBand.map((c) => c.y));
  const suitTop = Math.min(...suitBand.map((c) => c.y));
  const rankHeight = Math.max(1, rankBottom - rankTop);
  const gap = suitTop - rankBottom;
  if (gap > rankHeight * 1.35 || gap < -rankHeight * 0.25) return null;

  const rank = bandGlyph(rankBand, w);
  const suit = bandGlyph(suitBand, w);
  if (rank.w < 2 || rank.h < 4 || suit.w < 3 || suit.h < 3) return null;
  return { rank, suit, color: suitColor(img, suitBand) };
}

function thresholdInk(gray: Uint8Array, redInk: Uint8Array): Uint8Array {
  const otsu = otsuThreshold(gray);
  const bin = new Uint8Array(gray.length);
  for (let i = 0; i < gray.length; i++) {
    if (gray[i] <= otsu || redInk[i]) bin[i] = 1;
  }
  const ink = countArray(bin);
  const ratio = ink / gray.length;
  if (ratio > 0.48 || ratio < 0.012) {
    bin.fill(0);
    for (let i = 0; i < gray.length; i++) {
      if (gray[i] < 150 || redInk[i]) bin[i] = 1;
    }
  }
  return bin;
}

function suitColor(img: ImageRGBA, band: Comp[]): InkColor {
  let red = 0;
  let black = 0;
  let seen = 0;
  for (const c of band) {
    for (const p of c.pixels) {
      const o = p * 4;
      const r = img.data[o];
      const g = img.data[o + 1];
      const b = img.data[o + 2];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const sat = max === 0 ? 0 : (max - min) / max;
      seen++;
      if (r > 80 && r > g + 28 && r > b + 28 && sat > 0.28) red++;
      else if (sat < 0.32 && max < 140) black++;
    }
  }
  if (seen < 8) return "unknown";
  if (red / seen > 0.38 && red > black) return "red";
  if (black / seen > 0.38 && black > red * 1.4) return "black";
  return "unknown";
}

type Comp = {
  x: number;
  y: number;
  w: number;
  h: number;
  area: number;
  pixels: number[];
};

function components(bin: Uint8Array, w: number, h: number): Comp[] {
  const labels = new Int32Array(w * h);
  const comps: Comp[] = [];
  const qx = new Int32Array(w * h);
  const qy = new Int32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const start = y * w + x;
      if (!bin[start] || labels[start]) continue;
      let head = 0;
      let tail = 0;
      qx[tail] = x;
      qy[tail] = y;
      tail++;
      labels[start] = 1;
      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      const pixels: number[] = [];
      while (head < tail) {
        const cx = qx[head];
        const cy = qy[head];
        head++;
        const ci = cy * w + cx;
        pixels.push(ci);
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = cx + dx;
            const ny = cy + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            const ni = ny * w + nx;
            if (!bin[ni] || labels[ni]) continue;
            labels[ni] = 1;
            qx[tail] = nx;
            qy[tail] = ny;
            tail++;
          }
        }
      }
      comps.push({
        x: minX,
        y: minY,
        w: maxX - minX + 1,
        h: maxY - minY + 1,
        area: pixels.length,
        pixels,
      });
    }
  }
  return comps;
}

function clusterBands(comps: Comp[]): Comp[][] {
  const sorted = [...comps].sort((a, b) => a.y - b.y || a.x - b.x);
  const bands: Comp[][] = [];
  for (const c of sorted) {
    const last = bands[bands.length - 1];
    if (!last) {
      bands.push([c]);
      continue;
    }
    const top = Math.min(...last.map((p) => p.y));
    const bot = Math.max(...last.map((p) => p.y + p.h));
    const overlap = Math.min(bot, c.y + c.h) - Math.max(top, c.y);
    const minH = Math.min(c.h, bot - top);
    if (overlap > minH * 0.32) last.push(c);
    else bands.push([c]);
  }
  return bands;
}

function bandGlyph(band: Comp[], imageW: number): Glyph {
  const x0 = Math.min(...band.map((c) => c.x));
  const y0 = Math.min(...band.map((c) => c.y));
  const x1 = Math.max(...band.map((c) => c.x + c.w));
  const y1 = Math.max(...band.map((c) => c.y + c.h));
  const w = x1 - x0;
  const h = y1 - y0;
  const data = new Uint8Array(w * h);
  for (const c of band) {
    for (const p of c.pixels) {
      const x = (p % imageW) - x0;
      const y = Math.floor(p / imageW) - y0;
      if (x >= 0 && y >= 0 && x < w && y < h) data[y * w + x] = 1;
    }
  }
  return { w, h, data };
}

function isFrame(c: Comp, w: number, h: number): boolean {
  const touches = c.x <= 1 || c.y <= 1 || c.x + c.w >= w - 1 || c.y + c.h >= h - 1;
  if (!touches) return false;
  const fill = c.area / (c.w * c.h);
  const thin = Math.min(c.w, c.h) <= 4;
  const spans = c.w > w * 0.55 || c.h > h * 0.55;
  if (thin && spans) return true;
  if (fill < 0.16 && spans) return true;
  if (c.w > w * 0.85 && c.h > h * 0.85 && fill < 0.3) return true;
  return false;
}

function otsuThreshold(gray: Uint8Array): number {
  const hist = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let max = -1;
  let threshold = 128;
  const total = gray.length;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > max) {
      max = between;
      threshold = t;
    }
  }
  return threshold;
}

function stdDev(gray: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < gray.length; i++) sum += gray[i];
  const mean = sum / gray.length;
  let v = 0;
  for (let i = 0; i < gray.length; i++) {
    const d = gray[i] - mean;
    v += d * d;
  }
  return Math.sqrt(v / gray.length);
}

function closeBinary(bin: Uint8Array, w: number, h: number): Uint8Array {
  const dil = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let on = 0;
      for (let dy = -1; dy <= 1 && !on; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          if (bin[ny * w + nx]) {
            on = 1;
            break;
          }
        }
      }
      dil[y * w + x] = on;
    }
  }
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let on = 1;
      for (let dy = -1; dy <= 1 && on; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h || !dil[ny * w + nx]) {
            on = 0;
            break;
          }
        }
      }
      out[y * w + x] = on;
    }
  }
  return out;
}

function cropImage(img: ImageRGBA, x: number, y: number, w: number, h: number): ImageRGBA {
  const data = new Uint8Array(w * h * 4);
  for (let row = 0; row < h; row++) {
    const src = ((y + row) * img.width + x) * 4;
    const dst = row * w * 4;
    for (let i = 0; i < w * 4; i++) data[dst + i] = img.data[src + i];
  }
  return { width: w, height: h, data };
}

function rotate180(img: ImageRGBA): ImageRGBA {
  const { width: w, height: h } = img;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = (y * w + x) * 4;
      const d = ((h - 1 - y) * w + (w - 1 - x)) * 4;
      data[d] = img.data[s];
      data[d + 1] = img.data[s + 1];
      data[d + 2] = img.data[s + 2];
      data[d + 3] = img.data[s + 3];
    }
  }
  return { width: w, height: h, data };
}

function countArray(bin: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < bin.length; i++) if (bin[i]) n++;
  return n;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}
