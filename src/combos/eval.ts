/**
 * Best 5-card hand inside 5, 6, or 7 cards.
 * Score is comparable: a higher number is a stronger hand.
 * Category sits in the top bits, then up to five kickers of 4 bits each.
 */

const rankCount = new Uint8Array(13);
const suitCount = new Uint8Array(4);
const suitMask = new Uint16Array(4);

export const CATEGORIES = [
  "high-card",
  "pair",
  "two-pair",
  "trips",
  "straight",
  "flush",
  "full-house",
  "quads",
  "straight-flush",
] as const;

export type HandCategory = (typeof CATEGORIES)[number];

const CATEGORY_TITLE: Record<HandCategory, string> = {
  "straight-flush": "Straight flush",
  quads: "Four of a kind",
  "full-house": "Full house",
  flush: "Flush",
  straight: "Straight",
  trips: "Three of a kind",
  "two-pair": "Two pair",
  pair: "One pair",
  "high-card": "High card",
};

const RANK_WORD = [
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "jack",
  "queen",
  "king",
  "ace",
];

const RANK_PLURAL = [
  "twos",
  "threes",
  "fours",
  "fives",
  "sixes",
  "sevens",
  "eights",
  "nines",
  "tens",
  "jacks",
  "queens",
  "kings",
  "aces",
];

export function categoryOf(score: number): HandCategory {
  return CATEGORIES[score >>> 20] ?? "high-card";
}

export function categoryTitle(category: HandCategory): string {
  return CATEGORY_TITLE[category];
}

export function handLabel(score: number): string {
  const cat = score >>> 20;
  const a = (score >>> 16) & 15;
  const b = (score >>> 12) & 15;
  if (cat === 8) return a === 12 ? "Royal flush" : `Straight flush, ${RANK_WORD[a]} high`;
  if (cat === 7) return `Four of a kind, ${RANK_PLURAL[a]}`;
  if (cat === 6) return `Full house, ${RANK_PLURAL[a]} full of ${RANK_PLURAL[b]}`;
  if (cat === 5) return `Flush, ${RANK_WORD[a]} high`;
  if (cat === 4) return `Straight, ${RANK_WORD[a]} high`;
  if (cat === 3) return `Three of a kind, ${RANK_PLURAL[a]}`;
  if (cat === 2) return `Two pair, ${RANK_PLURAL[a]} and ${RANK_PLURAL[b]}`;
  if (cat === 1) return `Pair of ${RANK_PLURAL[a]}`;
  return `High card, ${RANK_WORD[a]}`;
}

/** Highest straight's top rank, or -1. A wheel's top rank is the five (3). */
export function bestStraight(mask: number): number {
  let run = 0;
  for (let rank = 12; rank >= 0; rank--) {
    if ((mask & (1 << rank)) !== 0) {
      run++;
      if (run >= 5) return rank + 4;
    } else {
      run = 0;
    }
  }
  if ((mask & 0b1_0000_0000_1111) === 0b1_0000_0000_1111) return 3;
  return -1;
}

function pack(category: number, kickers: number[]): number {
  let score = category;
  for (let i = 0; i < 5; i++) score = (score << 4) | (kickers[i] ?? 0);
  return score;
}

function topRanks(mask: number, count: number, skipA = -1, skipB = -1): number[] {
  const found: number[] = [];
  for (let rank = 12; rank >= 0 && found.length < count; rank--) {
    if (rank === skipA || rank === skipB) continue;
    if ((mask & (1 << rank)) !== 0) found.push(rank);
  }
  return found;
}

/**
 * Score the best 5-card poker hand in `cards[0..n)`.
 * `n` is 5, 6, or 7. Not re-entrant: scratch buffers are shared.
 */
export function scoreCards(cards: ArrayLike<number>, n: number): number {
  rankCount.fill(0);
  suitCount.fill(0);
  suitMask.fill(0);
  let seen = 0;
  for (let i = 0; i < n; i++) {
    const id = cards[i] ?? 0;
    const rank = id >> 2;
    const suit = id & 3;
    rankCount[rank] = (rankCount[rank] ?? 0) + 1;
    suitCount[suit] = (suitCount[suit] ?? 0) + 1;
    suitMask[suit] = (suitMask[suit] ?? 0) | (1 << rank);
    seen |= 1 << rank;
  }

  let straightFlush = -1;
  for (let suit = 0; suit < 4; suit++) {
    if ((suitCount[suit] ?? 0) >= 5) {
      const high = bestStraight(suitMask[suit] ?? 0);
      if (high > straightFlush) straightFlush = high;
    }
  }
  if (straightFlush >= 0) return pack(8, [straightFlush]);

  let quad = -1;
  for (let rank = 12; rank >= 0; rank--) {
    if (rankCount[rank] === 4) {
      quad = rank;
      break;
    }
  }
  if (quad >= 0) {
    const kicker = topRanks(seen, 1, quad);
    return pack(7, [quad, kicker[0] ?? 0]);
  }

  const trips: number[] = [];
  const pairs: number[] = [];
  for (let rank = 12; rank >= 0; rank--) {
    const count = rankCount[rank] ?? 0;
    if (count >= 3) trips.push(rank);
    if (count >= 2) pairs.push(rank);
  }
  if (trips.length > 0) {
    const tripRank = trips[0] ?? 0;
    let pairRank = -1;
    for (const rank of pairs) {
      if (rank !== tripRank) {
        pairRank = rank;
        break;
      }
    }
    if (pairRank >= 0) return pack(6, [tripRank, pairRank]);
  }

  let bestFlush = -1;
  for (let suit = 0; suit < 4; suit++) {
    if ((suitCount[suit] ?? 0) >= 5) {
      const kickers = topRanks(suitMask[suit] ?? 0, 5);
      const score = pack(5, kickers);
      if (score > bestFlush) bestFlush = score;
    }
  }
  if (bestFlush >= 0) return bestFlush;

  const straight = bestStraight(seen);
  if (straight >= 0) return pack(4, [straight]);

  if (trips.length > 0) {
    const tripRank = trips[0] ?? 0;
    const kickers = topRanks(seen, 2, tripRank);
    return pack(3, [tripRank, kickers[0] ?? 0, kickers[1] ?? 0]);
  }

  if (pairs.length >= 2) {
    const high = pairs[0] ?? 0;
    const low = pairs[1] ?? 0;
    const kicker = topRanks(seen, 1, high, low);
    return pack(2, [high, low, kicker[0] ?? 0]);
  }

  if (pairs.length === 1) {
    const pairRank = pairs[0] ?? 0;
    const kickers = topRanks(seen, 3, pairRank);
    return pack(1, [pairRank, kickers[0] ?? 0, kickers[1] ?? 0, kickers[2] ?? 0]);
  }

  return pack(0, topRanks(seen, 5));
}

export function scoreIds(ids: number[]): number {
  return scoreCards(ids, ids.length);
}
