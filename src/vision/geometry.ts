import type { Point } from "./types.ts";

export function pointInPolygon(p: Point, poly: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (!a || !b) continue;
    const intersect = a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y + 0.00001) + a.x;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function centroid(pts: Point[]): Point {
  let x = 0;
  let y = 0;
  for (const p of pts) {
    x += p.x;
    y += p.y;
  }
  return { x: x / pts.length, y: y / pts.length };
}

export function polygonArea(pts: Point[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function cornerAngle(a: Point, b: Point, c: Point): number {
  const v1x = a.x - b.x;
  const v1y = a.y - b.y;
  const v2x = c.x - b.x;
  const v2y = c.y - b.y;
  const dot = v1x * v2x + v1y * v2y;
  const mag = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
  if (mag < 1e-6) return 0;
  return (Math.acos(Math.max(-1, Math.min(1, dot / mag))) * 180) / Math.PI;
}

/**
 * Order a card quad as top-left, top-right, bottom-right, bottom-left,
 * with the short edges running across the top and bottom. The printed
 * card may still be upside down; the reader checks both ends.
 */
export function orderCardCorners(pts: Point[]): [Point, Point, Point, Point] | null {
  if (pts.length !== 4) return null;
  const c = centroid(pts);
  const cyclic = [...pts].sort(
    (a, b) => Math.atan2(a.y - c.y, a.x - c.x) - Math.atan2(b.y - c.y, b.x - c.x),
  );
  const edge = (i: number) => dist(cyclic[i], cyclic[(i + 1) % 4]);
  const pairA = (edge(0) + edge(2)) / 2;
  const pairB = (edge(1) + edge(3)) / 2;
  // Screen-space atan2 walks clockwise. Start on a short edge so the warp
  // stands the card up (or upside down, which we also try).
  const start = pairA <= pairB ? 0 : 1;
  const ordered = [0, 1, 2, 3].map((i) => cyclic[(start + i) % 4]) as [Point, Point, Point, Point];
  const width = dist(ordered[0], ordered[1]);
  const height = dist(ordered[1], ordered[2]);
  if (width < 16 || height < 24) return null;
  const aspect = width / height;
  if (aspect < 0.42 || aspect > 0.98) return null;
  for (let i = 0; i < 4; i++) {
    const angle = cornerAngle(ordered[(i + 3) % 4], ordered[i], ordered[(i + 1) % 4]);
    if (angle < 38 || angle > 145) return null;
  }
  return ordered;
}
