import assert from "node:assert/strict";
import { cardId } from "../src/combos/cards.ts";
import { analyze, formatPct } from "../src/combos/enumerate.ts";
import { bestStraight, handLabel, scoreIds } from "../src/combos/eval.ts";
import type { Rank, Suit } from "../src/vision/types.ts";

const c = (rank: Rank, suit: Suit) => cardId(rank, suit);

function combosOf(n: number): number {
  return (n * (n - 1)) / 2;
}

function naiveBest(ids: number[]): number {
  let best = -1;
  const n = ids.length;
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      for (let c0 = b + 1; c0 < n; c0++) {
        for (let d = c0 + 1; d < n; d++) {
          for (let e = d + 1; e < n; e++) {
            const score = score5([ids[a] ?? 0, ids[b] ?? 0, ids[c0] ?? 0, ids[d] ?? 0, ids[e] ?? 0]);
            if (score > best) best = score;
          }
        }
      }
    }
  }
  if (n === 5) return score5(ids);
  return best;
}

function score5(ids: number[]): number {
  const ranks = ids.map((id) => id >> 2).sort((a, b) => b - a);
  const suits = ids.map((id) => id & 3);
  const flush = suits.every((suit) => suit === suits[0]);
  const counts = new Map<number, number>();
  for (const rank of ranks) counts.set(rank, (counts.get(rank) ?? 0) + 1);
  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  let mask = 0;
  for (const rank of ranks) mask |= 1 << rank;
  const straight = bestStraight(mask);
  const pack = (cat: number, ks: number[]) => {
    let score = cat;
    for (let i = 0; i < 5; i++) score = (score << 4) | (ks[i] ?? 0);
    return score;
  };
  if (flush && straight >= 0) return pack(8, [straight]);
  if (groups[0]?.[1] === 4) return pack(7, [groups[0][0], groups[1]?.[0] ?? 0]);
  if (groups[0]?.[1] === 3 && groups[1]?.[1] === 2) return pack(6, [groups[0][0], groups[1][0]]);
  if (flush) return pack(5, ranks);
  if (straight >= 0) return pack(4, [straight]);
  if (groups[0]?.[1] === 3) return pack(3, [groups[0][0], groups[1]?.[0] ?? 0, groups[2]?.[0] ?? 0]);
  if (groups[0]?.[1] === 2 && groups[1]?.[1] === 2) return pack(2, [groups[0][0], groups[1][0], groups[2]?.[0] ?? 0]);
  if (groups[0]?.[1] === 2) return pack(1, [groups[0][0], groups[1]?.[0] ?? 0, groups[2]?.[0] ?? 0, groups[3]?.[0] ?? 0]);
  return pack(0, ranks);
}

const failures: string[] = [];
function check(name: string, fn: () => void) {
  try {
    fn();
    console.log("ok", name);
  } catch (error) {
    failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    console.error("FAIL", name, error);
  }
}

check("wheel straight is five high and loses to a six high straight", () => {
  const wheel = scoreIds([c("A", "spades"), c("2", "hearts"), c("3", "clubs"), c("4", "diamonds"), c("5", "spades")]);
  const six = scoreIds([c("6", "spades"), c("5", "hearts"), c("4", "clubs"), c("3", "diamonds"), c("2", "spades")]);
  assert.equal(handLabel(wheel), "Straight, five high");
  assert.equal(handLabel(six), "Straight, six high");
  assert.ok(six > wheel);
});

check("royal flush beats a king-high straight flush", () => {
  const royal = scoreIds([c("A", "hearts"), c("K", "hearts"), c("Q", "hearts"), c("J", "hearts"), c("10", "hearts")]);
  const king = scoreIds([c("K", "spades"), c("Q", "spades"), c("J", "spades"), c("10", "spades"), c("9", "spades")]);
  assert.equal(handLabel(royal), "Royal flush");
  assert.ok(royal > king);
});

