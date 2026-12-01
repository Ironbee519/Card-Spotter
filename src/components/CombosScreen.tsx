import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cardGlyph, cardId, isRedId, PICK_RANKS, PICK_SUITS, rankOf, suitOf } from "../combos/cards.ts";
import { layoutFromTracks, setTrackRole, stepTracks, type Track } from "../combos/assign.ts";
import type { CategoryRow, ComboReport, OpponentHand } from "../combos/enumerate.ts";
import { formatPct } from "../combos/enumerate.ts";
import { useReport } from "../combos/useReport.ts";
import { SUIT_SYMBOL, cardName } from "../lib/names.ts";
import type { CardHit, Rank, Suit } from "../vision/types.ts";

type Slot = "h0" | "h1" | "b0" | "b1" | "b2" | "b3" | "b4";

const SLOTS: Slot[] = ["h0", "h1", "b0", "b1", "b2", "b3", "b4"];

type ListMode = { kind: "beats" } | { kind: "category"; category: CategoryRow["category"] } | null;

type FrameSight = { rank: Rank; suit: Suit; x: number; y: number; confidence: number };

export function CombosScreen({
  registerFrame,
  setLockedKeys,
  bindTap,
}: {
  registerFrame: (fn: (sights: FrameSight[], lockNow: boolean) => void) => void;
  setLockedKeys: (keys: Set<string>) => void;
  bindTap: (fn: (hit: CardHit) => void) => void;
}) {
  const [cards, setCards] = useState<Record<Slot, number | null>>({
    h0: null,
    h1: null,
    b0: null,
    b1: null,
    b2: null,
    b3: null,
    b4: null,
  });
  const [editing, setEditing] = useState<Slot | null>(null);
  const [pickedRank, setPickedRank] = useState<Rank | null>(null);
  const [notice, setNotice] = useState("");
  const [listMode, setListMode] = useState<ListMode>(null);
  const [menu, setMenu] = useState<{ rank: Rank; suit: Suit } | null>(null);
  const tracksRef = useRef<Track[]>([]);
  const manualRef = useRef<Set<Slot>>(new Set());
  const cardsRef = useRef(cards);
  const sigRef = useRef("");

  const used = useMemo(() => {
    const ids = new Set<number>();
    for (const id of Object.values(cards)) if (id != null) ids.add(id);
    return ids;
  }, [cards]);

  const publish = useCallback((tracks: Track[]) => {
    tracksRef.current = tracks;
    const blocked = new Set<number>();
    for (const slot of manualRef.current) {
      const id = cardsRef.current[slot];
      if (id != null) blocked.add(id);
    }
    const layout = layoutFromTracks(tracks.filter((track) => !blocked.has(cardId(track.rank, track.suit))));
    const next = applyLayout(cardsRef.current, layout, manualRef.current);
    const signature = SLOTS.map((slot) => next[slot] ?? "-").join(",");
    if (signature !== sigRef.current) {
      sigRef.current = signature;
      cardsRef.current = next;
      setCards(next);
      setListMode(null);
    }
    setLockedKeys(new Set(tracks.filter((track) => track.locked && !track.removed).map((track) => `${track.rank}${track.suit}`)));
  }, [setLockedKeys]);

  useEffect(() => {
    registerFrame((sights, lockNow) => {
      const tracks = stepTracks(tracksRef.current, sights, lockNow);
      publish(tracks);
    });
    bindTap((hit) => setMenu({ rank: hit.rank, suit: hit.suit }));
    return () => {
      registerFrame(() => {});
      bindTap(() => {});
    };
  }, [bindTap, publish, registerFrame]);

  const hole = cards.h0 != null && cards.h1 != null ? ([cards.h0, cards.h1] as [number, number]) : null;
  const board = [cards.b0, cards.b1, cards.b2, cards.b3, cards.b4].filter((id): id is number => id != null);
  const contiguousBoard = contiguous([cards.b0, cards.b1, cards.b2, cards.b3, cards.b4]);
  const { report, calculating } = useReport(hole, contiguousBoard);

  function place(slot: Slot, id: number) {
    if ([...used].some((existing) => existing === id && cards[slot] !== id)) {
      setNotice("That card is already in the hand.");
      return;
    }
    setNotice("");
    setListMode(null);
    manualRef.current.add(slot);
    const rank = rankOf(id);
    const suit = suitOf(id);
    const role = slot.startsWith("h") ? "hole" : "board";
    let tracks = tracksRef.current;
    if (!tracks.some((track) => track.rank === rank && track.suit === suit)) {
      tracks = [
        ...tracks,
        { rank, suit, x: role === "hole" ? 0.3 : 0.5, y: role === "hole" ? 0.82 : 0.28, confidence: 1, frames: 3, misses: 0, locked: true, role, removed: false },
      ];
    } else {
      tracks = setTrackRole(tracks, rank, suit, role);
    }
    const next = { ...cardsRef.current, [slot]: id };
    cardsRef.current = next;
    sigRef.current = SLOTS.map((item) => next[item] ?? "-").join(",");
    setCards(next);
    tracksRef.current = tracks;
    setLockedKeys(new Set(tracks.filter((track) => track.locked && !track.removed).map((track) => `${track.rank}${track.suit}`)));
    setEditing(null);
    setPickedRank(null);
  }

  function clearSlot(slot: Slot) {
    setNotice("");
    setListMode(null);
    const next = { ...cardsRef.current };
    const cleared: number[] = [];
    const slots = slot.startsWith("b") ? (["b0", "b1", "b2", "b3", "b4"] as Slot[]).slice(Number(slot.slice(1))) : [slot];
    for (const item of slots) {
      if (next[item] != null) cleared.push(next[item]!);
      next[item] = null;
      manualRef.current.add(item);
    }
    let tracks = tracksRef.current;
    for (const id of cleared) tracks = setTrackRole(tracks, rankOf(id), suitOf(id), "removed");
    cardsRef.current = next;
    sigRef.current = SLOTS.map((item) => next[item] ?? "-").join(",");
    setCards(next);
    tracksRef.current = tracks;
    setEditing(null);
    setPickedRank(null);
  }

  function chooseRole(role: "hole" | "board" | "removed") {
    if (!menu) return;
    let tracks = tracksRef.current;
    if (!tracks.some((track) => track.rank === menu.rank && track.suit === menu.suit)) {
      tracks = stepTracks(tracks, [{ rank: menu.rank, suit: menu.suit, x: 0.5, y: role === "hole" ? 0.82 : 0.28, confidence: 1 }], true);
    }
    tracks = setTrackRole(tracks, menu.rank, menu.suit, role);
    for (const slot of SLOTS) {
      const id = cardsRef.current[slot];
      if (id != null && rankOf(id) === menu.rank && suitOf(id) === menu.suit) manualRef.current.delete(slot);
    }
    publish(tracks);
    setMenu(null);
    setNotice(role === "removed" ? "Removed that card." : role === "hole" ? "Moved to your hand." : "Moved to the board.");
  }

  const stageName = report ? stageTitle(report.stage) : contiguousBoard.length >= 3 && hole ? "Flop" : null;

  return (
    <section className="combos">
      <div className="combos-scroll">
      <header className="combos-head">
        <h1>Combos</h1>
        <p>Your two cards against a random opponent, from the flop through the river.</p>
      </header>

      <div className="slot-block">
        <div className="slot-label">Your hole cards</div>
        <div className="slot-row">
          <SlotButton id="h0" card={cards.h0} onClick={() => open(setEditing, setPickedRank, "h0")} />
          <SlotButton id="h1" card={cards.h1} onClick={() => open(setEditing, setPickedRank, "h1")} />
        </div>
      </div>

      <div className="slot-block">
        <div className="slot-label">
          Board {stageName ? <span className="stage-pill">{stageName}</span> : null}
        </div>
        <div className="slot-row">
          {(["b0", "b1", "b2", "b3", "b4"] as Slot[]).map((slot) => (
            <SlotButton
              key={slot}
              id={slot}
              card={cards[slot]}
              disabled={!slotEnabled(slot, cards)}
              onClick={() => open(setEditing, setPickedRank, slot)}
            />
          ))}
        </div>
        <div className="street-names">
          <span>Flop</span>
          <span>Turn</span>
          <span>River</span>
        </div>
      </div>

      <p className="combos-note">
        The camera fills these in on its own. The two cards nearest the bottom are your hand when a gap separates them from the rest. Otherwise every card goes on the board, left to right. A card is kept only after it reads the same way for a moment. Tap a box in the picture to move it or take it off.
      </p>
      <div className="combos-actions">
        <button
          type="button"
          className="text-btn"
          onClick={() => {
            tracksRef.current = [];
            manualRef.current = new Set();
            sigRef.current = "";
            const empty = { h0: null, h1: null, b0: null, b1: null, b2: null, b3: null, b4: null };
            cardsRef.current = empty;
            setCards(empty);
            setListMode(null);
            setMenu(null);
            setNotice("");
            setLockedKeys(new Set());
          }}
        >
          Clear all
        </button>
      </div>
      {notice ? <p className="combos-note">{notice}</p> : null}
      {board.length > contiguousBoard.length ? <p className="combos-note">Fill the board from the flop forward. Later cards wait until the gap is filled.</p> : null}

      {!hole || contiguousBoard.length < 3 ? (
        <p className="combos-lead">Add both hole cards and the three flop cards. The count updates on its own when you add the turn or the river.</p>
      ) : calculating && !report ? (
        <p className="combos-lead" role="status">
          Calculating…
        </p>
      ) : report ? (
        <ReportView report={report} calculating={calculating} listMode={listMode} onList={setListMode} />
      ) : null}

      </div>
      {menu ? (
        <div className="picker" role="dialog" aria-label="Move this card">
          <div className="picker-top">
            <strong>{cardName(menu.rank, menu.suit)}</strong>
            <button type="button" className="text-btn" onClick={() => setMenu(null)}>
              Close
            </button>
          </div>
          <div className="suit-row">
            <button type="button" className="rank-btn" onClick={() => chooseRole("hole")}>
              Your hand
            </button>
            <button type="button" className="rank-btn" onClick={() => chooseRole("board")}>
              Board
            </button>
            <button type="button" className="rank-btn" onClick={() => chooseRole("removed")}>
              Remove
            </button>
          </div>
        </div>
      ) : null}
      {editing ? (
        <div className="picker" role="dialog" aria-label="Choose a card">
          <div className="picker-top">
            <strong>{slotTitle(editing)}</strong>
            <button type="button" className="text-btn" onClick={() => setEditing(null)}>
              Close
            </button>
          </div>
          <div className="rank-grid">
            {PICK_RANKS.map((rank) => (
              <button
                key={rank}
                type="button"
                data-rank={rank}
                className={pickedRank === rank ? "rank-btn on" : "rank-btn"}
                onClick={() => setPickedRank(rank)}
              >
                {rank}
              </button>
            ))}
          </div>
          <div className="suit-row">
            {PICK_SUITS.map((suit) => {
              const id = pickedRank ? cardId(pickedRank, suit) : null;
              const taken = id != null && used.has(id) && cards[editing] !== id;
              return (
                <button
                  key={suit}
                  type="button"
                  data-suit={suit}
                  disabled={!pickedRank || taken}
                  className={suit === "hearts" || suit === "diamonds" ? "suit-btn red" : "suit-btn"}
                  onClick={() => {
                    if (pickedRank) place(editing, cardId(pickedRank, suit));
                  }}
                >
                  {SUIT_SYMBOL[suit]}
                </button>
              );
            })}
          </div>
          {cards[editing] != null ? (
            <button type="button" className="text-btn danger" onClick={() => clearSlot(editing)}>
              Remove this card
            </button>
          ) : (
            <p className="picker-hint">Pick a rank, then a suit. A card already in the hand can’t be picked again.</p>
          )}
        </div>
      ) : null}
    </section>
  );
}

