import type { Glyph, ImageRGBA } from "./types.ts";

export type InkColor = "red" | "black" | "green" | "blue" | "unknown";

export type CornerParts = {
  rank: Glyph;
  suit: Glyph;
  color: InkColor;
};

export type IndexPair = CornerParts & { x: number; y: number; w: number; h: number; light: boolean };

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

/** Rank-above-suit pairs anywhere in the crop. Skips a giant centre rank. */
export function indexPairs(img: ImageRGBA): IndexPair[] {
  return [...pairsFromInk(img, false), ...pairsFromInk(img, true)];
}

function pairsFromInk(img: ImageRGBA, lightOnColor: boolean): IndexPair[] {
  const prepared = lightOnColor ? prepareLightInk(img) : prepareInk(img, false);
  if (!prepared) return [];
  const { bin, w, h } = prepared;
  const comps = components(bin, w, h).filter((c) => c.area >= 8 && c.h >= 4 && c.w >= 2 && !isFrame(c, w, h));
  const sorted = [...comps].sort((a, b) => a.y - b.y || a.x - b.x);
  const hits: IndexPair[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const upper = sorted[i];
    if (!upper || upper.h > h * 0.36) continue;
    let match: Comp | null = null;
    let bestGap = Infinity;
    for (let j = i + 1; j < sorted.length; j++) {
      const lower = sorted[j];
      if (!lower) continue;
      if (lower.y > upper.y + upper.h * 2.2) break;
      const gap = lower.y - (upper.y + upper.h);
      if (gap > upper.h * 1.05 || gap < -upper.h * 0.35) continue;
      const dx = Math.abs(upper.x + upper.w / 2 - (lower.x + lower.w / 2));
      if (dx > Math.max(upper.w, lower.w) * 0.9) continue;
      if (lower.h > upper.h * 2.05 || upper.h > lower.h * 3.4) continue;
      if (gap < bestGap) {
        match = lower;
        bestGap = gap;
      }
    }
    if (!match || match.h > h * 0.36) continue;
    const rank = bandGlyph([upper], w);
    const suit = bandGlyph([match], w);
    if (rank.w < 2 || rank.h < 4 || suit.w < 3 || suit.h < 3) continue;
    const x0 = Math.min(upper.x, match.x);
    const y0 = Math.min(upper.y, match.y);
    const x1 = Math.max(upper.x + upper.w, match.x + match.w);
    const y1 = Math.max(upper.y + upper.h, match.y + match.h);
    const color = lightOnColor ? faceColorAround(img, match) : suitColor(img, [match]);
    hits.push({ rank, suit, color, x: x0, y: y0, w: x1 - x0, h: y1 - y0, light: lightOnColor });
  }
  return hits;
}

export function segmentCenter(img: ImageRGBA): CornerParts | null {
  const x = Math.round(img.width * 0.2);
  const y = Math.round(img.height * 0.22);
  const w = Math.round(img.width * 0.6);
  const h = Math.round(img.height * 0.56);
  if (w < 18 || h < 18) return null;
  const parts = segmentCrop(cropImage(img, x, y, w, h), "any");
  if (!parts || parts.rank.h < img.height * 0.07) return null;
  return parts;
}

function segmentCrop(img: ImageRGBA, placement: "left" | "any" = "left"): CornerParts | null {
  const prepared = prepareInk(img);
  if (!prepared) return null;
  const { bin, w, h } = prepared;
  const comps = components(bin, w, h).filter((c) => c.area >= 12 && !isFrame(c, w, h));
  if (!comps.length) return null;
  // The index sits on the left. A pip beside it can be much larger, so it must
  // not set the size cutoff that would throw away the narrow "1" in "10".
  const left = placement === "any" ? comps : comps.filter((c) => c.x + c.w / 2 <= w * 0.62);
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

/**
 * White rank and suit pips painted on a red, green, blue, or black card face.
 * A normal paper card is pale around its ink, so those pixels stay off.
 */
function prepareLightInk(img: ImageRGBA): { bin: Uint8Array; w: number; h: number } | null {
  const { width: w, height: h } = img;
  if (w < 12 || h < 16) return null;
  const src = img.data;
  const luma = new Float32Array(w * h);
  const pale = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < luma.length; i++, p += 4) {
    const r = src[p] ?? 0;
    const g = src[p + 1] ?? 0;
    const b = src[p + 2] ?? 0;
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    luma[i] = y;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max === 0 ? 0 : (max - min) / max;
    if (y > 168 && sat < 0.32 && max > 176) pale[i] = 1;
  }
  // Probe far enough to leave a thick pip and touch the coloured face,
  // whether the card is a small corner of a phone photo or a 1080p frame.
  const rad = Math.max(4, Math.round(Math.min(w, h) * 0.012));
  const touch = new Uint8Array(w * h);
  const offsets = [rad, Math.max(3, Math.round(rad / 2))];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!pale[i]) continue;
      let hit = false;
      for (const dist of offsets) {
        for (const [dx, dy] of [
          [dist, 0],
          [-dist, 0],
          [0, dist],
          [0, -dist],
        ] as const) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const ni = ny * w + nx;
          if (pale[ni]) continue;
          const p = ni * 4;
          const r = src[p] ?? 0;
          const g = src[p + 1] ?? 0;
          const b = src[p + 2] ?? 0;
          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const sat = max === 0 ? 0 : (max - min) / max;
          if (luma[ni]! < luma[i]! - 36 || sat > 0.38) {
            hit = true;
            break;
          }
        }
        if (hit) break;
      }
      if (hit) touch[i] = 1;
    }
  }
  const bin = new Uint8Array(w * h);
  let kept = 0;
  for (const comp of components(pale, w, h)) {
    if (comp.area < 8 || comp.area > w * h * 0.04) continue;
    if (!comp.pixels.some((p) => touch[p])) continue;
    for (const p of comp.pixels) bin[p] = 1;
    kept += comp.area;
  }
  if (kept < 24) return null;
  return { bin: closeBinary(bin, w, h), w, h };
}