check("full house kickers and quads", () => {
  const acesFull = scoreIds([c("A", "spades"), c("A", "hearts"), c("A", "clubs"), c("K", "diamonds"), c("K", "spades")]);
  const kingsFull = scoreIds([c("K", "hearts"), c("K", "clubs"), c("K", "diamonds"), c("A", "spades"), c("A", "hearts")]);
  const quads = scoreIds([c("9", "spades"), c("9", "hearts"), c("9", "clubs"), c("9", "diamonds"), c("2", "spades")]);
  assert.equal(handLabel(acesFull), "Full house, aces full of kings");
  assert.ok(acesFull > kingsFull);
  assert.ok(quads > acesFull);
  assert.equal(handLabel(quads), "Four of a kind, nines");
});

check("pair kicker decides the winner", () => {
  const king = scoreIds([c("A", "spades"), c("A", "hearts"), c("K", "clubs"), c("7", "diamonds"), c("2", "spades")]);
  const queen = scoreIds([c("A", "clubs"), c("A", "diamonds"), c("Q", "hearts"), c("7", "spades"), c("2", "hearts")]);
  assert.equal(handLabel(king), "Pair of aces");
  assert.ok(king > queen);
});

check("flush beats a straight, and the best five of seven matches a brute force score", () => {
  const samples: number[][] = [];
  let seed = 7;
  const next = () => {
    seed = (seed * 1103515245 + 12345) >>> 0;
    return seed;
  };
  for (let n = 0; n < 80; n++) {
    const hand = new Set<number>();
    while (hand.size < 7) hand.add(next() % 52);
    samples.push([...hand]);
  }
  samples.push([c("A", "hearts"), c("K", "hearts"), c("Q", "hearts"), c("J", "hearts"), c("10", "hearts"), c("2", "clubs"), c("3", "diamonds")]);
  samples.push([c("A", "spades"), c("2", "hearts"), c("3", "clubs"), c("4", "diamonds"), c("5", "spades"), c("9", "clubs"), c("K", "diamonds")]);
  samples.push([c("9", "spades"), c("9", "hearts"), c("9", "clubs"), c("9", "diamonds"), c("A", "spades"), c("K", "hearts"), c("2", "clubs")]);
  for (const hand of samples) {
    assert.equal(scoreIds(hand), naiveBest(hand), hand.join(","));
    assert.equal(scoreIds(hand.slice(0, 6)), naiveBest(hand.slice(0, 6)));
    assert.equal(scoreIds(hand.slice(0, 5)), naiveBest(hand.slice(0, 5)));
  }
});

check("a royal flush on the board ties every opponent hand", () => {
  const report = analyze(
    [c("2", "clubs"), c("3", "diamonds")],
    [c("A", "hearts"), c("K", "hearts"), c("Q", "hearts"), c("J", "hearts"), c("10", "hearts")],
  );
  assert.ok(report);
  assert.equal(report.stage, "river");
  assert.equal(report.userLabel, "Royal flush");
  assert.equal(report.opponentCombos, 990);
  assert.equal(report.beat + report.tie + report.lose, 990);
  assert.equal(report.beat, 0);
  assert.equal(report.tie, 990);
  assert.equal(report.lose, 0);
  assert.equal(report.showdowns, 990);
  const counted = report.rows.reduce((sum, row) => sum + row.count, 0);
  assert.equal(counted, 990);
  const straightFlush = report.rows.find((row) => row.category === "straight-flush");
  assert.equal(straightFlush?.count, 990);
  assert.equal(straightFlush?.tie, 990);
  assert.equal(report.beats.length, 0);
  assert.equal(report.line, "There are 990 two-card hands your opponent could hold. 0 of them beat you.");
});

