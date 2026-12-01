import cvModule from "@techstark/opencv-js";
import { centroid, orderCardCorners, polygonArea } from "./geometry.ts";
import { isRank, isSuit, LIMITS, scoreRank, scoreSuit, type Library } from "./library.ts";
import { segmentAttempts, type CornerParts } from "./segment.ts";
import type { CardHit, ImageRGBA, Point, Rank, Recognition, Suit } from "./types.ts";

const CARD_W = 420;
const CARD_H = 588;

export type ScoredRead = {
  rank: Rank;
  suit: Suit;
  rankScore: number;
  suitScore: number;
  rankMargin: number;
  suitMargin: number;
  rankSecond: string | null;
  suitSecond: string | null;
  confidence: number;
  accepted: boolean;
  color: string;
};

export type RecognizeOptions = {
  debug?: boolean;
};

type DebugInfo = {
  best?: ScoredRead;
  warp?: ImageRGBA;
  quadsConsidered?: number;
  quadsKept?: number;
};

export async function loadOpenCv(): Promise<any> {
  const cv = await cvModule;
  if (!cv?.Mat) throw new Error("OpenCV failed to start on this device.");
  return cv;
}

export function recognizeImage(cv: any, lib: Library, image: ImageRGBA, options: RecognizeOptions = {}): Recognition & { debug?: DebugInfo } {
  const hits: CardHit[] = [];
  let sawQuadrilateral = false;
  let best: ScoredRead | undefined;
  let warp: ImageRGBA | undefined;
  let quadsConsidered = 0;
  let quadsKept = 0;

  const quads = findCardQuads(cv, image);
  if (quads.length) sawQuadrilateral = true;

  for (const quad of quads) {
    const straightened = warpCard(cv, image, quad);
    if (!straightened || !looksLikeCardFace(straightened)) continue;
    quadsConsidered++;
    // A loose quadrilateral around a tilted card still contains the table.
    // The real card edge is as white as the paper inside it.
    if (!borderMatchesPaper(straightened) || !cornersArePaper(straightened)) continue;
    quadsKept++;
    if (options.debug && !warp) warp = straightened;
    const read = readCardFace(lib, straightened);
    if (read && (!best || read.confidence > best.confidence)) best = read;
    if (read?.accepted) {
      hits.push({ rank: read.rank, suit: read.suit, confidence: read.confidence, quad });
    }
  }

  // No usable quad (the card may fill the frame). Read the corners straight on.
  // Face cards are busy in the middle, so a white center is not required when
  // nothing else was accepted.
  if (!hits.length) {
    const read = readCardFace(lib, image);
    if (read && (!best || read.confidence > best.confidence)) best = read;
    const stock = centerIsCardStock(image) || lightFraction(image, 0, 0, image.width, image.height) > 0.4;
    const minConfidence = stock ? LIMITS.rankMin : LIMITS.rankMin + 0.1;
    if (read?.accepted && read.confidence >= minConfidence) {
      hits.push({ rank: read.rank, suit: read.suit, confidence: read.confidence, quad: null });
    }
  }

  const cards = dedupeHits(hits);
  let hint: Recognition["hint"] = "searching";
  if (cards.length) hint = "found";
  else if (best && (best.rankScore >= LIMITS.rankMin * 0.86 || best.suitScore >= LIMITS.suitMin * 0.86)) hint = "uncertain";
  else if (sawQuadrilateral) hint = "unreadable";

  const result: Recognition & { debug?: DebugInfo } = { cards, sawQuadrilateral, hint };
  if (options.debug) result.debug = { best, warp, quadsConsidered, quadsKept };
  return result;
}

function readCardFace(lib: Library, image: ImageRGBA): ScoredRead | null {
  const attempts = segmentAttempts(image)
    .map((parts) => ({ parts, read: scoreParts(lib, parts) }))
    .filter((attempt): attempt is { parts: CornerParts; read: ScoredRead } => attempt.read !== null);
  if (!attempts.length) return null;
  attempts.sort((a, b) => b.read.confidence - a.read.confidence);
  const best = attempts[0].read;
  // A blurry "10" sometimes loses its "1", and the remaining "0" matches 6, 8, or 9.
  // If another view of the same corner is clearly wider, don't trust the narrow digit.
  if (best.rank === "6" || best.rank === "8" || best.rank === "9") {
    const narrow = aspect(attempts[0].parts.rank);
    const widest = Math.max(...attempts.map((attempt) => aspect(attempt.parts.rank)));
    if (widest > narrow * 1.22) {
      return { ...best, accepted: false };
    }
  }
  return best;
}

