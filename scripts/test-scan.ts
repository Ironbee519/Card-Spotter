import assert from "node:assert/strict";
import { layoutFromTracks, setTrackRole, stepTracks, type Sighting, type Track } from "../src/combos/assign.ts";
import { cardId } from "../src/combos/cards.ts";
import type { Rank, Suit } from "../src/vision/types.ts";

const id = (rank: Rank, suit: Suit) => cardId(rank, suit);

function see(rank: Rank, suit: Suit, x: number, y: number): Sighting {
  return { rank, suit, x, y, confidence: 0.9 };
}

function lock(sights: Sighting[]): Track[] {
  let tracks: Track[] = [];
  for (let i = 0; i < 3; i++) tracks = stepTracks(tracks, sights);
  return tracks;
}

const failures: string[] = [];
function check(name: string, fn: () => void) {
  try {
    fn();
    console.log("ok", name);
  } catch (error) {
    failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    console.error("FAIL", name);
  }
}

check("a card locks only after three matching frames", () => {
  const sight = [see("A", "spades", 0.5, 0.8)];
  let tracks = stepTracks([], sight);
  assert.equal(tracks[0]?.locked, false);
  tracks = stepTracks(tracks, sight);
  assert.equal(tracks[0]?.locked, false);
  tracks = stepTracks(tracks, sight);
  assert.equal(tracks[0]?.locked, true);
  assert.equal(layoutFromTracks(tracks).hole[0], id("A", "spades"));
});

check("one uncertain frame is forgotten and never filled in", () => {
  let tracks = stepTracks([], [see("K", "hearts", 0.2, 0.3)]);
  tracks = stepTracks(tracks, []);
  tracks = stepTracks(tracks, []);
  tracks = stepTracks(tracks, []);
  tracks = stepTracks(tracks, []);
  assert.equal(tracks.length, 0);
  assert.deepEqual(layoutFromTracks(tracks).board, []);
});

check("a photo locks the cards immediately", () => {
  const tracks = stepTracks([], [see("Q", "diamonds", 0.4, 0.7)], true);
  assert.equal(tracks[0]?.locked, true);
});

check("two low cards are the hand and the row above is the board, left to right", () => {
  const tracks = lock([
    see("Q", "spades", 0.15, 0.32),
    see("J", "spades", 0.32, 0.33),
    see("2", "hearts", 0.5, 0.31),
    see("4", "diamonds", 0.68, 0.34),
    see("9", "spades", 0.85, 0.32),
    see("A", "spades", 0.35, 0.78),
    see("K", "spades", 0.62, 0.8),
  ]);
  const layout = layoutFromTracks(tracks);
  assert.deepEqual(layout.hole, [id("A", "spades"), id("K", "spades")]);
  assert.deepEqual(layout.board, [id("Q", "spades"), id("J", "spades"), id("2", "hearts"), id("4", "diamonds"), id("9", "spades")]);
});

check("one card below a row is the hand and the row stays the board", () => {
  const tracks = lock([
    see("Q", "spades", 0.2, 0.3),
    see("J", "spades", 0.5, 0.31),
    see("2", "hearts", 0.8, 0.29),
    see("K", "spades", 0.78, 0.76),
  ]);
  const layout = layoutFromTracks(tracks);
  assert.deepEqual(layout.hole, [id("K", "spades"), null]);
  assert.deepEqual(layout.board, [id("Q", "spades"), id("J", "spades"), id("2", "hearts")]);
});

check("a single row of five cards stays on the board", () => {
  const tracks = lock([
    see("A", "hearts", 0.2, 0.4),
    see("K", "clubs", 0.4, 0.42),
    see("Q", "diamonds", 0.6, 0.39),
    see("J", "spades", 0.75, 0.41),
    see("10", "hearts", 0.9, 0.4),
  ]);
  const layout = layoutFromTracks(tracks);
  assert.deepEqual(layout.hole, [null, null]);
  assert.equal(layout.board.length, 5);
  assert.equal(layout.board[0], id("A", "hearts"));
  assert.equal(layout.board[4], id("10", "hearts"));
});

check("the user can move a board card into the hand or remove it", () => {
  let tracks = lock([
    see("A", "spades", 0.2, 0.3),
    see("K", "spades", 0.5, 0.3),
    see("Q", "hearts", 0.8, 0.3),
  ]);
  tracks = setTrackRole(tracks, "A", "spades", "hole");
  let layout = layoutFromTracks(tracks);
  assert.equal(layout.hole[0], id("A", "spades"));
  assert.equal(layout.board.length, 2);
  tracks = setTrackRole(tracks, "A", "spades", "removed");
  layout = layoutFromTracks(tracks);
  assert.equal(layout.hole[0], null);
  assert.equal(layout.board.includes(id("A", "spades")), false);
});

if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log("all scan checks passed");
