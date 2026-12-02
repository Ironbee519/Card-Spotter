import cvModule from "@techstark/opencv-js";
import { centroid, orderCardCorners, pointInPolygon, polygonArea } from "./geometry.ts";
import { isRank, isSuit, LIMITS, scoreRank, scoreSuit, type Library } from "./library.ts";
import { cropImage, indexPairs, segmentAttempts, type CornerParts } from "./segment.ts";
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
  let sawFace = false;
  let best: ScoredRead | undefined;
  let warp: ImageRGBA | undefined;
  let quadsConsidered = 0;
  let quadsKept = 0;

  const found = findCardQuads(cv, image);
  const whole = readCardFace(lib, image);
  const heldClose = Boolean(whole?.accepted && whole.confidence >= 0.78 && whole.rankMargin >= 0.18);
  for (const quad of found.quads) {
    const straightened = warpCard(cv, image, quad);
    if (!straightened || !looksLikeCardFace(straightened)) continue;
    quadsConsidered++;
    // A loose quadrilateral around a tilted card still contains the table.
    // The real card edge is as white as the paper inside it.
    if (!borderMatchesPaper(straightened) || !cornersArePaper(straightened)) continue;
    // A face-down back can have a pale rim and a patterned middle. Leave it alone.
    if (centerLight(straightened) < 0.12) continue;
    quadsKept++;
    sawFace = true;
    if (options.debug && !warp) warp = straightened;
    const read = chooseRead(lib, image, quad, straightened);
    if (read && (!best || read.confidence > best.confidence)) best = read;
    const quadArea = polygonArea(quad) / (image.width * image.height);
    if (read?.accepted && (quadArea > 0.08 || read.confidence >= 0.7)) {
      hits.push({ rank: read.rank, suit: read.suit, confidence: read.confidence, quad });
    }
  }

  // Overlapped on-screen cards are not a clean quadrilateral. Scan bands only
  // when the frame already holds several small cards, so a close-up physical
  // card is not re-read off its pips.
  const frame = image.width * image.height;
  const areas = found.quads.map((quad) => polygonArea(quad));
  const readCloseUp = hits.some((hit) => hit.quad && polygonArea(hit.quad) > frame * 0.12);
  const smallQuads = areas.filter((area) => area > frame * 0.002 && area < frame * 0.05).length;
  if (readCloseUp || heldClose) {
    for (let i = hits.length - 1; i >= 0; i--) {
      const quad = hits[i]?.quad;
      if (quad && polygonArea(quad) < frame * 0.05) hits.splice(i, 1);
    }
  }
  // Coloured on-screen faces are not white paper, so a table of them often
  // leaves no accepted quad. Only then, also accept white pips on red, green,
  // or black. A frame that already has paper cards keeps the stricter read.
  const colouredTable = hits.length === 0;
  const keptBeforeScreen = hits.length;
  const bestBeforeScreen = best;
  if (!heldClose && !readCloseUp && (smallQuads >= 3 || colouredTable)) {
    const bandH = Math.round(image.height * 0.46);
    const step = Math.round(image.height * 0.3);
    for (let y = 0; y < image.height - 30; y += Math.max(40, step)) {
      const region = { x: 0, y, w: image.width, h: Math.min(bandH, image.height - y) };
      for (const extra of readNativeAll(lib, image, region, colouredTable)) {
        if (hits.some((hit) => hit.quad && pointInPolygon(extra.at, hit.quad) && hit.rank === extra.read.rank && hit.suit === extra.read.suit)) continue;
        if (!best || extra.read.confidence > best.confidence) best = extra.read;
        hits.push({ rank: extra.read.rank, suit: extra.read.suit, confidence: extra.read.confidence, quad: extra.quad });
      }
    }
  }
  if (colouredTable) {
    const added = new Set(hits.slice(keptBeforeScreen).map((hit) => `${hit.rank}${hit.suit}`));
    // One blurry pip is not a table. Keep the white-on-colour reads only when
    // several different cards agree, which is what a screen full of cards looks like.
    if (added.size < 3) {
      hits.length = keptBeforeScreen;
      best = bestBeforeScreen;
    }
  }

  // No usable quad (the card may fill the frame). Read the corners straight on.
  // Face cards are busy in the middle, so a white center is not required when
  // nothing else was accepted.
  if (heldClose && whole) {
    hits.length = 0;
    hits.push({ rank: whole.rank, suit: whole.suit, confidence: whole.confidence, quad: null });
  } else if (!hits.length) {
    const read = whole;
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
  else if (sawFace) hint = "unreadable";

  const result: Recognition & { debug?: DebugInfo } = { cards, sawQuadrilateral: sawFace, hint };
  if (options.debug) result.debug = { best, warp, quadsConsidered, quadsKept };
  return result;
}