function aspect(glyph: { w: number; h: number }): number {
  return glyph.w / Math.max(1, glyph.h);
}

function scoreParts(lib: Library, parts: CornerParts): ScoredRead | null {
  const rank = scoreRank(parts.rank, lib);
  const suitScores = scoreSuit(parts.suit, lib);
  const suit = applyColor(suitScores, parts.color);
  if (!isRank(rank.label) || !isSuit(suit.label)) return null;
  const confidence = Math.min(rank.score, suit.score);
  const accepted =
    rank.score >= LIMITS.rankMin &&
    suit.score >= LIMITS.suitMin &&
    rank.margin >= LIMITS.rankMargin &&
    suit.margin >= LIMITS.suitMargin;
  return {
    rank: rank.label,
    suit: suit.label,
    rankScore: rank.score,
    suitScore: suit.score,
    rankMargin: rank.margin,
    suitMargin: suit.margin,
    rankSecond: rank.secondLabel,
    suitSecond: suit.secondLabel,
    confidence,
    accepted,
    color: parts.color,
  };
}

function applyColor(
  suit: ReturnType<typeof scoreSuit>,
  color: CornerParts["color"],
): { label: Suit; score: number; margin: number; secondLabel: string | null } {
  if (color === "unknown" || !isSuit(suit.label)) return suit;
  const red = color === "red";
  const labelIsRed = suit.label === "hearts" || suit.label === "diamonds";
  if (red === labelIsRed) return suit;
  // Color only breaks a near tie. A clear shape still wins, so four-color
  // decks are not forced onto the wrong suit.
  if (suit.margin > 0.08 || !suit.secondLabel || !isSuit(suit.secondLabel)) return suit;
  const secondIsRed = suit.secondLabel === "hearts" || suit.secondLabel === "diamonds";
  if (secondIsRed !== red) return suit;
  return {
    label: suit.secondLabel,
    score: suit.second,
    margin: suit.margin,
    secondLabel: suit.label,
  };
}

function dedupeHits(hits: CardHit[]): CardHit[] {
  const ordered = [...hits].sort((a, b) => b.confidence - a.confidence);
  const kept: CardHit[] = [];
  for (const hit of ordered) {
    const sameCard = kept.some((other) => {
        if (other.rank !== hit.rank || other.suit !== hit.suit) {
        if (!other.quad || !hit.quad) return false;
        const a = centroid(other.quad);
        const b = centroid(hit.quad);
        return Math.hypot(a.x - b.x, a.y - b.y) < imageSpan(other.quad) * 0.35;
      }
      if (!other.quad || !hit.quad) return true;
      const a = centroid(other.quad);
      const b = centroid(hit.quad);
      return Math.hypot(a.x - b.x, a.y - b.y) < Math.max(80, imageSpan(other.quad) * 0.45);
    });
    if (!sameCard) kept.push(hit);
  }
  return kept.slice(0, 8);
}

function imageSpan(quad: Point[]): number {
  const c = centroid(quad);
  return Math.max(...quad.map((p) => Math.hypot(p.x - c.x, p.y - c.y))) * 2;
}

function looksLikeCardFace(img: ImageRGBA): boolean {
  return lightFraction(img, 0, 0, img.width, img.height) > 0.22;
}

function centerIsCardStock(img: ImageRGBA): boolean {
  const x = Math.round(img.width * 0.25);
  const y = Math.round(img.height * 0.25);
  return lightFraction(img, x, y, Math.round(img.width * 0.5), Math.round(img.height * 0.5)) > 0.45;
}

