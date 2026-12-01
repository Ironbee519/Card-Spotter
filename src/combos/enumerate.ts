import { cardGlyph } from "./cards.ts";
import { CATEGORIES, categoryOf, categoryTitle, handLabel, scoreCards, type HandCategory } from "./eval.ts";

export type Stage = "flop" | "turn" | "river";

export type OpponentHand = {
  a: number;
  b: number;
  text: string;
  label: string;
  category: HandCategory;
  score: number;
  /** Runouts where this opponent hand beats the user. On the river this is 0 or 1. */
  finalBeat: number;
  finalTie: number;
  finalLose: number;
};

export type CategoryRow = {
  category: HandCategory;
  title: string;
  count: number;
  beat: number;
  tie: number;
  lose: number;
  finalBeat: number;
  finalTie: number;
  finalLose: number;
};

export type FinishShare = {
  category: HandCategory;
  title: string;
  count: number;
  pct: number;
};

export type ComboReport = {
  stage: Stage;
  userLabel: string;
  userCategory: HandCategory;
  opponentCombos: number;
  runouts: number;
  showdowns: number;
  /** Opponent is ahead with the cards dealt so far. */
  beat: number;
  tie: number;
  lose: number;
  /** Showdowns won, tied, and lost by the user, over every runout. */
  finalWins: number;
  finalTies: number;
  finalLosses: number;
  equity: number;
  finish: FinishShare[];
  /** Cards that make the user's hand stronger on the next street. */
  outs: number[];
  rows: CategoryRow[];
  /** Every opponent hand, strongest first. */
  hands: OpponentHand[];
  /** Opponent hands that are ahead right now, strongest first. */
  beats: OpponentHand[];
  line: string;
};

const boardBuf = new Uint8Array(7);

function stageFor(boardLength: number): Stage | null {
  if (boardLength === 5) return "river";
  if (boardLength === 4) return "turn";
  if (boardLength === 3) return "flop";
  return null;
}

function unseenCards(hole: [number, number], board: number[]): number[] {
  const used = new Uint8Array(52);
  used[hole[0]] = 1;
  used[hole[1]] = 1;
  for (const id of board) used[id] = 1;
  const unseen: number[] = [];
  for (let id = 0; id < 52; id++) if (used[id] === 0) unseen.push(id);
  return unseen;
}

function writeKnown(hole: [number, number], board: number[], extra: number[]): void {
  boardBuf[0] = hole[0];
  boardBuf[1] = hole[1];
  for (let i = 0; i < board.length; i++) boardBuf[2 + i] = board[i] ?? 0;
  for (let i = 0; i < extra.length; i++) boardBuf[2 + board.length + i] = extra[i] ?? 0;
}

type Combo = {
  a: number;
  b: number;
  score: number;
  category: number;
  /** 1 if this hand currently beats the user, 0 tie, -1 behind. */
  now: number;
  finalBeat: number;
  finalTie: number;
  finalLose: number;
};

function compare(opp: number, user: number): number {
  if (opp > user) return 1;
  if (opp < user) return -1;
  return 0;
}

function pairText(a: number, b: number): string {
  const left = (a >> 2) > (b >> 2) || ((a >> 2) === (b >> 2) && (a & 3) > (b & 3)) ? a : b;
  const right = left === a ? b : a;
  return `${cardGlyph(left)} ${cardGlyph(right)}`;
}

function pct(count: number, total: number): number {
  if (total === 0) return 0;
  return Math.round((count / total) * 1000) / 10;
}

export function formatPct(count: number, total: number): string {
  return pct(count, total).toFixed(1);
}

