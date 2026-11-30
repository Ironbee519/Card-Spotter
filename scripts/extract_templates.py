#!/usr/bin/env python3
"""Build rank/suit templates and compressed card fixtures.

Rank and suit shapes come from the public-domain English-pattern deck
(Dmitry Fomin, CC0, Wikimedia Commons) plus a few common fonts and
geometric suit drawings. The app ships only the small glyph bitmaps.
"""

from __future__ import annotations

import argparse
import base64
import json
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"]
SUITS = ["spades", "hearts", "diamonds", "clubs"]
RANK_WORD = {
    "A": "ace",
    "J": "jack",
    "Q": "queen",
    "K": "king",
}
SUIT_LETTER = {"spades": "S", "hearts": "H", "diamonds": "D", "clubs": "C"}

FONTS = [
    ("LiberationSerif", "/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf"),
    ("LiberationSans", "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"),
    ("DejaVuSerif", "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf"),
    ("DejaVuSans", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"),
    ("NotoSerif", "/usr/share/fonts/truetype/noto/NotoSerif-Bold.ttf"),
    ("NotoSans", "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf"),
]


def pack(bits: np.ndarray, ident: str) -> dict:
    arr = (bits > 0).astype(np.uint8)
    ys, xs = np.where(arr)
    if len(xs) == 0:
        raise ValueError(f"empty glyph {ident}")
    arr = arr[ys.min() : ys.max() + 1, xs.min() : xs.max() + 1]
    if arr.shape[0] < 8 or arr.shape[1] < 3:
        raise ValueError(f"tiny glyph {ident} {arr.shape}")
    # The matcher normalizes to a small canvas, so keep the stored bitmap small.
    longest = max(arr.shape)
    if longest > 96:
        scale = 96 / longest
        arr = cv2.resize(
            arr,
            (max(1, int(round(arr.shape[1] * scale))), max(1, int(round(arr.shape[0] * scale)))),
            interpolation=cv2.INTER_AREA,
        )
        arr = (arr > 0.3).astype(np.uint8)
    raw = arr.tobytes()
    return {
        "id": ident,
        "w": int(arr.shape[1]),
        "h": int(arr.shape[0]),
        "b64": base64.b64encode(raw).decode("ascii"),
    }


def composite_white(path: Path) -> np.ndarray:
    im = cv2.imread(str(path), cv2.IMREAD_UNCHANGED)
    if im is None:
        raise FileNotFoundError(path)
    if im.ndim == 2:
        bgr = cv2.cvtColor(im, cv2.COLOR_GRAY2BGR)
        return bgr
    if im.shape[2] == 3:
        return im
    bgr = im[:, :, :3].astype(np.float32)
    alpha = (im[:, :, 3:4].astype(np.float32)) / 255.0
    white = np.full_like(bgr, 255)
    return (bgr * alpha + white * (1 - alpha)).astype(np.uint8)


def corner_components(card: np.ndarray):
    h, w = card.shape[:2]
    x0, x1 = int(0.005 * w), int(0.23 * w)
    y0, y1 = int(0.01 * h), int(0.36 * h)
    roi = card[y0:y1, x0:x1]
    gray = cv2.cvtColor(roi, cv2.COLOR_BGR2GRAY)
    _t, th = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    n, _labels, stats, _cent = cv2.connectedComponentsWithStats(th, 8)
    rh, rw = th.shape
    comps = []
    for i in range(1, n):
        x, y, cw, ch, area = stats[i]
        if area < 40:
            continue
        comps.append(
            {
                "x": int(x),
                "y": int(y),
                "w": int(cw),
                "h": int(ch),
                "area": int(area),
                "cx": x + cw / 2,
                "mask": None,
                "label": i,
            }
        )
    if not comps:
        return th, []
    max_area = max(c["area"] for c in comps)
    kept = []
    for c in comps:
        touches = c["x"] <= 1 or c["y"] <= 1 or c["x"] + c["w"] >= rw - 1 or c["y"] + c["h"] >= rh - 1
        if c["area"] < max_area * 0.08:
            continue
        if touches and c["area"] < max_area * 0.25:
            continue
        if c["cx"] > rw * 0.55:
            continue
        kept.append(c)
    kept.sort(key=lambda c: (c["y"], c["x"]))
    bands: list[list] = []
    for c in kept:
        if not bands:
            bands.append([c])
            continue
        last = bands[-1]
        top = min(x["y"] for x in last)
        bot = max(x["y"] + x["h"] for x in last)
        overlap = min(bot, c["y"] + c["h"]) - max(top, c["y"])
        min_h = min(c["h"], bot - top)
        if overlap > min_h * 0.35:
            last.append(c)
        else:
            bands.append([c])
    glyphs = []
    for band in bands[:2]:
        x0b = min(c["x"] for c in band)
        y0b = min(c["y"] for c in band)
        x1b = max(c["x"] + c["w"] for c in band)
        y1b = max(c["y"] + c["h"] for c in band)
        crop = th[y0b:y1b, x0b:x1b]
        # Keep only pixels that belong to the band's boxes, so a neighboring
        # speck inside the union rectangle does not get included.
        mask = np.zeros_like(crop)
        for c in band:
            mask[c["y"] - y0b : c["y"] - y0b + c["h"], c["x"] - x0b : c["x"] - x0b + c["w"]] = crop[
                c["y"] - y0b : c["y"] - y0b + c["h"], c["x"] - x0b : c["x"] - x0b + c["w"]
            ]
        glyphs.append(mask)
    return th, glyphs


def render_text(text: str, font_path: str, size: int = 180) -> np.ndarray:
    font = ImageFont.truetype(font_path, size)
    probe = ImageDraw.Draw(Image.new("L", (8, 8)))
    bbox = probe.textbbox((0, 0), text, font=font)
    pad = 12
    w = max(8, bbox[2] - bbox[0] + pad * 2)
    h = max(8, bbox[3] - bbox[1] + pad * 2)
    im = Image.new("L", (w, h), 0)
    draw = ImageDraw.Draw(im)
    draw.text((pad - bbox[0], pad - bbox[1]), text, font=font, fill=255)
    arr = np.array(im)
    return (arr > 140).astype(np.uint8) * 255


def draw_suits() -> dict[str, list[tuple[str, np.ndarray]]]:
    out: dict[str, list[tuple[str, np.ndarray]]] = {s: [] for s in SUITS}

    def heart(width=200, height=190, cleft=1.0) -> np.ndarray:
        im = Image.new("L", (240, 240), 0)
        d = ImageDraw.Draw(im)
        pts = []
        for t in np.linspace(0, 2 * np.pi, 120, endpoint=False):
            x = 16 * np.sin(t) ** 3
            y = 13 * np.cos(t) - 5 * np.cos(2 * t) - 2 * np.cos(3 * t) - np.cos(4 * t)
            pts.append((120 + x * (width / 42), 128 - y * (height / 40) * cleft))
        d.polygon(pts, fill=255)
        return np.array(im)

    def diamond(half_w=78, half_h=100) -> np.ndarray:
        im = Image.new("L", (240, 240), 0)
        d = ImageDraw.Draw(im)
        d.polygon([(120, 120 - half_h), (120 + half_w, 120), (120, 120 + half_h), (120 - half_w, 120)], fill=255)
        return np.array(im)

    def spade(width=200, height=170, stem=54) -> np.ndarray:
        im = Image.new("L", (240, 260), 0)
        d = ImageDraw.Draw(im)
        pts = []
        for t in np.linspace(0, 2 * np.pi, 120, endpoint=False):
            x = 16 * np.sin(t) ** 3
            y = 13 * np.cos(t) - 5 * np.cos(2 * t) - 2 * np.cos(3 * t) - np.cos(4 * t)
            pts.append((120 + x * (width / 42), 150 + y * (height / 40)))
        d.polygon(pts, fill=255)
        d.polygon([(108, 168), (132, 168), (120 + stem / 2, 236), (120 - stem / 2, 236)], fill=255)
        return np.array(im)

    def club(lobe=46, stem=50) -> np.ndarray:
        im = Image.new("L", (240, 260), 0)
        d = ImageDraw.Draw(im)
        d.ellipse((120 - lobe, 48, 120 + lobe, 48 + lobe * 2), fill=255)
        d.ellipse((120 - lobe * 2 - 6, 96, 120 - 6, 96 + lobe * 2), fill=255)
        d.ellipse((126, 96, 126 + lobe * 2, 96 + lobe * 2), fill=255)
        d.polygon([(108, 150), (132, 150), (120 + stem / 2, 236), (120 - stem / 2, 236)], fill=255)
        return np.array(im)

    variants = {
        "hearts": [("geo", heart()), ("geo-wide", heart(230, 170)), ("geo-tall", heart(180, 210))],
        "diamonds": [("geo", diamond()), ("geo-wide", diamond(96, 88)), ("geo-slim", diamond(62, 110))],
        "spades": [("geo", spade()), ("geo-wide", spade(230, 160, 48)), ("geo-tall", spade(180, 190, 40))],
        "clubs": [("geo", club()), ("geo-big", club(52, 46)), ("geo-slim", club(40, 58))],
    }
    for suit, items in variants.items():
        for name, arr in items:
            out[suit].append((name, (arr > 128).astype(np.uint8) * 255))
    return out


def save_preview(doc: dict, path: Path) -> None:
    cells = []
    for rank in RANKS:
        for glyph in doc["ranks"][rank][:2]:
            raw = np.frombuffer(base64.b64decode(glyph["b64"]), dtype=np.uint8).reshape(glyph["h"], glyph["w"])
            cells.append(raw)
    for suit in SUITS:
        for glyph in doc["suits"][suit][:3]:
            raw = np.frombuffer(base64.b64decode(glyph["b64"]), dtype=np.uint8).reshape(glyph["h"], glyph["w"])
            cells.append(raw)
    thumb = 80
    cols = 12
    rows = (len(cells) + cols - 1) // cols
    sheet = np.full((rows * thumb, cols * thumb), 30, np.uint8)
    for i, cell in enumerate(cells):
        r, c = divmod(i, cols)
        scale = min((thumb - 8) / cell.shape[1], (thumb - 8) / cell.shape[0])
        dw, dh = max(1, int(cell.shape[1] * scale)), max(1, int(cell.shape[0] * scale))
        resized = cv2.resize(cell * 255, (dw, dh), interpolation=cv2.INTER_NEAREST)
        y = r * thumb + (thumb - dh) // 2
        x = c * thumb + (thumb - dw) // 2
        sheet[y : y + dh, x : x + dw] = resized
    cv2.imwrite(str(path), sheet)


def write_fixtures(src_dir: Path, dest_dir: Path) -> None:
    dest_dir.mkdir(parents=True, exist_ok=True)
    for suit in SUITS:
        for rank in RANKS:
            word = RANK_WORD.get(rank, rank)
            src = src_dir / f"{word}_of_{suit}.png"
            im = cv2.imread(str(src), cv2.IMREAD_UNCHANGED)
            if im is None:
                raise FileNotFoundError(src)
            h, w = im.shape[:2]
            scale = 640 / w
            resized = cv2.resize(im, (640, int(round(h * scale))), interpolation=cv2.INTER_AREA)
            code = f"{rank}{SUIT_LETTER[suit]}"
            out = dest_dir / f"{code}.png"
            cv2.imwrite(str(out), resized, [cv2.IMWRITE_PNG_COMPRESSION, 9])


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--cards", type=Path, default=Path("/tmp/english-cards"))
    parser.add_argument("--out", type=Path, default=Path("public/templates.json"))
    parser.add_argument("--fixtures", type=Path, default=Path("test/fixtures/cards"))
    parser.add_argument("--preview", type=Path, default=Path("/tmp/templates_preview.png"))
    args = parser.parse_args()

    ranks: dict[str, list] = {r: [] for r in RANKS}
    suits: dict[str, list] = {s: [] for s in SUITS}

    for suit in ("spades", "hearts"):
        for rank in RANKS:
            word = RANK_WORD.get(rank, rank)
            path = args.cards / f"{word}_of_{suit}.png"
            _th, glyphs = corner_components(composite_white(path))
            if len(glyphs) < 2:
                raise SystemExit(f"expected rank and suit in {path}, got {len(glyphs)}")
            ranks[rank].append(pack(glyphs[0], f"english-{suit}-{rank}"))
            if rank == "A":
                suits[suit].append(pack(glyphs[1], f"english-{suit}"))

    for suit in ("diamonds", "clubs"):
        path = args.cards / f"ace_of_{suit}.png"
        _th, glyphs = corner_components(composite_white(path))
        if len(glyphs) < 2:
            raise SystemExit(f"expected suit pip in {path}")
        suits[suit].append(pack(glyphs[1], f"english-{suit}"))

    for name, font_path in FONTS:
        for rank in RANKS:
            rendered = render_text(rank, font_path)
            ranks[rank].append(pack(rendered, f"font-{name}-{rank}"))

    # Unicode suit glyphs from DejaVu, a second drawing of the four suits.
    symbol_font = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
    for ch, suit in (("♠", "spades"), ("♥", "hearts"), ("♦", "diamonds"), ("♣", "clubs")):
        suits[suit].append(pack(render_text(ch, symbol_font, 220), f"unicode-{suit}"))

    for suit, items in draw_suits().items():
        for name, arr in items:
            suits[suit].append(pack(arr, f"{name}-{suit}"))

    doc = {
        "version": 1,
        "note": "Glyph bitmaps for on-device matching. English-pattern shapes are from Dmitry Fomin's CC0 deck.",
        "ranks": ranks,
        "suits": suits,
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(doc, separators=(",", ":")))
    print(f"wrote {args.out} ({args.out.stat().st_size} bytes)")
    for rank in RANKS:
        print(f"  rank {rank}: {len(ranks[rank])} templates")
    for suit in SUITS:
        print(f"  suit {suit}: {len(suits[suit])} templates")
    save_preview(doc, args.preview)
    print(f"preview {args.preview}")
    if args.cards.exists():
        write_fixtures(args.cards, args.fixtures)
        total = sum(p.stat().st_size for p in args.fixtures.glob("*.png"))
        print(f"fixtures {args.fixtures} {len(list(args.fixtures.glob('*.png')))} files, {total} bytes")


if __name__ == "__main__":
    main()