function chooseRead(lib: Library, image: ImageRGBA, quad: Point[], straightened: ImageRGBA): ScoredRead | null {
  const box = boundsOf(quad, image);
  const native = readNative(lib, image, box);
  const corner = readCorner(lib, image, box);
  const warped = readCardFace(lib, straightened);
  const small = Math.min(box.w, box.h) < 170;
  // Upscaling a tiny on-screen card turns a diamond into a spade-shaped blob.
  // The index at its real size keeps the suit. A close-up physical card keeps
  // the warped corner read, so a pip inside it is not named as another card.
  if (small && native?.accepted) return native;
  if (small && corner?.accepted && warped?.accepted && warped.confidence >= 0.7 && corner.rankMargin > warped.rankMargin + 0.12) return corner;
  if (warped?.accepted && (!small || warped.confidence >= 0.7)) return warped;
  if (small && corner?.accepted) return corner;
  return small ? (native ?? corner ?? warped) : warped;
}

function readCorner(lib: Library, image: ImageRGBA, box: { x: number; y: number; w: number; h: number }): ScoredRead | null {
  if (box.w < 20 || box.h < 28) return null;
  const crop = cropImage(image, box.x, box.y, box.w, box.h);
  let best: ScoredRead | null = null;
  for (const parts of segmentAttempts(crop)) {
    const read = scoreParts(lib, parts);
    if (!read?.accepted) continue;
    if (!best || read.rankMargin > best.rankMargin) best = read;
  }
  return best;
}

function readNative(lib: Library, image: ImageRGBA, box: { x: number; y: number; w: number; h: number }): ScoredRead | null {
  const all = readNativeAll(lib, image, box, false);
  let best: ScoredRead | null = null;
  for (const item of all) {
    if (!best || item.read.confidence > best.confidence) best = item.read;
  }
  return best;
}

function readNativeAll(
  lib: Library,
  image: ImageRGBA,
  box: { x: number; y: number; w: number; h: number },
  relaxed: boolean,
): { read: ScoredRead; quad: Point[]; at: Point }[] {
  if (box.w < 14 || box.h < 18) return [];
  const crop = cropImage(image, box.x, box.y, box.w, box.h);
  const found: { read: ScoredRead; quad: Point[]; at: Point }[] = [];
  for (const pair of indexPairs(crop)) {
    // White-on-colour pips are for an on-screen table. On paper they are the
    // card stock, and a strict read would turn that stock into a wrong rank.
    if (pair.light && !relaxed) continue;
    const read = scoreParts(lib, pair);
    if (!read) continue;
    const colorAgrees = inkAgrees(read.suit, pair.color);
    const runnerClashes = pair.color !== "unknown" && read.suitSecond != null && !inkAgrees(read.suitSecond, pair.color);
    const strict =
      read.confidence >= 0.72 &&
      read.rankMargin >= LIMITS.rankMargin &&
      !(read.rankScore < 0.72 && read.rankMargin < 0.06) &&
      !(pair.color !== "unknown" && !colorAgrees && read.suitMargin < 0.08) &&
      (read.accepted ||
        (colorAgrees &&
          runnerClashes &&
          read.rankScore >= LIMITS.rankMin &&
          read.suitScore >= 0.75 &&
          read.suitMargin >= 0.004));
    // A coloured on-screen face (white rank on red, green, or black) is blurrier
    // than a paper card. Trust it when the rank is clear and the face colour
    // agrees with the suit, even if the suit shape is a near tie.
    const screen =
      relaxed &&
      pair.light &&
      colorAgrees &&
      read.rankScore >= 0.58 &&
      read.rankMargin >= 0.12 &&
      read.suitScore >= 0.66 &&
      read.confidence >= 0.58 &&
      read.suitMargin >= (read.suitScore >= 0.84 ? 0.002 : 0.006);
    if (!strict && !screen) continue;
    const quad = boxQuad(box.x + pair.x - 2, box.y + pair.y - 2, pair.w + 4, pair.h + 4);
    found.push({ read: { ...read, accepted: true }, quad, at: centroid(quad) });
  }
  return found;
}