function lightFraction(img: ImageRGBA, x0: number, y0: number, w: number, h: number): number {
  let light = 0;
  let n = 0;
  const stepX = Math.max(1, Math.floor(w / 28));
  const stepY = Math.max(1, Math.floor(h / 36));
  for (let y = y0; y < y0 + h; y += stepY) {
    for (let x = x0; x < x0 + w; x += stepX) {
      if (x >= img.width || y >= img.height) continue;
      const p = (y * img.width + x) * 4;
      n++;
      const luma = 0.299 * img.data[p] + 0.587 * img.data[p + 1] + 0.114 * img.data[p + 2];
      if (luma > 128) light++;
    }
  }
  return n ? light / n : 0;
}

function findCardQuads(cv: any, image: ImageRGBA): Point[][] {
  const mats: any[] = [];
  const track = <T>(mat: T): T => {
    mats.push(mat);
    return mat;
  };
  const quads: Point[][] = [];
  try {
    const src = track(cv.matFromArray(image.height, image.width, cv.CV_8UC4, image.data));
    const gray = track(new cv.Mat());
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
    const blur = track(new cv.Mat());
    cv.GaussianBlur(gray, blur, new cv.Size(5, 5), 0);

    const masks: any[] = [];
    const otsu = track(new cv.Mat());
    cv.threshold(blur, otsu, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU);
    masks.push(otsu);

    const fixed = track(new cv.Mat());
    cv.threshold(blur, fixed, 168, 255, cv.THRESH_BINARY);
    masks.push(fixed);

    const edges = track(new cv.Mat());
    cv.Canny(blur, edges, 35, 110);
    const kernel = track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3)));
    cv.dilate(edges, edges, kernel);
    masks.push(edges);

    const closeKernel = track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(7, 7)));
    const frameArea = image.width * image.height;
    for (const mask of masks) {
      const closed = mask === edges ? mask : track(new cv.Mat());
      if (mask !== edges) cv.morphologyEx(mask, closed, cv.MORPH_CLOSE, closeKernel);
      const contours = track(new cv.MatVector());
      const hierarchy = track(new cv.Mat());
      cv.findContours(closed, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
      for (let i = 0; i < contours.size(); i++) {
        const contour = contours.get(i);
        const area = cv.contourArea(contour);
        if (area < frameArea * 0.015 || area > frameArea * 0.97) {
          contour.delete();
          continue;
        }
        const peri = cv.arcLength(contour, true);
        let foundQuad = false;
        for (const factor of [0.02, 0.035, 0.055]) {
          const approx = new cv.Mat();
          cv.approxPolyDP(contour, approx, factor * peri, true);
          const fourCorners = approx.rows === 4 && cv.isContourConvex(approx);
          if (fourCorners) {
            const pts = pointsOf(approx);
            const ordered = pts && orderCardCorners(pts);
            if (ordered && polygonArea(ordered) > frameArea * 0.012) {
              quads.push(ordered);
              foundQuad = true;
            }
          }
          approx.delete();
          if (foundQuad) break;
        }
        contour.delete();
      }
    }
  } finally {
    for (let i = mats.length - 1; i >= 0; i--) {
      try {
        mats[i].delete();
      } catch {
        /* already released */
      }
    }
  }
  return dedupeQuads(quads);
}

function pointsOf(approx: any): Point[] | null {
  const rows = approx.rows;
  const ints = approx.data32S as Int32Array | undefined;
  const floats = approx.data32F as Float32Array | undefined;
  const data = ints && ints.length >= rows * 2 ? ints : floats;
  if (!data || data.length < rows * 2) return null;
  const pts: Point[] = [];
  for (let i = 0; i < rows; i++) pts.push({ x: data[i * 2], y: data[i * 2 + 1] });
  return pts;
}

function dedupeQuads(quads: Point[][]): Point[][] {
  const ranked = quads
    .map((quad) => ({ quad, area: polygonArea(quad), center: centroid(quad) }))
    .sort((a, b) => b.area - a.area);
  const kept: typeof ranked = [];
  for (const quad of ranked) {
    const duplicate = kept.some((other) => {
      const distance = Math.hypot(quad.center.x - other.center.x, quad.center.y - other.center.y);
      const size = Math.sqrt(other.area);
      const areaRatio = quad.area / other.area;
      // Only drop near-copies. A tight card and the box around it share a
      // center but not an area, and the tight one is the one we can read.
      return distance < size * 0.2 && areaRatio > 0.82;
    });
    if (!duplicate) kept.push(quad);
    if (kept.length >= 10) break;
  }
  return kept.map((item) => item.quad);
}