export function analyze(hole: [number, number], board: number[]): ComboReport | null {
  const stage = stageFor(board.length);
  if (!stage) return null;
  if (hole[0] === hole[1]) return null;
  const seen = new Set<number>([hole[0], hole[1], ...board]);
  if (seen.size !== board.length + 2) return null;

  const unseen = unseenCards(hole, board);
  writeKnown(hole, board, []);
  const userNow = scoreCards(boardBuf, board.length + 2);
  const userCategory = categoryOf(userNow);

  const combos: Combo[] = [];
  for (let i = 0; i < unseen.length; i++) {
    for (let j = i + 1; j < unseen.length; j++) {
      const a = unseen[i] ?? 0;
      const b = unseen[j] ?? 0;
      boardBuf[0] = a;
      boardBuf[1] = b;
      const score = scoreCards(boardBuf, board.length + 2);
      combos.push({
        a,
        b,
        score,
        category: score >>> 20,
        now: compare(score, userNow),
        finalBeat: 0,
        finalTie: 0,
        finalLose: 0,
      });
    }
  }

  const finishCounts = new Array<number>(9).fill(0);
  let showdowns = 0;

  if (stage === "river") {
    finishCounts[userNow >>> 20] = 1;
    for (const combo of combos) {
      if (combo.now > 0) combo.finalBeat = 1;
      else if (combo.now < 0) combo.finalLose = 1;
      else combo.finalTie = 1;
      showdowns++;
    }
  } else if (stage === "turn") {
    for (const river of unseen) {
      writeKnown(hole, board, [river]);
      const userScore = scoreCards(boardBuf, 7);
      const userCat = userScore >>> 20;
      finishCounts[userCat] = (finishCounts[userCat] ?? 0) + 1;
      for (const combo of combos) {
        if (combo.a === river || combo.b === river) continue;
        boardBuf[0] = combo.a;
        boardBuf[1] = combo.b;
        const oppScore = scoreCards(boardBuf, 7);
        const cmp = compare(oppScore, userScore);
        if (cmp > 0) combo.finalBeat++;
        else if (cmp < 0) combo.finalLose++;
        else combo.finalTie++;
        showdowns++;
      }
    }
  } else {
    for (let i = 0; i < unseen.length; i++) {
      for (let j = i + 1; j < unseen.length; j++) {
        const turn = unseen[i] ?? 0;
        const river = unseen[j] ?? 0;
        writeKnown(hole, board, [turn, river]);
        const userScore = scoreCards(boardBuf, 7);
        const userCat = userScore >>> 20;
        finishCounts[userCat] = (finishCounts[userCat] ?? 0) + 1;
        for (const combo of combos) {
          if (combo.a === turn || combo.a === river || combo.b === turn || combo.b === river) continue;
          boardBuf[0] = combo.a;
          boardBuf[1] = combo.b;
          const oppScore = scoreCards(boardBuf, 7);
          const cmp = compare(oppScore, userScore);
          if (cmp > 0) combo.finalBeat++;
          else if (cmp < 0) combo.finalLose++;
          else combo.finalTie++;
          showdowns++;
        }
      }
    }
  }

  const outs: number[] = [];
  if (stage !== "river") {
    for (const card of unseen) {
      writeKnown(hole, board, [card]);
      const next = scoreCards(boardBuf, board.length + 3);
      if (next > userNow) outs.push(card);
    }
  }

  let beat = 0;
  let tie = 0;
  let lose = 0;
  let finalBeat = 0;
  let finalTie = 0;
  let finalLose = 0;
  const rows: CategoryRow[] = CATEGORIES.map((category) => ({
    category,
    title: categoryTitle(category),
    count: 0,
    beat: 0,
    tie: 0,
    lose: 0,
    finalBeat: 0,
    finalTie: 0,
    finalLose: 0,
  }));

  const hands: OpponentHand[] = [];
  for (const combo of combos) {
    if (combo.now > 0) beat++;
    else if (combo.now < 0) lose++;
    else tie++;
    finalBeat += combo.finalBeat;
    finalTie += combo.finalTie;
    finalLose += combo.finalLose;
    const row = rows[combo.category];
    if (!row) continue;
    row.count++;
    if (combo.now > 0) row.beat++;
    else if (combo.now < 0) row.lose++;
    else row.tie++;
    row.finalBeat += combo.finalBeat;
    row.finalTie += combo.finalTie;
    row.finalLose += combo.finalLose;
    hands.push({
      a: combo.a,
      b: combo.b,
      text: pairText(combo.a, combo.b),
      label: handLabel(combo.score),
      category: categoryOf(combo.score),
      score: combo.score,
      finalBeat: combo.finalBeat,
      finalTie: combo.finalTie,
      finalLose: combo.finalLose,
    });
  }
  hands.sort((a, b) => b.score - a.score || a.a - b.a || a.b - b.b);
  const beats = hands.filter((hand) => hand.score > userNow);

  const runouts = stage === "river" ? 1 : stage === "turn" ? unseen.length - 2 : (unseen.length * (unseen.length - 1)) / 2;
  const runoutTotal = finishCounts.reduce((sum, count) => sum + count, 0);
  const finish: FinishShare[] = CATEGORIES.map((category, index) => ({
    category,
    title: categoryTitle(category),
    count: finishCounts[index] ?? 0,
    pct: pct(finishCounts[index] ?? 0, runoutTotal),
  }));

  const userWins = finalLose;
  const userTies = finalTie;
  const userLosses = finalBeat;
  const equity = showdowns === 0 ? 0 : (userWins + userTies / 2) / showdowns;
  const line =
    stage === "river"
      ? `There are ${combos.length} two-card hands your opponent could hold. ${beat} of them beat you.`
      : `There are ${combos.length.toLocaleString("en-US")} hands your opponent could hold. ${beat} are ahead of you right now. By the river you win ${formatPct(userWins, showdowns)}%, tie ${formatPct(userTies, showdowns)}%, and lose ${formatPct(userLosses, showdowns)}%.`;

  return {
    stage,
    userLabel: handLabel(userNow),
    userCategory,
    opponentCombos: combos.length,
    runouts,
    showdowns,
    beat,
    tie,
    lose,
    finalWins: userWins,
    finalTies: userTies,
    finalLosses: userLosses,
    equity,
    finish,
    outs,
    rows,
    hands,
    beats,
    line,
  };
}