check("quads on the board with an ace kicker is never beaten", () => {
  const report = analyze(
    [c("A", "spades"), c("K", "diamonds")],
    [c("9", "clubs"), c("9", "diamonds"), c("9", "hearts"), c("9", "spades"), c("2", "clubs")],
  );
  assert.ok(report);
  assert.equal(report.beat, 0);
  assert.equal(report.beat + report.tie + report.lose, 990);
  assert.ok(report.tie > 0);
  assert.equal(report.userLabel, "Four of a kind, nines");
});

check("the nut royal is never beaten or tied", () => {
  const report = analyze(
    [c("A", "hearts"), c("K", "hearts")],
    [c("Q", "hearts"), c("J", "hearts"), c("10", "hearts"), c("2", "clubs"), c("3", "diamonds")],
  );
  assert.ok(report);
  assert.equal(report.userLabel, "Royal flush");
  assert.equal(report.beat, 0);
  assert.equal(report.tie, 0);
  assert.equal(report.lose, 990);
  assert.equal(report.finalWins, 990);
  assert.equal(report.finalWins + report.finalTies + report.finalLosses, 990);
});

check("a nine-out flush draw is 35.0% by the river and 19.6% on the turn", () => {
  const hole: [number, number] = [c("A", "hearts"), c("9", "hearts")];
  const flop = [c("K", "hearts"), c("8", "hearts"), c("2", "clubs")];
  const started = Date.now();
  const flopReport = analyze(hole, flop);
  const elapsed = Date.now() - started;
  console.log(`flop enumeration ${elapsed}ms`);
  assert.ok(flopReport);
  assert.equal(flopReport.stage, "flop");
  assert.equal(flopReport.opponentCombos, combosOf(47));
  assert.equal(flopReport.opponentCombos, 1081);
  assert.equal(flopReport.beat + flopReport.tie + flopReport.lose, 1081);
  assert.equal(flopReport.showdowns, 1081 * 990);
  assert.equal(flopReport.finalWins + flopReport.finalTies + flopReport.finalLosses, flopReport.showdowns);
  const made = flopReport.finish.filter((row) => row.category === "flush" || row.category === "straight-flush");
  const madeCount = made.reduce((sum, row) => sum + row.count, 0);
  assert.equal(madeCount, 378);
  assert.equal(formatPct(madeCount, 1081), "35.0");
  const finishSum = flopReport.finish.reduce((sum, row) => sum + row.count, 0);
  assert.equal(finishSum, 1081);
  for (const row of flopReport.rows) {
    assert.equal(row.finalBeat + row.finalTie + row.finalLose, row.count * 990);
  }

  const turn = analyze(hole, [...flop, c("3", "diamonds")]);
  assert.ok(turn);
  assert.equal(turn.stage, "turn");
  assert.equal(turn.opponentCombos, 1035);
  assert.equal(turn.beat + turn.tie + turn.lose, 1035);
  assert.equal(turn.showdowns, 1035 * 44);
  assert.equal(turn.finalWins + turn.finalTies + turn.finalLosses, turn.showdowns);
  const turnMade = turn.finish
    .filter((row) => row.category === "flush" || row.category === "straight-flush")
    .reduce((sum, row) => sum + row.count, 0);
  assert.equal(turnMade, 9);
  assert.equal(formatPct(turnMade, 46), "19.6");
  assert.equal(turn.finish.reduce((sum, row) => sum + row.count, 0), 46);
});

check("seeing two aces does not invent a fifth ace in an opponent hand", () => {
  const report = analyze([c("A", "spades"), c("A", "hearts")], [c("K", "clubs"), c("7", "diamonds"), c("2", "spades"), c("9", "clubs"), c("4", "hearts")]);
  assert.ok(report);
  assert.equal(report.rows.reduce((sum, row) => sum + row.count, 0), 990);
  for (const hand of report.beats) {
    assert.notEqual(hand.text.includes("A♠") && hand.text.includes("A♥"), true);
  }
});

if (failures.length) {
  console.error(`\n${failures.length} failed`);
  process.exit(1);
}
console.log("all combo checks passed");