function cornersArePaper(img: ImageRGBA): boolean {
  const paper = paperLevel(img);
  if (paper < 70) return false;
  const spots = [
    [10, 10],
    [img.width - 11, 10],
    [10, img.height - 11],
    [img.width - 11, img.height - 11],
  ];
  for (const [cx, cy] of spots) {
    let sum = 0;
    let n = 0;
    for (let y = cy - 8; y <= cy + 8; y += 2) {
      for (let x = cx - 8; x <= cx + 8; x += 2) {
        if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue;
        const p = (y * img.width + x) * 4;
        sum += (img.data[p] + img.data[p + 1] + img.data[p + 2]) / 3;
        n++;
      }
    }
    if (!n || sum / n < paper * 0.78) return false;
  }
  return true;
}

function borderMatchesPaper(img: ImageRGBA): boolean {
  const border = borderMean(img);
  const paper = paperLevel(img);
  if (paper < 70 || border < 60) return false;
  return border > paper * 0.86;
}

function paperLevel(img: ImageRGBA): number {
  const { width: w, height: h, data } = img;
  const samples: number[] = [];
  const x0 = Math.round(w * 0.2);
  const x1 = Math.round(w * 0.8);
  const y0 = Math.round(h * 0.2);
  const y1 = Math.round(h * 0.8);
  for (let y = y0; y < y1; y += 6) {
    for (let x = x0; x < x1; x += 6) {
      const p = (y * w + x) * 4;
      samples.push((data[p] + data[p + 1] + data[p + 2]) / 3);
    }
  }
  if (!samples.length) return 0;
  samples.sort((a, b) => a - b);
  const tail = samples.slice(Math.floor(samples.length * 0.72));
  let sum = 0;
  for (const value of tail) sum += value;
  return sum / tail.length;
}

function borderMean(img: ImageRGBA): number {
  const { width: w, height: h, data } = img;
  let sum = 0;
  let n = 0;
  const sample = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const p = (y * w + x) * 4;
    sum += (data[p] + data[p + 1] + data[p + 2]) / 3;
    n++;
  };
  // Sit just inside the edge so a soft shadow or the printed border
  // does not make a real card look like it still includes the table.
  const inset = 12;
  for (let x = 0; x < w; x += 4) {
    sample(x, inset);
    sample(x, h - 1 - inset);
  }
  for (let y = 0; y < h; y += 4) {
    sample(inset, y);
    sample(w - 1 - inset, y);
  }
  return n ? sum / n : 0;
}

function warpCard(cv: any, image: ImageRGBA, corners: Point[]): ImageRGBA | null {
  const mats: any[] = [];
  const track = <T>(mat: T): T => {
    mats.push(mat);
    return mat;
  };
  try {
    const src = track(cv.matFromArray(image.height, image.width, cv.CV_8UC4, image.data));
    const srcPts = track(
      cv.matFromArray(4, 1, cv.CV_32FC2, [
        corners[0].x,
        corners[0].y,
        corners[1].x,
        corners[1].y,
        corners[2].x,
        corners[2].y,
        corners[3].x,
        corners[3].y,
      ]),
    );
    const dstPts = track(cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, CARD_W, 0, CARD_W, CARD_H, 0, CARD_H]));
    const transform = track(cv.getPerspectiveTransform(srcPts, dstPts));
    const dst = track(new cv.Mat(CARD_H, CARD_W, cv.CV_8UC4));
    cv.warpPerspective(
      src,
      dst,
      transform,
      new cv.Size(CARD_W, CARD_H),
      cv.INTER_LINEAR,
      cv.BORDER_CONSTANT,
      new cv.Scalar(255, 255, 255, 255),
    );
    return { width: CARD_W, height: CARD_H, data: new Uint8Array(dst.data) };
  } catch {
    return null;
  } finally {
    for (let i = mats.length - 1; i >= 0; i--) {
      try {
        mats[i].delete();
      } catch {
        /* already released */
      }
    }
  }
}
