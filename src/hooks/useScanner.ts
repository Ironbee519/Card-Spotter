import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { SUIT_SYMBOL, isRedSuit } from "../lib/names.ts";
import { centroid, pointInPolygon, polygonArea } from "../vision/geometry.ts";
import { createEngine, type Engine } from "../vision/engine.ts";
import type { CardHit, Point, Recognition } from "../vision/types.ts";

export type Phase = "loading" | "starting" | "live" | "still" | "blocked";

export type ScannerState = {
  phase: Phase;
  hint: Recognition["hint"];
  card: CardHit | null;
  extras: CardHit[];
  note: string;
  torchOn: boolean;
  torchAvailable: boolean;
  stillUrl: string | null;
  zoom: number;
  smallCards: boolean;
  videoRef: RefObject<HTMLVideoElement | null>;
  overlayRef: RefObject<HTMLCanvasElement | null>;
  startCamera: () => void;
  flipCamera: () => void;
  toggleTorch: () => void;
  openFile: (file: File) => void;
  openSample: (url: string) => void;
  toggleZoom: () => void;
  resumeCamera: () => void;
  setMulti: (on: boolean) => void;
  setLockedKeys: (keys: Set<string>) => void;
  registerFrame: (fn: (sights: { rank: CardHit["rank"]; suit: CardHit["suit"]; x: number; y: number; confidence: number }[], lockNow: boolean) => void) => void;
  pickAt: (clientX: number, clientY: number) => CardHit | null;
};

const SEARCHING = "Show the cards face up. A whole table is fine. Face-down cards are ignored.";
const UNREADABLE = "There’s a card-shaped thing in frame, but the corner index isn’t clear.";
const UNCERTAIN = "Not sure yet. Hold the card steady, and tip it so the glare leaves the corner.";
const BLOCKED = "The camera is blocked. Allow camera access for this page in the browser settings, then try again.";

