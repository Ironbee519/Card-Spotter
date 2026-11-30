import type { Glyph } from "./types.ts";

export const RANK_BOX = { w: 56, h: 80 };
export const SUIT_BOX = { w: 64, h: 64 };

export function trimGlyph(g: Glyph): Glyph {
  let minX = g.w;
  let minY = g.h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < g.h; y++) {
    for (let x = 0; x < g.w; x++) {
      if (!g.data[y * g.w + x]) continue;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return { w: 1, h: 1, data: new Uint8Array(1) };
  const w = maxX - minX + 1;
  const h = maxY - minY + 1;
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      data[y * w + x] = g.data[(y + minY) * g.w + (x + minX)] ? 1 : 0;
    }
  }
  return { w, h, data };
}

/** Fit the glyph inside a fixed box, keeping its aspect ratio. */
export function normalizeGlyph(source: Glyph, outW: number, outH: number, pad = 3): Glyph {
  const g = trimGlyph(source);
  const innerW = Math.max(1, outW - pad * 2);
  const innerH = Math.max(1, outH - pad * 2);
  const scale = Math.min(innerW / g.w, innerH / g.h);
  const dw = Math.max(1, Math.round(g.w * scale));
  const dh = Math.max(1, Math.round(g.h * scale));
  const resized = resizeArea(g, dw, dh);
  const data = new Uint8Array(outW * outH);
  const ox = Math.floor((outW - dw) / 2);
  const oy = Math.floor((outH - dh) / 2);
  for (let y = 0; y < dh; y++) {
    for (let x = 0; x < dw; x++) {
      if (resized.data[y * dw + x]) data[(oy + y) * outW + (ox + x)] = 1;
    }
  }
  return { w: outW, h: outH, data };
}

function resizeArea(g: Glyph, dw: number, dh: number): Glyph {
  if (g.w === dw && g.h === dh) return g;
  const data = new Uint8Array(dw * dh);
  for (let y = 0; y < dh; y++) {
    const y0 = (y * g.h) / dh;
    const y1 = ((y + 1) * g.h) / dh;
    for (let x = 0; x < dw; x++) {
      const x0 = (x * g.w) / dw;
      const x1 = ((x + 1) * g.w) / dw;
      let acc = 0;
      let cover = 0;
      const iy0 = Math.floor(y0);
      const iy1 = Math.min(g.h, Math.ceil(y1));
      const ix0 = Math.floor(x0);
      const ix1 = Math.min(g.w, Math.ceil(x1));
      for (let iy = iy0; iy < iy1; iy++) {
        const oy0 = Math.max(y0, iy);
        const oy1 = Math.min(y1, iy + 1);
        const yOverlap = oy1 - oy0;
        if (yOverlap <= 0) continue;
        for (let ix = ix0; ix < ix1; ix++) {
          const ox0 = Math.max(x0, ix);
          const ox1 = Math.min(x1, ix + 1);
          const xOverlap = ox1 - ox0;
          if (xOverlap <= 0) continue;
          const weight = xOverlap * yOverlap;
          cover += weight;
          if (g.data[iy * g.w + ix]) acc += weight;
        }
      }
      if (cover > 0 && acc / cover >= 0.35) data[y * dw + x] = 1;
    }
  }
  return { w: dw, h: dh, data };
}

export function dilateGlyph(g: Glyph, radius = 1): Glyph {
  const data = new Uint8Array(g.w * g.h);
  for (let y = 0; y < g.h; y++) {
    for (let x = 0; x < g.w; x++) {
      let on = 0;
      for (let dy = -radius; dy <= radius && !on; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= g.w || ny >= g.h) continue;
          if (g.data[ny * g.w + nx]) {
            on = 1;
            break;
          }
        }
      }
      data[y * g.w + x] = on;
    }
  }
  return { w: g.w, h: g.h, data };
}

export function erodeGlyph(g: Glyph, radius = 1): Glyph {
  const data = new Uint8Array(g.w * g.h);
  for (let y = 0; y < g.h; y++) {
    for (let x = 0; x < g.w; x++) {
      let on = 1;
      for (let dy = -radius; dy <= radius && on; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= g.w || ny >= g.h || !g.data[ny * g.w + nx]) {
            on = 0;
            break;
          }
        }
      }
      data[y * g.w + x] = on;
    }
  }
  return { w: g.w, h: g.h, data };
}

export function inkCount(g: Glyph): number {
  let n = 0;
  for (let i = 0; i < g.data.length; i++) if (g.data[i]) n++;
  return n;
}

/** Chamfer distance to the nearest ink pixel. */
export function distanceTransform(g: Glyph): Float32Array {
  const { w, h, data } = g;
  const inf = 1e4;
  const d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = data[i] ? 0 : inf;
  const diag = 1.4142;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let best = d[i];
      if (x > 0) best = Math.min(best, d[i - 1] + 1);
      if (y > 0) best = Math.min(best, d[i - w] + 1);
      if (x > 0 && y > 0) best = Math.min(best, d[i - w - 1] + diag);
      if (x + 1 < w && y > 0) best = Math.min(best, d[i - w + 1] + diag);
      d[i] = best;
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      let best = d[i];
      if (x + 1 < w) best = Math.min(best, d[i + 1] + 1);
      if (y + 1 < h) best = Math.min(best, d[i + w] + 1);
      if (x + 1 < w && y + 1 < h) best = Math.min(best, d[i + w + 1] + diag);
      if (x > 0 && y + 1 < h) best = Math.min(best, d[i + w - 1] + diag);
      d[i] = best;
    }
  }
  return d;
}

export function ncc(query: Uint8Array, tmpl: Uint8Array, sumQ: number, sumQQ: number, sumT: number, sumTT: number): number {
  let sumQT = 0;
  for (let i = 0; i < query.length; i++) sumQT += query[i] * tmpl[i];
  const n = query.length;
  const num = n * sumQT - sumQ * sumT;
  const den = Math.sqrt((n * sumQQ - sumQ * sumQ) * (n * sumTT - sumT * sumT));
  if (den < 1e-6) return 0;
  return num / den;
}

export function chamferScore(query: Uint8Array, queryDist: Float32Array, tmpl: Uint8Array, tmplDist: Float32Array): number {
  let fromQuery = 0;
  let queryInk = 0;
  let fromTmpl = 0;
  let tmplInk = 0;
  for (let i = 0; i < query.length; i++) {
    if (query[i]) {
      fromQuery += tmplDist[i];
      queryInk++;
    }
    if (tmpl[i]) {
      fromTmpl += queryDist[i];
      tmplInk++;
    }
  }
  if (queryInk < 8 || tmplInk < 8) return 0;
  const mean = 0.5 * (fromQuery / queryInk + fromTmpl / tmplInk);
  return Math.exp(-mean / 2.4);
}

export function glyphStats(data: Uint8Array): { sum: number; sumSq: number } {
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    sum += v;
    sumSq += v * v;
  }
  return { sum, sumSq };
}