function ReportView({
  report,
  calculating,
  listMode,
  onList,
}: {
  report: ComboReport;
  calculating: boolean;
  listMode: ListMode;
  onList: (mode: ListMode) => void;
}) {
  const listed = listedHands(report, listMode);
  return (
    <div className="report">
      <p className="your-hand">
        Your hand: <strong>{report.userLabel}</strong>
      </p>
      <p className="combos-line">{report.line}</p>
      {calculating ? <p className="combos-note">Updating…</p> : null}

      <div className="stat-row">
        <Stat label="Beat you" count={report.beat} total={report.opponentCombos} dataList="beats" onClick={() => onList(listMode?.kind === "beats" ? null : { kind: "beats" })} pressed={listMode?.kind === "beats"} />
        <Stat label="Tie" count={report.tie} total={report.opponentCombos} />
        <Stat label="Lose to you" count={report.lose} total={report.opponentCombos} />
      </div>
      <p className="equity">
        {report.stage === "river"
          ? `These ${report.opponentCombos} hands are the whole story. You win ${(report.equity * 100).toFixed(1)}% of the pot against a random hand.`
          : `By the river, over every remaining card: win ${formatPct(report.finalWins, report.showdowns)}%, tie ${formatPct(report.finalTies, report.showdowns)}%, lose ${formatPct(report.finalLosses, report.showdowns)}%. Equity ${(report.equity * 100).toFixed(1)}%.`}
      </p>

      {report.stage !== "river" ? (
        <>
          <h2>Your hand by the river</h2>
          <ul className="finish-list">
            {report.finish
              .filter((row) => row.count > 0)
              .map((row) => (
                <li key={row.category}>
                  <span>{row.title}</span>
                  <span>{row.pct.toFixed(1)}%</span>
                </li>
              ))}
          </ul>
          <p className="combos-note">
            {report.outs.length === 0
              ? "No card improves your hand on the next street."
              : `${report.outs.length} ${report.outs.length === 1 ? "card makes" : "cards make"} a stronger hand on the ${report.stage === "flop" ? "turn" : "river"}: ${report.outs.map(cardGlyph).join(" ")}`}
          </p>
        </>
      ) : null}

      <h2>Opponent hands {report.stage === "river" ? "at the river" : "right now"}</h2>
      <div className="cat-list">
        {report.rows
          .filter((row) => row.count > 0)
          .slice()
          .reverse()
          .map((row) => {
            const open = listMode?.kind === "category" && listMode.category === row.category;
            return (
              <button
                key={row.category}
                type="button"
                data-category={row.category}
                className={open ? "cat-row on" : "cat-row"}
                onClick={() => onList(open ? null : { kind: "category", category: row.category })}
              >
                <span className="cat-name">
                  {row.title}
                  <small>{row.count.toLocaleString("en-US")}</small>
                </span>
                <span className="cat-split">
                  {row.beat} beat you · {row.tie} tie · {row.lose} lose
                </span>
                {report.stage === "river" ? null : (
                  <span className="cat-final">
                    By the river {formatPct(row.finalLose, row.finalBeat + row.finalTie + row.finalLose)}% win for you
                  </span>
                )}
              </button>
            );
          })}
      </div>

      {listed ? (
        <div className="hand-list" data-list={listMode?.kind ?? "none"}>
          <div className="picker-top">
            <strong>{listed.title}</strong>
            <button type="button" className="text-btn" onClick={() => onList(null)}>
              Close
            </button>
          </div>
          <ul>
            {listed.hands.map((hand) => (
              <li key={`${hand.a}-${hand.b}`}>
                <span className="hand-cards">
                  <CardText id={hand.a} /> <CardText id={hand.b} />
                </span>
                <span className="hand-label">{hand.label}</span>
                {report.stage === "river" ? null : (
                  <span className="hand-final">
                    By the river this hand beats you {hand.finalBeat} times, ties {hand.finalTie}, and loses {hand.finalLose}.
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function listedHands(report: ComboReport, mode: ListMode): { title: string; hands: OpponentHand[] } | null {
  if (!mode) return null;
  if (mode.kind === "beats") {
    return { title: `Beat you · ${report.beats.length}`, hands: report.beats };
  }
  const row = report.rows.find((item) => item.category === mode.category);
  if (!row) return null;
  return { title: `${row.title} · ${row.count}`, hands: report.hands.filter((hand) => hand.category === mode.category) };
}

function Stat({
  label,
  count,
  total,
  onClick,
  pressed,
  dataList,
}: {
  label: string;
  count: number;
  total: number;
  onClick?: () => void;
  pressed?: boolean;
  dataList?: string;
}) {
  const body = (
    <>
      <strong>{count.toLocaleString("en-US")}</strong>
      <span>{formatPct(count, total)}%</span>
      <em>{label}</em>
    </>
  );
  if (!onClick) return <div className="stat">{body}</div>;
  return (
    <button type="button" data-list={dataList} className={pressed ? "stat on" : "stat"} aria-pressed={pressed} onClick={onClick}>
      {body}
    </button>
  );
}

function CardText({ id }: { id: number }) {
  const [rank, symbol] = [cardGlyph(id).replace(/[♠♥♦♣]/, ""), cardGlyph(id).slice(-1)];
  return <span className={isRedId(id) ? "red-card" : undefined}>{rank}{symbol}</span>;
}

function SlotButton({ id, card, disabled, onClick }: { id: Slot; card: number | null; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" data-slot={id} className={card == null ? "slot empty" : "slot filled"} disabled={disabled} onClick={onClick}>
      {card == null ? slotHint(id) : <span className={isRedId(card) ? "red-card" : undefined}>{cardGlyph(card)}</span>}
    </button>
  );
}

function slotHint(slot: Slot): string {
  if (slot === "h0" || slot === "h1") return "Card";
  if (slot === "b3") return "Turn";
  if (slot === "b4") return "River";
  return "Flop";
}

function slotTitle(slot: Slot): string {
  if (slot === "h0" || slot === "h1") return "Hole card";
  if (slot === "b3") return "Turn";
  if (slot === "b4") return "River";
  return "Flop card";
}

function slotEnabled(slot: Slot, cards: Record<Slot, number | null>): boolean {
  if (slot === "b3") return cards.b0 != null && cards.b1 != null && cards.b2 != null;
  if (slot === "b4") return cards.b3 != null;
  return true;
}

function applyLayout(
  current: Record<Slot, number | null>,
  layout: { hole: [number | null, number | null]; board: number[] },
  manual: Set<Slot>,
): Record<Slot, number | null> {
  const values: Record<Slot, number | null> = {
    h0: layout.hole[0],
    h1: layout.hole[1],
    b0: layout.board[0] ?? null,
    b1: layout.board[1] ?? null,
    b2: layout.board[2] ?? null,
    b3: layout.board[3] ?? null,
    b4: layout.board[4] ?? null,
  };
  const next = { ...current };
  for (const slot of SLOTS) {
    if (manual.has(slot)) continue;
    next[slot] = values[slot];
  }
  return next;
}

function contiguous(board: (number | null)[]): number[] {
  const ids: number[] = [];
  for (const id of board) {
    if (id == null) break;
    ids.push(id);
  }
  return ids;
}

function stageTitle(stage: ComboReport["stage"]): string {
  if (stage === "flop") return "Flop";
  if (stage === "turn") return "Turn";
  return "River";
}

function open(setEditing: (slot: Slot) => void, setRank: (rank: Rank | null) => void, slot: Slot) {
  setRank(null);
  setEditing(slot);
}