export function useScanner(): ScannerState {
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const facingRef = useRef<"environment" | "user">("environment");
  const timerRef = useRef<number>(0);
  const runningRef = useRef(false);
  const stableRef = useRef<{ key: string; count: number; card: CardHit | null; misses: number }>({
    key: "",
    count: 0,
    card: null,
    misses: 0,
  });
  const stillUrlRef = useRef<string | null>(null);
  const multiRef = useRef(false);
  const lockedKeysRef = useRef<Set<string>>(new Set());
  const onFrameRef = useRef<(sights: { rank: CardHit["rank"]; suit: CardHit["suit"]; x: number; y: number; confidence: number }[], lockNow: boolean) => void>(() => {});
  const frameSizeRef = useRef({ w: 0, h: 0 });
  const lastHitsRef = useRef<CardHit[]>([]);
  const zoomRef = useRef(1);

  const [phase, setPhase] = useState<Phase>("loading");
  const [hint, setHint] = useState<Recognition["hint"]>("searching");
  const [card, setCard] = useState<CardHit | null>(null);
  const [extras, setExtras] = useState<CardHit[]>([]);
  const [problem, setProblem] = useState("");
  const [torchOn, setTorchOn] = useState(false);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [stillUrl, setStillUrl] = useState<string | null>(null);
  const [blockedMessage, setBlockedMessage] = useState(BLOCKED);
  const [zoom, setZoom] = useState(1);
  const [smallCards, setSmallCards] = useState(false);

  const stopLoop = useCallback(() => {
    runningRef.current = false;
    window.clearTimeout(timerRef.current);
  }, []);

  const draw = useCallback((width: number, height: number, cards: CardHit[], primary: Point[] | null) => {
    const canvas = overlayRef.current;
    if (!canvas) return;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    const hits = cards.filter((card) => card.quad && card.quad.length === 4);
    const quads = hits.length ? hits : primary && primary.length === 4 ? [{ quad: primary, rank: null as CardHit["rank"] | null, suit: null as CardHit["suit"] | null }] : [];
    for (const hit of quads) {
      const quad = hit.quad;
      if (!quad) continue;
      const locked = hit.rank != null && hit.suit != null && lockedKeysRef.current.has(`${hit.rank}${hit.suit}`);
      ctx.lineWidth = Math.max(3, width / 160);
      ctx.strokeStyle = locked || !multiRef.current ? "#f4efe4" : "rgba(244,239,228,0.75)";
      ctx.setLineDash(locked || !multiRef.current ? [] : [7, 6]);
      ctx.shadowColor = "rgba(0,0,0,0.45)";
      ctx.shadowBlur = 6;
      ctx.beginPath();
      ctx.moveTo(quad[0]!.x, quad[0]!.y);
      for (const point of quad.slice(1)) ctx.lineTo(point.x, point.y);
      ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);
      if (hit.rank == null || hit.suit == null) continue;
      const center = centroid(quad);
      const label = `${hit.rank}${SUIT_SYMBOL[hit.suit]}`;
      ctx.font = `700 ${Math.max(18, Math.round(width / 32))}px Georgia, serif`;
      ctx.textBaseline = "middle";
      const measure = ctx.measureText(label);
      const pad = 6;
      ctx.shadowBlur = 0;
      ctx.fillStyle = "rgba(8,20,15,0.78)";
      ctx.fillRect(center.x - measure.width / 2 - pad, center.y - 16, measure.width + pad * 2, 32);
      ctx.fillStyle = isRedSuit(hit.suit) ? "#ff5d73" : "#f4efe4";
      ctx.fillText(label, center.x - measure.width / 2, center.y);
    }
  }, []);

  const applyResult = useCallback(
    (result: Recognition, width: number, height: number, settle: boolean) => {
      const top = result.cards[0] ?? null;
      const stable = stableRef.current;
      if (!settle) {
        stable.card = top;
        stable.misses = top ? 0 : 3;
        setCard(top);
        setHint(top ? "found" : result.hint);
        setExtras(result.cards.slice(1));
        draw(width, height, result.cards, top?.quad ?? null);
        frameSizeRef.current = { w: width, h: height };
        lastHitsRef.current = result.cards;
        setSmallCards(cardsLookSmall(result.cards, width, height));
        onFrameRef.current(toSights(result.cards, width, height), true);
        return;
      }
      if (!top) {
        stable.misses += 1;
        stable.count = 0;
        if (stable.misses >= 3) stable.card = null;
      } else {
        const key = `${top.rank}${top.suit}`;
        stable.misses = 0;
        if (stable.key === key) stable.count += 1;
        else {
          stable.key = key;
          stable.count = 1;
        }
        if (stable.count >= 2) stable.card = { ...top };
      }
      const shown = stable.card;
      setCard(shown);
      setHint(shown ? "found" : result.hint);
      setExtras(result.cards.filter((hit) => !shown || hit.rank !== shown.rank || hit.suit !== shown.suit));
      draw(width, height, result.cards, top?.quad ?? shown?.quad ?? null);
      frameSizeRef.current = { w: width, h: height };
      lastHitsRef.current = result.cards;
      setSmallCards(cardsLookSmall(result.cards, width, height));
      onFrameRef.current(toSights(result.cards, width, height), false);
    },
    [draw],
  );

  const recognizeCanvas = useCallback(
    (source: CanvasImageSource, sourceWidth: number, sourceHeight: number, settle: boolean) => {
      const engine = engineRef.current;
      if (!engine || sourceWidth < 20 || sourceHeight < 20) return;
      const zoom = zoomRef.current;
      const cropW = sourceWidth / zoom;
      const cropH = sourceHeight / zoom;
      const cropX = (sourceWidth - cropW) / 2;
      const cropY = (sourceHeight - cropH) / 2;
      const scale = Math.min(1, (settle ? 1280 : 1600) / cropW);
      const width = Math.max(2, Math.round(cropW * scale));
      const height = Math.max(2, Math.round(cropH * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) return;
      context.drawImage(source, cropX, cropY, cropW, cropH, 0, 0, width, height);
      const pixels = context.getImageData(0, 0, width, height);
      const result = engine.recognize({ width, height, data: pixels.data });
      applyResult(result, width, height, settle);
    },
    [applyResult],
  );

  const tick = useCallback(
    function loop() {
      if (!runningRef.current) return;
      const video = videoRef.current;
      if (video && video.readyState >= 2 && !document.hidden) {
        recognizeCanvas(video, video.videoWidth, video.videoHeight, true);
      }
      timerRef.current = window.setTimeout(loop, 220);
    },
    [recognizeCanvas],
  );

  const stopStream = useCallback(() => {
    stopLoop();
    for (const track of streamRef.current?.getTracks() ?? []) track.stop();
    streamRef.current = null;
    setTorchOn(false);
    setTorchAvailable(false);
  }, [stopLoop]);

  const startCamera = useCallback(async () => {
    setPhase("starting");
    setProblem("");
    stopStream();
    if (!window.isSecureContext) {
      setPhase("blocked");
      setBlockedMessage("The camera only works on a secure page. Open this app over https, or on localhost.");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setPhase("blocked");
      setBlockedMessage("This browser can’t open a camera. Use Safari or Chrome, or try a photo instead.");
      return;
    }
    const facing = facingRef.current;
    const attempts: MediaStreamConstraints[] = [
      { audio: false, video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1080 } } },
      { audio: false, video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } } },
      { audio: false, video: { facingMode: facing } },
      { audio: false, video: true },
    ];
    let stream: MediaStream | null = null;
    let lastError: unknown;
    for (const constraints of attempts) {
      try {
        stream = await navigator.mediaDevices.getUserMedia(constraints);
        break;
      } catch (error) {
        lastError = error;
        const name = error instanceof DOMException ? error.name : "";
        if (name === "NotAllowedError" || name === "SecurityError") break;
      }
    }
    if (!stream) {
      const name = lastError instanceof DOMException ? lastError.name : "";
      const message =
        name === "NotFoundError"
          ? "No camera was found. You can still try a photo."
          : name === "NotReadableError"
            ? "The camera is busy in another app. Close that app, or try a photo."
            : BLOCKED;
      setPhase("blocked");
      setBlockedMessage(message);
      return;
    }
    streamRef.current = stream;
    const track = stream.getVideoTracks()[0];
    const capabilities = track?.getCapabilities?.() as { torch?: boolean } | undefined;
    setTorchAvailable(Boolean(capabilities?.torch));
    const video = videoRef.current;
    if (video) {
      video.srcObject = stream;
      video.muted = true;
      video.setAttribute("playsinline", "true");
      await video.play().catch(() => undefined);
    }
    if (stillUrlRef.current) URL.revokeObjectURL(stillUrlRef.current);
    stillUrlRef.current = null;
    setStillUrl(null);
    stableRef.current = { key: "", count: 0, card: null, misses: 0 };
    setCard(null);
    setExtras([]);
    setHint("searching");
    setPhase("live");
    runningRef.current = true;
    timerRef.current = window.setTimeout(tick, 300);
    try {
      await navigator.wakeLock?.request("screen");
    } catch {
      /* the screen may dim; the scan still works */
    }
  }, [stopStream, tick]);

  const showStill = useCallback(
    async (blob: Blob) => {
      setProblem("");
      stopLoop();
      const bitmap = await createImageBitmap(blob);
      if (stillUrlRef.current) URL.revokeObjectURL(stillUrlRef.current);
      const url = URL.createObjectURL(blob);
      stillUrlRef.current = url;
      setStillUrl(url);
      setPhase("still");
      recognizeCanvas(bitmap, bitmap.width, bitmap.height, false);
      bitmap.close();
    },
    [recognizeCanvas, stopLoop],
  );

  const openFile = useCallback(
    (file: File) => {
      void showStill(file);
    },
    [showStill],
  );

  const openSample = useCallback(
    async (url: string) => {
      const response = await fetch(url);
      if (!response.ok) {
        setProblem("That sample didn’t load.");
        return;
      }
      await showStill(await response.blob());
    },
    [showStill],
  );

  const flipCamera = useCallback(() => {
    facingRef.current = facingRef.current === "environment" ? "user" : "environment";
    void startCamera();
  }, [startCamera]);

  const toggleTorch = useCallback(async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      const constraints = { advanced: [{ torch: next }] } as unknown as MediaTrackConstraints;
      await track.applyConstraints(constraints);
      setTorchOn(next);
    } catch {
      setTorchAvailable(false);
    }
  }, [torchOn]);

  useEffect(() => {
    let cancelled = false;
    void createEngine()
      .then((engine) => {
        if (cancelled) return;
        engineRef.current = engine;
        void startCamera();
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const detail = error instanceof Error ? error.message : "Reload the page and try again.";
        setPhase("blocked");
        setProblem(`The recognizer didn’t start. ${detail}`);
      });
    return () => {
      cancelled = true;
      stopStream();
      if (stillUrlRef.current) URL.revokeObjectURL(stillUrlRef.current);
    };
  }, [startCamera, stopStream]);

  const note = describe(phase, hint, card, blockedMessage, problem);

  return {
    phase,
    hint,
    card,
    extras,
    note,
    torchOn,
    torchAvailable,
    stillUrl,
    zoom,
    smallCards,
    videoRef,
    overlayRef,
    startCamera: () => void startCamera(),
    flipCamera,
    toggleTorch: () => void toggleTorch(),
    openFile,
    openSample: (url) => void openSample(url),
    toggleZoom: () => {
      const next = zoomRef.current === 1 ? 2 : 1;
      zoomRef.current = next;
      setZoom(next);
      const url = stillUrlRef.current;
      if (!url) return;
      const image = new Image();
      image.onload = () => recognizeCanvas(image, image.naturalWidth, image.naturalHeight, false);
      image.src = url;
    },
    resumeCamera: () => void startCamera(),
    setMulti: (on: boolean) => {
      multiRef.current = on;
    },
    setLockedKeys: (keys: Set<string>) => {
      lockedKeysRef.current = keys;
    },
    registerFrame: (fn: (sights: { rank: CardHit["rank"]; suit: CardHit["suit"]; x: number; y: number; confidence: number }[], lockNow: boolean) => void) => {
      onFrameRef.current = fn;
    },
    pickAt: (clientX: number, clientY: number) => {
      const canvas = overlayRef.current;
      const size = frameSizeRef.current;
      if (!canvas || !size.w || !size.h) return null;
      const rect = canvas.getBoundingClientRect();
      const scale = Math.min(rect.width / size.w, rect.height / size.h);
      const offsetX = (rect.width - size.w * scale) / 2;
      const offsetY = (rect.height - size.h * scale) / 2;
      const x = (clientX - rect.left - offsetX) / scale;
      const y = (clientY - rect.top - offsetY) / scale;
      if (x < 0 || y < 0 || x > size.w || y > size.h) return null;
      const hits = [...lastHitsRef.current].reverse();
      return hits.find((hit) => hit.quad && pointInPolygon({ x, y }, hit.quad)) ?? null;
    },
  };
}