function boundsOf(quad: Point[], image: ImageRGBA): { x: number; y: number; w: number; h: number } {
  const xs = quad.map((p) => p.x);
  const ys = quad.map((p) => p.y);
  const x = Math.max(0, Math.floor(Math.min(...xs)));
  const y = Math.max(0, Math.floor(Math.min(...ys)));
  const x1 = Math.min(image.width, Math.ceil(Math.max(...xs)));
  const y1 = Math.min(image.height, Math.ceil(Math.max(...ys)));
  return { x, y, w: Math.max(1, x1 - x), h: Math.max(1, y1 - y) };
}

function readCardFace(lib: Library, image: ImageRGBA): ScoredRead | null {
  const attempts = segmentAttempts(image)
    .map((parts) => ({ parts, read: scoreParts(lib, parts) }))
    .filter((attempt): attempt is { parts: CornerParts; read: ScoredRead } => attempt.read !== null);
  attempts.sort((a, b) => b.read.confidence - a.read.confidence);
  const corner = attempts[0]?.read ?? null;
  const guarded = corner && narrowTen(corner, attempts) ? { ...corner, accepted: false } : corner;
  return guarded;
}

function narrowTen(best: ScoredRead, attempts: { parts: CornerParts; read: ScoredRead }[]): boolean {
  // A blurry "10" sometimes loses its "1", and the remaining "0" matches 6, 8, or 9.
  // If another view of the same corner is clearly wider, don't trust the narrow digit.
  if (best.rank !== "6" && best.rank !== "8" && best.rank !== "9") return false;
  const narrow = aspect(attempts[0].parts.rank);
  const widest = Math.max(...attempts.map((attempt) => aspect(attempt.parts.rank)));
  return widest > narrow * 1.22;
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

function inkAgrees(suit: string, color: string): boolean {
  if (color === "red") return suit === "hearts" || suit === "diamonds";
  if (color === "black") return suit === "spades" || suit === "clubs";
  if (color === "blue") return suit === "diamonds";
  if (color === "green") return suit === "clubs";
  return false;
}

function applyColor(
  suit: ReturnType<typeof scoreSuit>,
  color: CornerParts["color"],
): { label: Suit; score: number; margin: number; secondLabel: string | null } {
  if (color === "unknown" || color === "green" || color === "blue" || !isSuit(suit.label)) return suit;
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
        const span = Math.min(imageSpan(other.quad), imageSpan(hit.quad));
        const dx = Math.abs(a.x - b.x);
        const dy = Math.abs(a.y - b.y);
        // The same rank in two suits is one card read twice. Keep the stronger suit.
        if (other.rank === hit.rank) return dx < span * 0.9 && dy < span * 1.4;
        // A corner index and the big centre pip of the same card sit on top of each other.
        return dx < span * 0.5 && dy < span * 1.35;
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

function centerLight(img: ImageRGBA): number {
  const x = Math.round(img.width * 0.28);
  const y = Math.round(img.height * 0.28);
  return lightFraction(img, x, y, Math.round(img.width * 0.44), Math.round(img.height * 0.44));
}

function boxQuad(x: number, y: number, w: number, h: number): Point[] {
  return [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ];
}

type PartialRegion = { x: number; y: number; w: number; h: number };

function findCardQuads(cv: any, image: ImageRGBA): { quads: Point[][]; partials: PartialRegion[] } {
  const mats: any[] = [];
  const track = <T>(mat: T): T => {
    mats.push(mat);
    return mat;
  };
  const quads: Point[][] = [];
  const partials: PartialRegion[] = [];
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
        if (area < frameArea * 0.0016 || area > frameArea * 0.97) {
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
            if (ordered && polygonArea(ordered) > frameArea * 0.0014) {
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
    collectWhiteCards(cv, src, image.width * image.height, quads, partials, track);
  } finally {
    for (let i = mats.length - 1; i >= 0; i--) {
      try {
        mats[i].delete();
      } catch {
        /* already released */
      }
    }
  }
  return { quads: dedupeQuads(quads), partials: trimPartials(partials, quads) };
}

function collectWhiteCards(
  cv: any,
  src: any,
  frameArea: number,
  quads: Point[][],
  partials: PartialRegion[],
  track: <T>(mat: T) => T,
) {
  const channels = track(new cv.MatVector());
  cv.split(src, channels);
  const red = channels.get(0);
  const green = channels.get(1);
  const blue = channels.get(2);
  track(red);
  track(green);
  track(blue);
  const minRG = track(new cv.Mat());
  cv.min(red, green, minRG);
  const minRGB = track(new cv.Mat());
  cv.min(minRG, blue, minRGB);
  const maxRG = track(new cv.Mat());
  cv.max(red, green, maxRG);
  const maxRGB = track(new cv.Mat());
  cv.max(maxRG, blue, maxRGB);
  const chroma = track(new cv.Mat());
  cv.subtract(maxRGB, minRGB, chroma);
  const bright = track(new cv.Mat());
  cv.threshold(minRGB, bright, 176, 255, cv.THRESH_BINARY);
  const dull = track(new cv.Mat());
  cv.threshold(chroma, dull, 58, 255, cv.THRESH_BINARY_INV);
  const white = track(new cv.Mat());
  cv.bitwise_and(bright, dull, white);
  const kernel = track(cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(5, 5)));
  cv.morphologyEx(white, white, cv.MORPH_CLOSE, kernel);
  const contours = track(new cv.MatVector());
  const hierarchy = track(new cv.Mat());
  cv.findContours(white, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
  for (let i = 0; i < contours.size(); i++) {
    const contour = contours.get(i);
    const area = cv.contourArea(contour);
    if (area < frameArea * 0.0008 || area > frameArea * 0.22) {
      contour.delete();
      continue;
    }
    const rect = cv.minAreaRect(contour);
    const quad = rect ? quadFromMinArea(rect) : null;
    if (quad && polygonArea(quad) > frameArea * 0.0014) quads.push(quad);
    else {
      const bounds = cv.boundingRect(contour);
      if (bounds && bounds.width >= 16 && bounds.height >= 20 && bounds.width < bounds.height * 2.8) {
        partials.push({ x: bounds.x, y: bounds.y, w: bounds.width, h: bounds.height });
      }
    }
    contour.delete();
  }
}

function quadFromMinArea(rect: { center: { x: number; y: number }; size: { width: number; height: number }; angle: number }): Point[] | null {
  const short = Math.min(rect.size.width, rect.size.height);
  const long = Math.max(rect.size.width, rect.size.height);
  if (short < 16 || long < 24) return null;
  const aspect = short / long;
  if (aspect < 0.46 || aspect > 0.9) return null;
  const ang = (rect.angle * Math.PI) / 180;
  const cos = Math.cos(ang);
  const sin = Math.sin(ang);
  const hw = rect.size.width / 2;
  const hh = rect.size.height / 2;
  const pts = [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ].map(([x, y]) => ({
    x: rect.center.x + x * cos - y * sin,
    y: rect.center.y + x * sin + y * cos,
  }));
  return orderCardCorners(pts);
}

function trimPartials(partials: PartialRegion[], quads: Point[][]): PartialRegion[] {
  const ranked = [...partials].sort((a, b) => b.w * b.h - a.w * a.h);
  const kept: PartialRegion[] = [];
  for (const region of ranked) {
    const center = { x: region.x + region.w / 2, y: region.y + region.h / 2 };
    if (quads.some((quad) => pointInPolygon(center, quad))) continue;
    const dup = kept.some((other) => Math.hypot(other.x - region.x, other.y - region.y) < 24);
    if (!dup) kept.push(region);
    if (kept.length >= 6) break;
  }
  return kept;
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
    if (kept.length >= 14) break;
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
