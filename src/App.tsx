import { Camera, ImagePlus, SwitchCamera, Zap, ZapOff } from "lucide-react";
import { useRef, useState } from "react";
import { CombosScreen } from "./components/CombosScreen.tsx";
import { Button } from "./components/ui/button.tsx";
import { useScanner } from "./hooks/useScanner.ts";
import { SUIT_SYMBOL, cardName, isRedSuit } from "./lib/names.ts";
import type { CardHit } from "./vision/types.ts";

const SAMPLES = ["ace-of-spades.jpg", "ten-of-hearts.jpg", "queen-of-diamonds.jpg"].map(
  (name) => `${import.meta.env.BASE_URL}samples/${name}`,
);

export default function App() {
  const scanner = useScanner();
  const fileRef = useRef<HTMLInputElement>(null);
  const sampleRef = useRef(0);
  const [tab, setTab] = useState<"spot" | "combos">("spot");
  const tapRef = useRef<(hit: CardHit) => void>(() => {});
  const nav = navigator as Navigator & { standalone?: boolean };
  const installed = window.matchMedia("(display-mode: standalone)").matches || nav.standalone === true;

  scanner.setMulti(tab === "combos");
  const suitColor = scanner.card && isRedSuit(scanner.card.suit) ? "var(--red)" : "var(--ink)";
  const showGuide = scanner.phase === "live" && !scanner.card && scanner.hint === "searching";

  return (
    <main className="device">
      <nav className="tabs" aria-label="Sections">
        <button type="button" data-tab="spot" aria-selected={tab === "spot"} onClick={() => setTab("spot")}>
          Spotter
        </button>
        <button type="button" data-tab="combos" aria-selected={tab === "combos"} onClick={() => setTab("combos")}>
          Combos
        </button>
      </nav>
      <div className={`${tab === "spot" ? "stage" : "stage stage-scan"}${scanner.zoom > 1 ? " stage-zoom" : ""}`}>
        <video
          ref={scanner.videoRef}
          autoPlay
          muted
          playsInline
          style={{ visibility: scanner.stillUrl ? "hidden" : "visible" }}
        />
        {scanner.stillUrl ? <img src={scanner.stillUrl} alt="The photo being read" /> : null}
        <canvas
          ref={scanner.overlayRef}
          style={{ pointerEvents: tab === "combos" ? "auto" : "none" }}
          onClick={(event) => {
            if (tab !== "combos") return;
            const hit = scanner.pickAt(event.clientX, event.clientY);
            if (hit) tapRef.current(hit);
          }}
        />
        {showGuide && tab === "spot" && scanner.zoom === 1 ? <div className="guide" aria-hidden="true" /> : null}
        <header className="topbar">
          <div>
            <h1>{tab === "combos" ? "Scanning the table" : "Card Spotter"}</h1>
            <p>
              {scanner.smallCards
                ? "Cards are small in the picture. Tap 2×."
                : tab === "combos"
                  ? "Hold steady until the boxes turn solid"
                  : "Rank and suit, on this phone"}
            </p>
          </div>
          <div className="flex gap-2">
            {scanner.torchAvailable ? (
              <Button variant="ghost" size="icon" aria-label={scanner.torchOn ? "Turn light off" : "Turn light on"} onClick={scanner.toggleTorch}>
                {scanner.torchOn ? <ZapOff /> : <Zap />}
              </Button>
            ) : null}
            {scanner.phase === "live" || scanner.phase === "still" ? (
              <Button variant="ghost" size="icon" aria-label={scanner.zoom > 1 ? "Zoom out" : "Zoom in"} onClick={scanner.toggleZoom}>
                {scanner.zoom > 1 ? "1×" : "2×"}
              </Button>
            ) : null}
            {scanner.phase === "live" ? (
              <Button variant="ghost" size="icon" aria-label="Switch camera" onClick={scanner.flipCamera}>
                <SwitchCamera />
              </Button>
            ) : null}
          </div>
        </header>
      </div>

      <div className="combos-wrap" hidden={tab !== "combos"}>
        <CombosScreen registerFrame={scanner.registerFrame} setLockedKeys={scanner.setLockedKeys} bindTap={(fn) => { tapRef.current = fn; }} />
      </div>

      <section className="sheet" aria-live="polite" hidden={tab !== "spot"}>
        <div className="readout">
          {scanner.card ? (
            <div className="pip" style={{ color: suitColor }} aria-hidden="true">
              <span className="corner">
                <span className="rank">{scanner.card.rank}</span>
                <span className="suit">{SUIT_SYMBOL[scanner.card.suit]}</span>
              </span>
              <span className="center-suit">{SUIT_SYMBOL[scanner.card.suit]}</span>
              <span className="corner-br">
                <span className="rank">{scanner.card.rank}</span>
                <span className="suit">{SUIT_SYMBOL[scanner.card.suit]}</span>
              </span>
            </div>
          ) : null}
          <div>
            <h2 className="name">
              {scanner.card && scanner.extras.length > 0
                ? `${scanner.extras.length + 1} cards`
                : scanner.card
                  ? cardName(scanner.card.rank, scanner.card.suit)
                  : headline(scanner.phase, scanner.hint)}
            </h2>
            {scanner.card && scanner.extras.length > 0 ? (
              <p className="sub">{[scanner.card, ...scanner.extras].map((hit) => cardName(hit.rank, hit.suit)).join(", ")}.</p>
            ) : scanner.note ? (
              <p className="sub">{scanner.note}</p>
            ) : null}
          </div>
        </div>

        <div className="actions">
          {scanner.phase === "blocked" || scanner.phase === "still" ? (
            <Button size="lg" onClick={scanner.resumeCamera}>
              <Camera />
              {scanner.phase === "still" ? "Back to camera" : "Turn on the camera"}
            </Button>
          ) : null}
          <Button
            variant={scanner.phase === "live" ? "outline" : "secondary"}
            onClick={() => fileRef.current?.click()}
          >
            <ImagePlus />
            Use a photo
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              const url = SAMPLES[sampleRef.current % SAMPLES.length];
              sampleRef.current += 1;
              scanner.openSample(url);
            }}
          >
            Try a sample
          </Button>
        </div>
        <input
          ref={fileRef}
          className="sr-only"
          type="file"
          accept="image/*"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) scanner.openFile(file);
            event.target.value = "";
          }}
        />
        {installed ? null : (
          <p className="home-hint">
            On an iPhone, use Share, then Add to Home Screen. On Android, use the Chrome menu, then Install app or Add to Home screen.
          </p>
        )}
      </section>
    </main>
  );
}

function headline(phase: string, hint: string): string {
  if (phase === "loading" || phase === "starting") return "Getting ready";
  if (phase === "blocked") return "Camera is off";
  if (hint === "unreadable") return "Can’t read that corner";
  if (hint === "uncertain") return "Not sure yet";
  return "No card yet";
}
