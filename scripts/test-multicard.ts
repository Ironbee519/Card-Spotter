import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";
import { loadLibrary } from "../src/vision/library.ts";
import { loadOpenCv, recognizeImage } from "../src/vision/recognize.ts";
import type { ImageRGBA, Rank, Suit } from "../src/vision/types.ts";

type CardFile = { code: string; rank: Rank; suit: Suit; image: ImageRGBA };

const SUIT_BY_LETTER: Record<string, Suit> = { S: "spades", H: "hearts", D: "diamonds", C: "clubs" };

function loadCard(code: string): CardFile {
  const suit = SUIT_BY_LETTER[code.slice(-1)]!;
  const rank = code.slice(0, -1) as Rank;
  const png = PNG.sync.read(readFileSync(path.resolve("test/fixtures/cards", `${code}.png`)));
  return { code, rank, suit, image: { width: png.width, height: png.height, data: png.data } };
}

function clamp(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function felt(width: number, height: number, kind: "felt" | "wood" | "gray"): Uint8Array {
  const bg = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const n = ((x * 13 + y * 7) % 17) - 8;
      if (kind === "felt") {
        bg[i] = clamp(18 + n);
        bg[i + 1] = clamp(64 + n);
        bg[i + 2] = clamp(40 + n);
      } else if (kind === "wood") {
        bg[i] = clamp(96 + Math.sin(y / 9) * 8 + n);
        bg[i + 1] = clamp(60 + n);
        bg[i + 2] = clamp(34 + n);
      } else {
        bg[i] = clamp(150 + n);
        bg[i + 1] = clamp(148 + n);
        bg[i + 2] = clamp(144 + n);
      }
      bg[i + 3] = 255;
    }
  }
  return bg;
}

function paste(cv: any, scene: Uint8Array, width: number, height: number, card: ImageRGBA, cx: number, cy: number, angleDeg: number, cardWidth: number) {
  const dw = cardWidth;
  const dh = dw * (card.height / card.width);
  const angle = (angleDeg * Math.PI) / 180;
  const local = [
    [-dw / 2, -dh / 2],
    [dw / 2, -dh / 2],
    [dw / 2, dh / 2],
    [-dw / 2, dh / 2],
  ].map(([x, y]) => ({
    x: cx + x * Math.cos(angle) - y * Math.sin(angle),
    y: cy + x * Math.sin(angle) + y * Math.cos(angle),
  }));
  const src = cv.matFromArray(card.height, card.width, cv.CV_8UC4, card.data);
  const srcPts = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, card.width, 0, card.width, card.height, 0, card.height]);
  const dstPts = cv.matFromArray(4, 1, cv.CV_32FC2, local.flatMap((p) => [p.x, p.y]));
  const transform = cv.getPerspectiveTransform(srcPts, dstPts);
  const warped = new cv.Mat(height, width, cv.CV_8UC4, new cv.Scalar(0, 0, 0, 0));
  cv.warpPerspective(src, warped, transform, new cv.Size(width, height), cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(0, 0, 0, 0));
  const fg = warped.data as Uint8Array;
  for (let i = 0; i < scene.length; i += 4) {
    const a = fg[i + 3] / 255;
    if (a <= 0) continue;
    scene[i] = clamp(fg[i] * a + scene[i] * (1 - a));
    scene[i + 1] = clamp(fg[i + 1] * a + scene[i + 1] * (1 - a));
    scene[i + 2] = clamp(fg[i + 2] * a + scene[i + 2] * (1 - a));
    scene[i + 3] = 255;
  }
  src.delete();
  srcPts.delete();
  dstPts.delete();
  transform.delete();
  warped.delete();
}

type Placed = { code: string; x: number; y: number; angle: number };

function sceneOf(cv: any, cards: Map<string, CardFile>, placed: Placed[], kind: "felt" | "wood" | "gray", cardWidth: number, file?: string, size = { width: 980, height: 1400 }): ImageRGBA {
  const width = size.width;
  const height = size.height;
  const image = felt(width, height, kind);
  for (const spot of placed) {
    const card = cards.get(spot.code);
    if (!card) throw new Error(spot.code);
    paste(cv, image, width, height, card.image, spot.x * width, spot.y * height, spot.angle, cardWidth);
  }
  if (file) {
    const png = new PNG({ width, height });
    png.data.set(image);
    writeFileSync(file, PNG.sync.write(png));
  }
  return { width, height, data: image };
}

