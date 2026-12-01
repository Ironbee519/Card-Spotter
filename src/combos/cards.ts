import type { Rank, Suit } from "../vision/types.ts";
import { SUIT_SYMBOL } from "../lib/names.ts";

/** Rank value 0 is a deuce, 12 is an ace. Card id is (value << 2) | suitIndex. */
const VALUE: Record<Rank, number> = {
  "2": 0,
  "3": 1,
  "4": 2,
  "5": 3,
  "6": 4,
  "7": 5,
  "8": 6,
  "9": 7,
  "10": 8,
  J: 9,
  Q: 10,
  K: 11,
  A: 12,
};

const SUIT_INDEX: Record<Suit, number> = {
  clubs: 0,
  diamonds: 1,
  hearts: 2,
  spades: 3,
};

const VALUE_RANK: Rank[] = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];
const INDEX_SUIT: Suit[] = ["clubs", "diamonds", "hearts", "spades"];

export const PICK_RANKS: Rank[] = ["A", "K", "Q", "J", "10", "9", "8", "7", "6", "5", "4", "3", "2"];
export const PICK_SUITS: Suit[] = ["spades", "hearts", "diamonds", "clubs"];

export function cardId(rank: Rank, suit: Suit): number {
  return (VALUE[rank] << 2) | SUIT_INDEX[suit];
}

export function rankOf(id: number): Rank {
  return VALUE_RANK[id >> 2] ?? "2";
}

export function suitOf(id: number): Suit {
  return INDEX_SUIT[id & 3] ?? "clubs";
}

export function cardGlyph(id: number): string {
  return `${rankOf(id)}${SUIT_SYMBOL[suitOf(id)]}`;
}

export function isRedId(id: number): boolean {
  const suit = id & 3;
  return suit === 1 || suit === 2;
}

export function fullDeck(): number[] {
  const ids: number[] = [];
  for (let id = 0; id < 52; id++) ids.push(id);
  return ids;
}
