import { analyze } from "./enumerate.ts";

type Request = { id: number; hole: [number, number]; board: number[] };

self.onmessage = (event: MessageEvent<Request>) => {
  const { id, hole, board } = event.data;
  try {
    const result = analyze(hole, board);
    self.postMessage({ id, result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "The count failed.";
    self.postMessage({ id, error: message });
  }
};
