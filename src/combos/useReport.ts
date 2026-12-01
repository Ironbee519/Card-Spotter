import { useEffect, useRef, useState } from "react";
import type { ComboReport } from "./enumerate.ts";

function readKey(key: string): { hole: [number, number]; board: number[] } | null {
  if (!key) return null;
  const [holePart, boardPart = ""] = key.split("|");
  const [a, b] = (holePart ?? "").split("-").map(Number);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  const board = boardPart === "" ? [] : boardPart.split(".").map(Number);
  return { hole: [a ?? 0, b ?? 0], board };
}

export function useReport(hole: [number, number] | null, board: number[]) {
  const [settled, setSettled] = useState<{ key: string; report: ComboReport | null }>({ key: "", report: null });
  const workerRef = useRef<Worker | null>(null);
  const seq = useRef(0);
  const latestKey = useRef("");
  const key = hole ? `${hole[0]}-${hole[1]}|${board.join(".")}` : "";
  const ready = Boolean(hole) && board.length >= 3;

  useEffect(() => {
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    workerRef.current = worker;
    worker.onmessage = (event: MessageEvent<{ id: number; result: ComboReport | null; error?: string }>) => {
      if (event.data.id !== seq.current) return;
      const current = readKey(latestKey.current);
      const settledKey = current && current.board.length >= 3 ? latestKey.current : "";
      setSettled({ key: settledKey, report: event.data.error ? null : event.data.result });
    };
    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  useEffect(() => {
    latestKey.current = key;
    const current = readKey(key);
    if (!current || current.board.length < 3) return;
    const id = ++seq.current;
    workerRef.current?.postMessage({ id, hole: current.hole, board: current.board });
  }, [key]);

  const report = ready && settled.key === key ? settled.report : null;
  const calculating = ready && settled.key !== key;
  return { report, calculating };
}
