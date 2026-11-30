import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import { loadLibrary } from "../src/vision/library.ts";
import { loadOpenCv, recognizeImage } from "../src/vision/recognize.ts";
import type { ImageRGBA, Rank, Suit } from "../src/vision/types.ts";

type CardFile = { code: string; rank: Rank; suit: Suit; image: ImageRGBA };

const SUIT_BY_LETTER: Record<string, Suit> = {
  S: "spades",
  H: "hearts",
  D: "diamonds",
  C: "clubs",
};

type Scene = {
  name: string;
  angle: number;
  cardWidth: number;
  brightness: number;
  blur: number;
  perspective: number;
  background: "felt" | "wood" | "gray";
};

const SCENES: Scene[] = [
  { name: "easy", angle: 7, cardWidth: 430, brightness: 1, blur: 0, perspective: 0, background: "felt" },
  { name: "turned", angle: -26, cardWidth: 400, brightness: 0.95, blur: 0, perspective: 10, background: "felt" },
  { name: "sideways", angle: 86, cardWidth: 390, brightness: 1, blur: 0, perspective: 6, background: "wood" },
  { name: "pale", angle: 11, cardWidth: 420, brightness: 1, blur: 0, perspective: 8, background: "gray" },
  { name: "dim", angle: 14, cardWidth: 360, brightness: 0.62, blur: 1.1, perspective: 16, background: "felt" },
];

function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function loadCards(): CardFile[] {
  const dir = path.resolve("test/fixtures/cards");
  return readdirSync(dir)
    .filter((name) => name.endsWith(".png"))
    .sort()
    .map((name) => {
      const code = name.replace(".png", "");
      const suit = SUIT_BY_LETTER[code.slice(-1)];
      const rank = code.slice(0, -1) as Rank;
      const png = PNG.sync.read(readFileSync(path.join(dir, name)));
      return { code, rank, suit, image: { width: png.width, height: png.height, data: png.data } };
    });
}

function composite(
  cv: any,
  card: ImageRGBA,
  scene: Scene,
  seed: number,
): ImageRGBA {
  const rng = mulberry32(seed);
  const width = 760;
  const height = 1020;
  const bg = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const n = (rng() - 0.5) * 22;
      const i = (y * width + x) * 4;
      if (scene.background === "felt") {
        bg[i] = clamp(16 + n);
        bg[i + 1] = clamp(62 + n + (y / height) * 10);
        bg[i + 2] = clamp(40 + n);
      } else if (scene.background === "wood") {
        const stripe = Math.sin(y / 9) * 10;
        bg[i] = clamp(92 + stripe + n);
        bg[i + 1] = clamp(58 + stripe * 0.4 + n);
        bg[i + 2] = clamp(32 + n * 0.4);
      } else {
        bg[i] = clamp(168 + n);
        bg[i + 1] = clamp(166 + n);
        bg[i + 2] = clamp(160 + n);
      }
      bg[i + 3] = 255;
    }
  }

  const dw = scene.cardWidth;
  const dh = dw * (card.height / card.width);
  const angle = (scene.angle * Math.PI) / 180;
  const cx = width * 0.5 + (rng() - 0.5) * 30;
  const cy = height * 0.48 + (rng() - 0.5) * 30;
  const local = [
    [-dw / 2, -dh / 2],
    [dw / 2, -dh / 2],
    [dw / 2, dh / 2],
    [-dw / 2, dh / 2],
  ].map(([x, y]) => {
    const jx = x + (rng() - 0.5) * 2 * scene.perspective;
    const jy = y + (rng() - 0.5) * 2 * scene.perspective;
    return {
      x: cx + jx * Math.cos(angle) - jy * Math.sin(angle),
      y: cy + jx * Math.sin(angle) + jy * Math.cos(angle),
    };
  });

  const mats: any[] = [];
  const track = <T>(mat: T): T => {
    mats.push(mat);
    return mat;
  };
  try {
    const src = track(cv.matFromArray(card.height, card.width, cv.CV_8UC4, card.data));
    const srcPts = track(
      cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, card.width, 0, card.width, card.height, 0, card.height]),
    );
    const dstPts = track(
      cv.matFromArray(4, 1, cv.CV_32FC2, [
        local[0].x,
        local[0].y,
        local[1].x,
        local[1].y,
        local[2].x,
        local[2].y,
        local[3].x,
        local[3].y,
      ]),
    );
    const transform = track(cv.getPerspectiveTransform(srcPts, dstPts));
    const warped = track(new cv.Mat(height, width, cv.CV_8UC4, new cv.Scalar(0, 0, 0, 0)));
    cv.warpPerspective(src, warped, transform, new cv.Size(width, height), cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(0, 0, 0, 0));
    const fg = warped.data as Uint8Array;
    const out = new Uint8Array(bg);
    for (let i = 0; i < out.length; i += 4) {
      const a = fg[i + 3] / 255;
      if (a <= 0) continue;
      const gain = scene.brightness;
      out[i] = clamp(fg[i] * a * gain + out[i] * (1 - a));
      out[i + 1] = clamp(fg[i + 1] * a * gain + out[i + 1] * (1 - a));
      out[i + 2] = clamp(fg[i + 2] * a * gain + out[i + 2] * (1 - a));
      out[i + 3] = 255;
    }
    if (scene.blur > 0) {
      const mat = track(cv.matFromArray(height, width, cv.CV_8UC4, out));
      const blurred = track(new cv.Mat());
      const k = scene.blur > 0.8 ? 5 : 3;
      cv.GaussianBlur(mat, blurred, new cv.Size(k, k), scene.blur);
      return { width, height, data: new Uint8Array(blurred.data) };
    }
    return { width, height, data: out };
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

