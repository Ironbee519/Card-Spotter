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

const total = manifest.scenes.reduce((sum, scene) => sum + scene.cards.length, 0);
console.log(`online total: ${correct} correct, ${blank} blank, ${wrong} wrong out of ${total}`);
if (wrong > 0) process.exit(1);
if (correct < 20) {
  console.error("too few on-screen cards were read");
  process.exit(1);
}
console.log("online check passed");
