export const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"] as const;
export const SUITS = ["spades", "hearts", "diamonds", "clubs"] as const;

export type Rank = (typeof RANKS)[number];
export type Suit = (typeof SUITS)[number];

export type Point = { x: number; y: number };

export type Glyph = {
  w: number;
  h: number;
  data: Uint8Array;
};

export type ImageRGBA = {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
};

export type CardHit = {
  rank: Rank;
  suit: Suit;
  confidence: number;
  quad: Point[] | null;
};

export type Recognition = {
  cards: CardHit[];
  sawQuadrilateral: boolean;
  hint: "searching" | "unreadable" | "uncertain" | "found";
};

export type GlyphJson = { id: string; w: number; h: number; b64: string };

export type TemplateDoc = {
  version: number;
  ranks: Record<Rank, GlyphJson[]>;
  suits: Record<Suit, GlyphJson[]>;
};