function cardsLookSmall(cards: CardHit[], width: number, height: number): boolean {
  if (!cards.length || width < 2 || height < 2) return false;
  const frame = width * height;
  let largest = 0;
  for (const card of cards) {
    if (!card.quad) continue;
    const area = polygonArea(card.quad);
    if (area > largest) largest = area;
  }
  return largest > 0 && largest < frame * 0.02;
}

function toSights(cards: CardHit[], width: number, height: number) {
  return cards.map((card) => {
    const center = card.quad ? centroid(card.quad) : { x: width / 2, y: height / 2 };
    return {
      rank: card.rank,
      suit: card.suit,
      x: width ? center.x / width : 0.5,
      y: height ? center.y / height : 0.5,
      confidence: card.confidence,
    };
  });
}

function describe(
  phase: Phase,
  hint: Recognition["hint"],
  card: CardHit | null,
  blockedMessage: string,
  problem: string,
): string {
  if (problem && !card) return problem;
  if (phase === "loading") return "Starting the recognizer on this phone. The picture stays here.";
  if (phase === "starting") return "Asking for the camera…";
  if (card) return "";
  if (phase === "blocked") return blockedMessage;
  if (hint === "unreadable") return UNREADABLE;
  if (hint === "uncertain") return UNCERTAIN;
  return SEARCHING;
}
