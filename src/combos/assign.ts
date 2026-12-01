import { cardId } from "./cards.ts";
import type { Rank, Suit } from "../vision/types.ts";

export type Sighting = {
  rank: Rank;
  suit: Suit;
  /** 0 is the left or top of the frame, 1 is the right or bottom. */
  x: number;
  y: number;
  confidence: number;
};

export type Track = {
  rank: Rank;
  suit: Suit;
  x: number;
  y: number;
  confidence: number;
  frames: number;
  misses: number;
  locked: boolean;
  role: "auto" | "hole" | "board";
  removed: boolean;
};

export type Layout = {
  hole: [number | null, number | null];
  board: number[];
};

const LOCK_FRAMES = 3;
const FORGET_MISSES = 4;
/** A gap this large, as a fraction of the frame height, separates the hand from the board. */
const HAND_GAP = 0.08;

export function cardKey(rank: Rank, suit: Suit): string {
  return `${rank}${suit}`;
}

export function stepTracks(tracks: Track[], sights: Sighting[], lockNow = false): Track[] {
  const next = tracks.map((track) => ({ ...track }));
  const seen = new Set<number>();
  for (const sight of sights) {
    let index = next.findIndex((track) => track.rank === sight.rank && track.suit === sight.suit);
    if (index < 0) {
      next.push({
        rank: sight.rank,
        suit: sight.suit,
        x: sight.x,
        y: sight.y,
        confidence: sight.confidence,
        frames: 0,
        misses: 0,
        locked: false,
        role: "auto",
        removed: false,
      });
      index = next.length - 1;
    }
    const track = next[index];
    if (!track) continue;
    track.x = sight.x;
    track.y = sight.y;
    track.confidence = sight.confidence;
    track.misses = 0;
    if (!track.locked) {
      track.frames += lockNow ? LOCK_FRAMES : 1;
      if (track.frames >= LOCK_FRAMES) track.locked = true;
    }
    seen.add(index);
  }
  for (let i = 0; i < next.length; i++) {
    if (!seen.has(i)) next[i]!.misses += 1;
  }
  return next.filter((track) => track.locked || track.misses < FORGET_MISSES);
}

export function layoutFromTracks(tracks: Track[]): Layout {
  const active = tracks.filter((track) => track.locked && !track.removed);
  const hole: Track[] = active.filter((track) => track.role === "hole");
  const board: Track[] = active.filter((track) => track.role === "board");
  const auto = active.filter((track) => track.role === "auto").sort((a, b) => b.y - a.y);

  if (auto.length >= 3) {
    let split = 0;
    const look = Math.min(2, auto.length - 1);
    for (let i = 0; i < look; i++) {
      const lower = auto[i];
      const higher = auto[i + 1];
      if (lower && higher && lower.y - higher.y >= HAND_GAP) {
        split = i + 1;
        break;
      }
    }
    const room = Math.max(0, 2 - hole.length);
    if (split > 0 && room > 0) {
      const take = Math.min(split, room);
      hole.push(...auto.slice(0, take));
      board.push(...auto.slice(take));
    } else {
      board.push(...auto);
    }
  } else {
    const low = auto.filter((track) => track.y >= 0.58);
    const high = auto.filter((track) => track.y < 0.58);
    const room = Math.max(0, 2 - hole.length);
    hole.push(...low.slice(0, room));
    board.push(...high, ...low.slice(room));
  }

  hole.sort((a, b) => a.x - b.x);
  board.sort((a, b) => a.x - b.x);
  return {
    hole: [hole[0] ? cardId(hole[0].rank, hole[0].suit) : null, hole[1] ? cardId(hole[1].rank, hole[1].suit) : null],
    board: board.slice(0, 5).map((track) => cardId(track.rank, track.suit)),
  };
}

export function setTrackRole(tracks: Track[], rank: Rank, suit: Suit, role: "hole" | "board" | "removed"): Track[] {
  return tracks.map((track) => {
    if (track.rank !== rank || track.suit !== suit) return track;
    if (role === "removed") return { ...track, removed: true };
    return { ...track, removed: false, role, locked: true, frames: Math.max(track.frames, LOCK_FRAMES) };
  });
}