/** Colour of the card face behind a white pip, not the pip itself. */
function faceColorAround(img: ImageRGBA, glyph: Comp): InkColor {
  const pad = 5;
  const x0 = Math.max(0, glyph.x - pad);
  const y0 = Math.max(0, glyph.y - pad);
  const x1 = Math.min(img.width, glyph.x + glyph.w + pad);
  const y1 = Math.min(img.height, glyph.y + glyph.h + pad);
  let red = 0;
  let black = 0;
  let green = 0;
  let blue = 0;
  let seen = 0;
  for (let y = y0; y < y1; y += 2) {
    for (let x = x0; x < x1; x += 2) {
      const inside = x >= glyph.x && x < glyph.x + glyph.w && y >= glyph.y && y < glyph.y + glyph.h;
      if (inside) continue;
      const p = (y * img.width + x) * 4;
      const r = img.data[p] ?? 0;
      const g = img.data[p + 1] ?? 0;
      const b = img.data[p + 2] ?? 0;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const sat = max === 0 ? 0 : (max - min) / max;
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      if (luma > 185 && sat < 0.25) continue;
      seen++;
      if (r > 80 && r > g + 25 && r > b + 25 && sat > 0.28) red++;
      else if (b > r + 25 && b > g + 12 && sat > 0.28) blue++;
      else if (g > r + 18 && g > b + 8 && sat > 0.22) green++;
      else if (sat < 0.38 && max < 150) black++;
    }
  }
  if (seen < 6) return "unknown";
  const ranked = [
    ["red", red],
    ["blue", blue],
    ["green", green],
    ["black", black],
  ].sort((a, b) => Number(b[1]) - Number(a[1]));
  const top = ranked[0];
  if (!top || Number(top[1]) / seen < 0.38) return "unknown";
  return top[0] as InkColor;
}

function prepareInk(img: ImageRGBA, close = true): { bin: Uint8Array; w: number; h: number } | null {
  const { width: w, height: h } = img;
  if (w < 12 || h < 16) return null;
  const gray = new Uint8Array(w * h);
  const colorInk = new Uint8Array(w * h);
  const src = img.data;
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    const r = src[p];
    const g = src[p + 1];
    const b = src[p + 2];
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    gray[i] = Math.round(luma);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max === 0 ? 0 : (max - min) / max;
    const red = r > 85 && r > g + 28 && r > b + 28;
    // Blue diamonds and green clubs stay bright in luma on a screen, but they are saturated.
    if (red || (sat > 0.45 && luma < 180 && max > 90 && luma < max * 0.82)) colorInk[i] = 1;
  }
  if (stdDev(gray) < 16) return null;
  const bin = thresholdInk(gray, colorInk);
  return { bin: close ? closeBinary(bin, w, h) : bin, w, h };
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
  let green = 0;
  let blue = 0;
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
      if (r > 80 && r > g + 25 && r > b + 25 && sat > 0.28) red++;
      else if (b > r + 25 && b > g + 12 && sat > 0.28) blue++;
      else if (g > r + 18 && g > b + 8 && sat > 0.22) green++;
      else if (sat < 0.32 && max < 140) black++;
    }
  }
  if (seen < 8) return "unknown";
  const ranked = [
    ["red", red],
    ["blue", blue],
    ["green", green],
    ["black", black],
  ].sort((a, b) => Number(b[1]) - Number(a[1]));
  const top = ranked[0];
  if (!top || Number(top[1]) / seen < 0.38) return "unknown";
  return top[0] as InkColor;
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
  if (c.w > w * 0.72 && c.h > h * 0.72) return true;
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

export function cropImage(img: ImageRGBA, x: number, y: number, w: number, h: number): ImageRGBA {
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