function onWhite(card: ImageRGBA): ImageRGBA {
  const data = new Uint8Array(card.data);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255;
    data[i] = data[i] * a + 255 * (1 - a);
    data[i + 1] = data[i + 1] * a + 255 * (1 - a);
    data[i + 2] = data[i + 2] * a + 255 * (1 - a);
    data[i + 3] = 255;
  }
  return { width: card.width, height: card.height, data };
}

function clamp(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function blankCard(cv: any): ImageRGBA {
  const width = 760;
  const height = 1020;
  const bg = new Uint8Array(width * height * 4);
  for (let i = 0; i < bg.length; i += 4) {
    bg[i] = 20;
    bg[i + 1] = 70;
    bg[i + 2] = 46;
    bg[i + 3] = 255;
  }
  const mat = cv.matFromArray(height, width, cv.CV_8UC4, bg);
  cv.rectangle(mat, new cv.Point(180, 160), new cv.Point(560, 760), new cv.Scalar(248, 246, 242, 255), -1);
  const data = new Uint8Array(mat.data);
  mat.delete();
  return { width, height, data };
}

function noiseImage(): ImageRGBA {
  const width = 640;
  const height = 800;
  const data = new Uint8Array(width * height * 4);
  let s = 99;
  for (let i = 0; i < data.length; i += 4) {
    s = (s * 1103515245 + 12345) >>> 0;
    data[i] = s & 255;
    data[i + 1] = (s >>> 8) & 255;
    data[i + 2] = (s >>> 16) & 255;
    data[i + 3] = 255;
  }
  return { width, height, data };
}

const failures: string[] = [];
let checked = 0;

function expectCard(label: string, result: ReturnType<typeof recognizeImage>, rank: Rank, suit: Suit, allowMiss: boolean) {
  checked++;
  const hit = result.cards[0];
  if (!hit) {
    const why = result.debug?.best
      ? `best ${result.debug.best.rank}${result.debug.best.suit} r=${result.debug.best.rankScore.toFixed(2)}/${result.debug.best.rankSecond} m=${result.debug.best.rankMargin.toFixed(2)} s=${result.debug.best.suitScore.toFixed(2)}/${result.debug.best.suitSecond} m=${result.debug.best.suitMargin.toFixed(2)} color=${result.debug.best.color} accepted=${result.debug.best.accepted}`
      : `hint=${result.hint} quad=${result.sawQuadrilateral}`;
    if (!allowMiss) failures.push(`MISS ${label} — ${why}`);
    return;
  }
  if (hit.rank !== rank || hit.suit !== suit) {
    failures.push(`WRONG ${label} — saw ${hit.rank} of ${hit.suit} (${hit.confidence.toFixed(2)})`);
  }
}

function expectNone(label: string, result: ReturnType<typeof recognizeImage>) {
  checked++;
  if (result.cards.length) {
    const hit = result.cards[0];
    failures.push(`FALSE ${label} — saw ${hit.rank} of ${hit.suit} (${hit.confidence.toFixed(2)})`);
  }
}

const only = process.env.ONLY?.split(",") ?? null;
const scenes = process.env.SCENES?.split(",") ?? null;

const cards = loadCards().filter((card) => !only || only.includes(card.code));
const cv = await loadOpenCv();
const lib = await loadLibrary();
console.log(`cards ${cards.length}, templates ready`);

let savedWarp = false;
for (const scene of SCENES.filter((item) => !scenes || scenes.includes(item.name))) {
  let misses = 0;
  let hits = 0;
  let sceneMin = 1;
  let minRankMargin = 1;
  let minSuitMargin = 1;
  const allowMiss = scene.name === "dim" || scene.name === "pale";
  for (const [index, card] of cards.entries()) {
    const seededIndex = process.env.INDEX ? Number(process.env.INDEX) : index;
    const image = composite(cv, card.image, scene, 1000 + seededIndex * 17 + scene.name.length * 13);
    const debug = true;
    const result = recognizeImage(cv, lib, image, { debug });
    if ((!savedWarp && result.debug?.warp) || (process.env.DUMP === card.code && result.debug?.warp)) {
      const png = new PNG({ width: result.debug.warp.width, height: result.debug.warp.height });
      png.data.set(result.debug.warp.data);
      const file = `/tmp/warp-${scene.name}-${card.code}.png`;
      writeFileSync(file, PNG.sync.write(png));
      const scenePng = new PNG({ width: image.width, height: image.height });
      scenePng.data.set(image.data);
      writeFileSync(`/tmp/scene-${scene.name}-${card.code}.png`, PNG.sync.write(scenePng));
      savedWarp = true;
      console.log("wrote", file, result.debug.best, "quads", result.debug.quadsConsidered, "kept", result.debug.quadsKept);
    }
    const before = failures.length;
    expectCard(`${scene.name} ${card.code}`, result, card.rank, card.suit, allowMiss);
    if (result.cards[0]?.rank === card.rank && result.cards[0]?.suit === card.suit) {
      hits++;
      const score = result.cards[0].confidence;
      if (score < sceneMin) sceneMin = score;
      const detail = result.debug?.best;
      if (detail) {
        if (detail.rankMargin < minRankMargin) minRankMargin = detail.rankMargin;
        if (detail.suitMargin < minSuitMargin) minSuitMargin = detail.suitMargin;
      }
    } else if (result.cards.length === 0) misses++;
    if (failures.length === before && allowMiss && result.cards.length === 0) {
      /* counted above */
    }
  }
  console.log(
    `scene ${scene.name}: ${hits} correct, ${misses} misses, ${failures.length} failures, min conf ${sceneMin.toFixed(3)} rank-margin ${minRankMargin.toFixed(3)} suit-margin ${minSuitMargin.toFixed(3)}`,
  );
}

if (!scenes || scenes.includes("flat")) {
  for (const card of cards) {
    const result = recognizeImage(cv, lib, onWhite(card.image), { debug: true });
    expectCard(`flat ${card.code}`, result, card.rank, card.suit, false);
  }
  console.log(`flat done, ${failures.length} failures`);
}

if (!only) {
  expectNone("blank card", recognizeImage(cv, lib, blankCard(cv), { debug: true }));
  expectNone("noise", recognizeImage(cv, lib, noiseImage(), { debug: true }));
  const felt = composite(
    cv,
    cards[0].image,
    { name: "tiny", angle: 4, cardWidth: 70, brightness: 1, blur: 0, perspective: 0, background: "felt" },
    5,
  );
  const tiny = recognizeImage(cv, lib, felt, { debug: true });
  if (tiny.cards.length && (tiny.cards[0].rank !== cards[0].rank || tiny.cards[0].suit !== cards[0].suit)) {
    failures.push(`WRONG tiny — saw ${tiny.cards[0].rank} of ${tiny.cards[0].suit}`);
  }
  checked++;
}

const samples: Array<[string, Rank, Suit]> = [
  ["public/samples/ace-of-spades.jpg", "A", "spades"],
  ["public/samples/ten-of-hearts.jpg", "10", "hearts"],
  ["public/samples/queen-of-diamonds.jpg", "Q", "diamonds"],
];
for (const [file, rank, suit] of samples) {
  if (!existsSync(file)) continue;
  const decoded = jpeg.decode(readFileSync(file), { useTArray: true, formatAsRGBA: true });
  const result = recognizeImage(
    cv,
    lib,
    { width: decoded.width, height: decoded.height, data: decoded.data },
    { debug: true },
  );
  expectCard(`sample ${file}`, result, rank, suit, false);
}
console.log(`checked ${checked}`);
if (failures.length) {
  console.log(failures.slice(0, 40).join("\n"));
  console.log(`${failures.length} failures`);
  process.exit(1);
}
console.log("all recognition checks passed");
