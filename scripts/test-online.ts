import { readFileSync } from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";
import { layoutFromTracks, stepTracks, type Sighting, type Track } from "../src/combos/assign.ts";
import { rankOf, suitOf } from "../src/combos/cards.ts";
import { loadLibrary } from "../src/vision/library.ts";
import { loadOpenCv, recognizeImage } from "../src/vision/recognize.ts";
import type { ImageRGBA, Rank, Suit } from "../src/vision/types.ts";

function codeOf(rank: Rank, suit: Suit): string {
  const letter = suit === "spades" ? "S" : suit === "hearts" ? "H" : suit === "diamonds" ? "D" : "C";
  return `${rank}${letter}`;
}

function sampleLikeCamera(image: ImageRGBA, settle: boolean): ImageRGBA {
  const scale = Math.min(1, (settle ? 1280 : 1600) / image.width);
  if (scale === 1) return image;
  const width = Math.max(2, Math.round(image.width * scale));
  const height = Math.max(2, Math.round(image.height * scale));
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(image.height - 1, Math.floor((y * image.height) / height));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(image.width - 1, Math.floor((x * image.width) / width));
      const s = (sy * image.width + sx) * 4;
      const d = (y * width + x) * 4;
      data[d] = image.data[s] ?? 0;
      data[d + 1] = image.data[s + 1] ?? 0;
      data[d + 2] = image.data[s + 2] ?? 0;
      data[d + 3] = image.data[s + 3] ?? 255;
    }
  }
  return { width, height, data };
}

function loadPng(file: string): ImageRGBA {
  const png = PNG.sync.read(readFileSync(file));
  return { width: png.width, height: png.height, data: png.data };
}

const manifest = JSON.parse(readFileSync("test/fixtures/online/manifest.json", "utf8")) as {
  scenes: { file: string; cards: string[]; kind: string }[];
};

const cv = await loadOpenCv();
const lib = await loadLibrary();
let correct = 0;
let blank = 0;
let wrong = 0;

for (const scene of manifest.scenes) {
  const image = loadPng(path.join("test/fixtures/online", scene.file));
  const result = recognizeImage(cv, lib, image, { debug: true });
  const expected = new Set(scene.cards);
  const got = result.cards.map((card) => codeOf(card.rank, card.suit));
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
  console.log(`${scene.file}: ${sceneCorrect} correct, ${sceneBlank} blank, ${sceneWrong} wrong, saw ${got.join(" ") || "(nothing)"} hint=${result.hint}`);

  if (scene.kind === "screenshot" && result.cards.length) {
    let tracks: Track[] = [];
    const sights: Sighting[] = result.cards
      .filter((card) => card.quad)
      .map((card) => {
        const xs = card.quad!.map((p) => p.x);
        const ys = card.quad!.map((p) => p.y);
        return {
          rank: card.rank,
          suit: card.suit,
          x: (Math.min(...xs) + Math.max(...xs)) / 2 / image.width,
          y: (Math.min(...ys) + Math.max(...ys)) / 2 / image.height,
          confidence: card.confidence,
        };
      });
    tracks = stepTracks(tracks, sights, true);
    const layout = layoutFromTracks(tracks);
    const hole = layout.hole.map((id) => (id == null ? "-" : codeOf(rankOf(id), suitOf(id)))).join(" ");
    const board = layout.board.map((id) => codeOf(rankOf(id), suitOf(id))).join(" ");
    console.log(`  layout hole [${hole}] board [${board}]`);
  }
}

const peterPath = "test/fixtures/online/peter-zalo-table.png";
const peter = loadPng(peterPath);
const peterExpected = ["8H", "JH", "4S", "KC", "JS"];
for (const [label, settle] of [
  ["photo", false],
  ["live", true],
] as const) {
  const image = sampleLikeCamera(peter, settle);
  const result = recognizeImage(cv, lib, image);
  const got = result.cards.map((card) => codeOf(card.rank, card.suit));
  const seen = new Set<string>();
  let sceneWrong = 0;
  for (const code of got) {
    if (peterExpected.includes(code) && !seen.has(code)) seen.add(code);
    else sceneWrong++;
  }
  const sceneBlank = peterExpected.filter((code) => !seen.has(code));
  const sights: Sighting[] = result.cards
    .filter((card) => card.quad)
    .map((card) => {
      const xs = card.quad!.map((point) => point.x);
      const ys = card.quad!.map((point) => point.y);
      return {
        rank: card.rank,
        suit: card.suit,
        x: (Math.min(...xs) + Math.max(...xs)) / 2 / image.width,
        y: (Math.min(...ys) + Math.max(...ys)) / 2 / image.height,
        confidence: card.confidence,
      };
    });
  const locked = settle ? stepTracks(stepTracks(stepTracks([], sights, false), sights, false), sights, false) : stepTracks([], sights, true);
  const layout = layoutFromTracks(locked);
  const hole = layout.hole.map((id) => (id == null ? "-" : codeOf(rankOf(id), suitOf(id))));
  const board = layout.board.map((id) => codeOf(rankOf(id), suitOf(id)));
  console.log(
    `${peterPath} ${label} ${image.width}x${image.height}: saw ${got.join(" ") || "(nothing)"} hole [${hole.join(" ")}] board [${board.join(" ")}] blank=${sceneBlank.join(",") || "0"} wrong=${sceneWrong}`,
  );
  if (sceneWrong > 0 || sceneBlank.length > 0 || hole.join(" ") !== "KC JS" || board.join(" ") !== "8H JH 4S") {
    console.error("peter table was not read as 8H JH 4S on the board and KC JS in hand");
    process.exit(1);
  }
}
correct += peterExpected.length;

const total = manifest.scenes.reduce((sum, scene) => sum + scene.cards.length, 0) + peterExpected.length;
console.log(`online total: ${correct} correct, ${blank} blank, ${wrong} wrong out of ${total}`);
if (wrong > 0) process.exit(1);
if (correct < 20) {
  console.error("too few on-screen cards were read");
  process.exit(1);
}
console.log("online check passed");
