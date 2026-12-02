import { chamferScore, dilateGlyph, distanceTransform, erodeGlyph, glyphStats, inkCount, ncc, normalizeGlyph, RANK_BOX, SUIT_BOX } from "./glyphs.ts";
import type { Glyph, GlyphJson, Rank, Suit, TemplateDoc } from "./types.ts";
import { RANKS, SUITS } from "./types.ts";

export type ScoredLabel<T extends string> = {
  label: T;
  score: number;
  second: number;
  secondLabel: T | null;
  margin: number;
};

type Prepared = {
  label: string;
  data: Uint8Array;
  dist: Float32Array;
  sum: number;
  sumSq: number;
};

export type Library = {
  ranks: Prepared[];
  suits: Prepared[];
};

export const LIMITS = {
  rankMin: 0.52,
  suitMin: 0.5,
  rankMargin: 0.04,
  suitMargin: 0.018,
};

export async function loadLibrary(): Promise<Library> {
  const doc = await readTemplateDoc();
  return {
    ranks: prepareGroup(doc.ranks, RANK_BOX.w, RANK_BOX.h),
    suits: prepareGroup(doc.suits, SUIT_BOX.w, SUIT_BOX.h),
  };
}

export function scoreRank(glyph: Glyph, lib: Library): ScoredLabel<Rank> {
  return scoreGlyph(glyph, lib.ranks, RANK_BOX.w, RANK_BOX.h) as ScoredLabel<Rank>;
}

export function scoreSuit(glyph: Glyph, lib: Library): ScoredLabel<Suit> {
  return scoreGlyph(glyph, lib.suits, SUIT_BOX.w, SUIT_BOX.h) as ScoredLabel<Suit>;
}

function scoreGlyph(glyph: Glyph, prepared: Prepared[], boxW: number, boxH: number): ScoredLabel<string> {
  const norm = normalizeGlyph(glyph, boxW, boxH);
  const dist = distanceTransform(norm);
  const stats = glyphStats(norm.data);
  const best = new Map<string, number>();
  for (const tmpl of prepared) {
    const correlation = Math.max(0, ncc(norm.data, tmpl.data, stats.sum, stats.sumSq, tmpl.sum, tmpl.sumSq));
    const chamfer = chamferScore(norm.data, dist, tmpl.data, tmpl.dist);
    const score = correlation * 0.64 + chamfer * 0.36;
    const prev = best.get(tmpl.label) ?? 0;
    if (score > prev) best.set(tmpl.label, score);
  }
  const ordered = [...best.entries()].sort((a, b) => b[1] - a[1]);
  const top = ordered[0] ?? ["?", 0];
  const next = ordered[1];
  const score = top[1];
  const second = next?.[1] ?? 0;
  return {
    label: top[0],
    score,
    second,
    secondLabel: next?.[0] ?? null,
    margin: score - second,
  };
}

function prepareGroup(groups: Record<string, GlyphJson[]>, boxW: number, boxH: number): Prepared[] {
  const prepared: Prepared[] = [];
  for (const [label, glyphs] of Object.entries(groups)) {
    for (const json of glyphs) {
      const decoded = decodeGlyph(json);
      const norm = normalizeGlyph(decoded, boxW, boxH);
      for (const variant of strokeVariants(norm)) {
        const stats = glyphStats(variant.data);
        prepared.push({
          label,
          data: variant.data,
          dist: distanceTransform(variant),
          sum: stats.sum,
          sumSq: stats.sumSq,
        });
      }
    }
  }
  return prepared;
}

function strokeVariants(g: Glyph): Glyph[] {
  const variants = [g];
  const thick = dilateGlyph(g);
  const thin = erodeGlyph(g);
  if (inkCount(thick) > inkCount(g) + 4) variants.push(thick);
  if (inkCount(thin) > 14 && inkCount(thin) + 4 < inkCount(g)) variants.push(thin);
  return variants;
}

function decodeGlyph(json: GlyphJson): Glyph {
  const binary = Uint8Array.from(atob(json.b64), (ch) => ch.charCodeAt(0));
  if (binary.length !== json.w * json.h) {
    throw new Error(`Template ${json.id} has ${binary.length} pixels, expected ${json.w * json.h}`);
  }
  return { w: json.w, h: json.h, data: binary };
}

async function readTemplateDoc(): Promise<TemplateDoc> {
  if (typeof window === "undefined") {
    const { readFileSync } = await import("node:fs");
    const url = new URL("../../public/templates.json", import.meta.url);
    return JSON.parse(readFileSync(url, "utf8")) as TemplateDoc;
  }
  const response = await fetch(`${import.meta.env.BASE_URL}templates.json`);
  if (!response.ok) throw new Error("Could not load the card templates.");
  return (await response.json()) as TemplateDoc;
}

export function isRank(value: string): value is Rank {
  return (RANKS as readonly string[]).includes(value);
}

export function isSuit(value: string): value is Suit {
  return (SUITS as readonly string[]).includes(value);
}
