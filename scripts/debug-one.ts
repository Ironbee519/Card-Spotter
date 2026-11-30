import { readFileSync, writeFileSync } from "node:fs";
import { PNG } from "pngjs";
import { normalizeGlyph, RANK_BOX, SUIT_BOX } from "../src/vision/glyphs.ts";
import { loadLibrary, scoreRank, scoreSuit } from "../src/vision/library.ts";
import { segmentAttempts } from "../src/vision/segment.ts";
import type { Glyph, ImageRGBA } from "../src/vision/types.ts";

const code = process.argv[2] ?? "10H";
const source = code.startsWith("/") ? code : `test/fixtures/cards/${code}.png`;
const png = PNG.sync.read(readFileSync(source));
const data = new Uint8Array(png.data);
for (let i = 0; i < data.length; i += 4) {
  const a = data[i + 3] / 255;
  data[i] = data[i] * a + 255 * (1 - a);
  data[i + 1] = data[i + 1] * a + 255 * (1 - a);
  data[i + 2] = data[i + 2] * a + 255 * (1 - a);
  data[i + 3] = 255;
}
const image: ImageRGBA = { width: png.width, height: png.height, data };
const lib = await loadLibrary();
const attempts = segmentAttempts(image);
console.log(code, "attempts", attempts.length);
attempts.forEach((parts, index) => {
  const rank = scoreRank(parts.rank, lib);
  const suit = scoreSuit(parts.suit, lib);
  console.log(
    `#${index} color=${parts.color} rank ${rank.label} ${rank.score.toFixed(3)} vs ${rank.secondLabel} ${rank.second.toFixed(3)} | suit ${suit.label} ${suit.score.toFixed(3)} vs ${suit.secondLabel} ${suit.second.toFixed(3)} glyph ${parts.rank.w}x${parts.rank.h} / ${parts.suit.w}x${parts.suit.h}`,
  );
  writeGlyph(`/tmp/glyph-${index}-rank.png`, normalizeGlyph(parts.rank, RANK_BOX.w, RANK_BOX.h));
  writeGlyph(`/tmp/glyph-${index}-suit.png`, normalizeGlyph(parts.suit, SUIT_BOX.w, SUIT_BOX.h));
});

function writeGlyph(file: string, g: Glyph) {
  const png = new PNG({ width: g.w, height: g.h });
  for (let i = 0; i < g.data.length; i++) {
    const v = g.data[i] ? 0 : 255;
    png.data[i * 4] = v;
    png.data[i * 4 + 1] = v;
    png.data[i * 4 + 2] = v;
    png.data[i * 4 + 3] = 255;
  }
  writeFileSync(file, PNG.sync.write(png));
}