const board = ["QS", "JS", "2H", "4D", "9S"];
const hand = ["AS", "KS"];
const cv = await loadOpenCv();
const lib = await loadLibrary();
const cards = new Map([...board, ...hand].map((code) => [code, loadCard(code)]));

function row(codes: string[], y: number, tilt: number, overlap: number): Placed[] {
  const start = 0.14;
  const step = (0.72 / Math.max(1, codes.length - 1)) * (1 - overlap);
  return codes.map((code, index) => ({
    code,
    x: start + index * step,
    y,
    angle: tilt === 0 ? 0 : (index % 2 === 0 ? -tilt : tilt),
  }));
}

const wide = { width: 1280, height: 720 };
const setups: { name: string; placed: Placed[]; kind: "felt" | "wood" | "gray"; width: number; save?: string; size?: { width: number; height: number } }[] = [
  { name: "felt-straight", kind: "felt", width: 150, placed: [...row(board, 0.28, 0, 0), ...row(hand, 0.76, 0, 0)], save: "/tmp/scene-river.png" },
  { name: "wood-tilt", kind: "wood", width: 148, placed: [...row(board, 0.28, 11, 0), ...row(hand, 0.76, 8, 0)] },
  { name: "gray-straight", kind: "gray", width: 150, placed: [...row(board, 0.3, 0, 0), ...row(hand, 0.78, 0, 0)] },
  { name: "felt-overlap", kind: "felt", width: 168, placed: [...row(board, 0.28, 6, 0.18), ...row(hand, 0.76, 4, 0)] },
  { name: "felt-flop", kind: "felt", width: 170, placed: [...row(board.slice(0, 3), 0.3, 7, 0), ...row(hand, 0.76, 5, 0)] },
  { name: "wide-flop", kind: "felt", width: 150, size: wide, placed: [...row(board.slice(0, 3), 0.28, 5, 0), ...row(hand, 0.74, 4, 0)], save: "/tmp/scene-flop.png" },
  { name: "wide-river", kind: "felt", width: 148, size: wide, placed: [...row(board, 0.28, 4, 0), ...row(hand, 0.74, 4, 0)], save: "/tmp/scene-river.png" },
];

let correct = 0;
let blank = 0;
let wrong = 0;
for (const setup of setups) {
  const image = sceneOf(cv, cards, setup.placed, setup.kind, setup.width, setup.save, setup.size);
  const result = recognizeImage(cv, lib, image);
  const expected = new Set(setup.placed.map((spot) => spot.code));
  const got = result.cards.map((card) => `${card.rank}${card.suit === "spades" ? "S" : card.suit === "hearts" ? "H" : card.suit === "diamonds" ? "D" : "C"}`);
  const seen = new Set<string>();
  let sceneCorrect = 0;
  let sceneWrong = 0;
  for (const code of got) {
    if (expected.has(code) && !seen.has(code)) {
      sceneCorrect++;
      seen.add(code);
    } else if (!expected.has(code)) sceneWrong++;
  }
  const sceneBlank = expected.size - sceneCorrect;
  correct += sceneCorrect;
  blank += sceneBlank;
  wrong += sceneWrong;
  console.log(`${setup.name}: ${sceneCorrect} correct, ${sceneBlank} blank, ${sceneWrong} wrong, saw ${got.join(" ") || "(nothing)"}`);
}
const total = setups.reduce((sum, setup) => sum + setup.placed.length, 0);
console.log(`multi-card total: ${correct} correct, ${blank} blank, ${wrong} wrong out of ${total}`);
if (wrong > 0) {
  console.error("a card was named wrong");
  process.exit(1);
}
if (correct < 12) {
  console.error("too few cards were read");
  process.exit(1);
}
console.log("multi-card check passed");
