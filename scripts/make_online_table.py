#!/usr/bin/env python3
"""Draw GG-style tables: small digital cards, 2- and 4-colour, screen glare."""

from __future__ import annotations

import json
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont

OUT = Path("test/fixtures/online")
SANS = "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"
SYMBOL = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
SUIT_CH = {"spades": "♠", "hearts": "♥", "diamonds": "♦", "clubs": "♣"}
FOUR = {
    "spades": (28, 28, 32, 255),
    "hearts": (214, 36, 48, 255),
    "diamonds": (36, 92, 214, 255),
    "clubs": (24, 150, 72, 255),
}
TWO = {
    "spades": (24, 24, 28, 255),
    "clubs": (24, 24, 28, 255),
    "hearts": (198, 32, 44, 255),
    "diamonds": (198, 32, 44, 255),
}

BOARD = [("J", "diamonds"), ("3", "hearts"), ("6", "hearts"), ("K", "spades"), ("2", "clubs")]
HOLE = [("Q", "diamonds"), ("9", "clubs")]


def suit_glyph(suit: str, size: int, color: tuple[int, int, int, int]) -> Image.Image:
    """Same geometric pips the on-device templates were built from."""
    canvas = 240
    im = Image.new("L", (canvas, canvas if suit != "spades" and suit != "clubs" else 260), 0)
    draw = ImageDraw.Draw(im)
    if suit == "hearts":
        pts = []
        for t in np.linspace(0, 2 * np.pi, 120, endpoint=False):
            x = 16 * np.sin(t) ** 3
            y = 13 * np.cos(t) - 5 * np.cos(2 * t) - 2 * np.cos(3 * t) - np.cos(4 * t)
            pts.append((120 + x * (200 / 42), 128 - y * (190 / 40)))
        draw.polygon(pts, fill=255)
    elif suit == "diamonds":
        draw.polygon([(120, 20), (198, 120), (120, 220), (42, 120)], fill=255)
    elif suit == "spades":
        pts = []
        for t in np.linspace(0, 2 * np.pi, 120, endpoint=False):
            x = 16 * np.sin(t) ** 3
            y = 13 * np.cos(t) - 5 * np.cos(2 * t) - 2 * np.cos(3 * t) - np.cos(4 * t)
            pts.append((120 + x * (200 / 42), 150 + y * (170 / 40)))
        draw.polygon(pts, fill=255)
        draw.polygon([(108, 168), (132, 168), (147, 236), (93, 236)], fill=255)
    else:
        lobe = 46
        draw.ellipse((120 - lobe, 48, 120 + lobe, 48 + lobe * 2), fill=255)
        draw.ellipse((120 - lobe * 2 - 6, 96, 120 - 6, 96 + lobe * 2), fill=255)
        draw.ellipse((126, 96, 126 + lobe * 2, 96 + lobe * 2), fill=255)
        draw.polygon([(108, 150), (132, 150), (145, 236), (95, 236)], fill=255)
    arr = np.array(im)
    ys, xs = np.where(arr > 128)
    crop = arr[ys.min() : ys.max() + 1, xs.min() : xs.max() + 1]
    glyph = Image.fromarray(crop, "L").resize((size, max(8, int(size * crop.shape[0] / crop.shape[1]))), Image.Resampling.NEAREST)
    colored = Image.new("RGBA", glyph.size, color)
    colored.putalpha(glyph)
    return colored


def draw_card(rank: str, suit: str, four: bool, width: int = 168) -> Image.Image:
    height = int(round(width * 1.4))
    im = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(im)
    draw.rounded_rectangle((1, 1, width - 2, height - 2), radius=max(6, width // 12), fill=(252, 252, 250, 255), outline=(176, 176, 176, 255), width=max(1, width // 80))
    color = (FOUR if four else TWO)[suit]
    rank_font = ImageFont.truetype(SANS, max(14, int(width * 0.30)))
    draw.text((width * 0.07, height * 0.03), rank, font=rank_font, fill=color)
    pip = suit_glyph(suit, max(12, int(width * 0.26)), color)
    im.alpha_composite(pip, (int(width * 0.08), int(height * 0.30)))
    big_rank = ImageFont.truetype(SANS, max(18, int(width * 0.50)))
    rank_box = draw.textbbox((0, 0), rank, font=big_rank)
    rw, rh = rank_box[2] - rank_box[0], rank_box[3] - rank_box[1]
    cx, cy = width * 0.5, height * 0.42
    draw.text((cx - rw / 2 - rank_box[0], cy - rh * 0.15), rank, font=big_rank, fill=color)
    center = suit_glyph(suit, max(16, int(width * 0.40)), color)
    im.alpha_composite(center, (int(cx - center.width / 2), int(cy + rh * 0.55)))
    return im


def draw_back(width: int = 150) -> Image.Image:
    height = int(round(width * 1.4))
    im = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(im)
    draw.rounded_rectangle((1, 1, width - 2, height - 2), radius=max(6, width // 12), fill=(18, 42, 110, 255), outline=(12, 24, 64, 255), width=2)
    step = max(8, width // 9)
    for y in range(-height, height * 2, step):
        draw.line((0, y, width, y + width), fill=(40, 78, 160, 255), width=1)
        draw.line((0, y, width, y - width), fill=(40, 78, 160, 255), width=1)
    return im


def paste(scene: Image.Image, card: Image.Image, x: int, y: int, angle: float) -> None:
    spun = card.rotate(angle, expand=True, resample=Image.Resampling.BICUBIC)
    scene.alpha_composite(spun, (int(x - spun.width / 2), int(y - spun.height / 2)))


def felt(width: int, height: int) -> Image.Image:
    arr = np.zeros((height, width, 3), np.uint8)
    yy = np.linspace(0, 1, height)[:, None]
    xx = np.linspace(0, 1, width)[None, :]
    arr[:, :, 0] = 12 + 8 * xx
    arr[:, :, 1] = 78 + 28 * (1 - np.abs(yy - 0.45))
    arr[:, :, 2] = 48 + 10 * xx
    im = Image.fromarray(arr, "RGB").convert("RGBA")
    draw = ImageDraw.Draw(im)
    draw.ellipse((width * 0.08, height * 0.16, width * 0.92, height * 0.84), outline=(8, 50, 32, 255), width=10)
    # Seats, chips, and the pot line. None of these are cards.
    for cx, cy, name in ((0.16, 0.28, "Minh"), (0.84, 0.30, "Alex"), (0.50, 0.16, "Sam"), (0.50, 0.90, "Thai Ha")):
        x, y = int(cx * width), int(cy * height)
        draw.ellipse((x - 22, y - 22, x + 22, y + 22), fill=(70, 48, 36, 255))
        draw.text((x - 28, y + 26), name, font=ImageFont.truetype(SANS, 18), fill=(236, 228, 210, 255))
        for i, col in enumerate(((220, 40, 40, 255), (40, 40, 40, 255), (40, 90, 210, 255))):
            draw.ellipse((x - 36 + i * 4, y + 52 - i * 3, x - 22 + i * 4, y + 62 - i * 3), fill=col)
    pot = ImageFont.truetype(SANS, 22)
    draw.text((width * 0.40, height * 0.30), "Total Pot: 4.8 BB", font=pot, fill=(244, 236, 210, 255))
    return im


def place_table(four: bool, card_w: int = 92) -> Image.Image:
    scene = felt(1280, 720)
    gap = 16
    total = 5 * card_w + 4 * gap
    start = (1280 - total) / 2 + card_w / 2
    for i, (rank, suit) in enumerate(BOARD):
        paste(scene, draw_card(rank, suit, four, card_w), int(start + i * (card_w + gap)), 340, 0)
    # Fanned hole cards. The left card is behind; only its top-left corner stays visible.
    paste(scene, draw_card(HOLE[0][0], HOLE[0][1], four, card_w + 6), 560, 600, -18)
    paste(scene, draw_card(HOLE[1][0], HOLE[1][1], four, card_w + 8), 640, 612, 11)
    for x, y, ang in ((180, 250, 8), (1100, 260, -6), (640, 150, 2)):
        paste(scene, draw_back(card_w - 8), x, y, ang)
    return scene


def screen_photo(clean: Image.Image) -> Image.Image:
    """A phone pointed at a monitor: bezel, perspective, moire, blur."""
    src = np.array(clean.convert("RGB"))
    h, w = src.shape[:2]
    canvas = np.full((980, 1500, 3), 18, np.uint8)
    src_pts = np.float32([[0, 0], [w - 1, 0], [w - 1, h - 1], [0, h - 1]])
    dst_pts = np.float32([[210, 80], [1260, 120], [1310, 820], [160, 860]])
    warp = cv2.warpPerspective(src, cv2.getPerspectiveTransform(src_pts, dst_pts), (1500, 980))
    mask = np.any(warp > 0, axis=2)
    canvas[mask] = warp[mask]
    yy, xx = np.mgrid[0:980, 0:1500]
    moire = (np.sin(xx / 1.7) * np.sin(yy / 2.1) * 14).astype(np.float32)
    out = np.clip(canvas.astype(np.float32) + moire[:, :, None], 0, 255).astype(np.uint8)
    out = cv2.GaussianBlur(out, (3, 3), 0.7)
    noise = np.random.default_rng(3).normal(0, 4, out.shape)
    out = np.clip(out.astype(np.float32) + noise, 0, 255).astype(np.uint8)
    # A soft glare streak across the glass.
    glare = np.zeros_like(out, np.float32)
    cv2.ellipse(glare, (900, 280), (420, 40), 18, 0, 360, (255, 255, 255), -1)
    glare = cv2.GaussianBlur(glare, (0, 0), 18)
    out = np.clip(out.astype(np.float32) + glare * 0.35, 0, 255).astype(np.uint8)
    return Image.fromarray(out, "RGB")


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    scenes = []
    for name, four in (("online-2color", False), ("online-4color", True)):
        clean = place_table(four)
        path = OUT / f"{name}.png"
        clean.convert("RGB").save(path, optimize=True)
        photo = screen_photo(clean)
        photo_path = OUT / f"{name}-photo.png"
        photo.save(photo_path, optimize=True)
        cards = [f"{rank}{suit[0].upper()}" for rank, suit in BOARD + HOLE]
        scenes.append({"file": path.name, "cards": cards, "kind": "screenshot"})
        scenes.append({"file": photo_path.name, "cards": cards, "kind": "camera"})
    (OUT / "manifest.json").write_text(json.dumps({"scenes": scenes}, indent=2))
    print(f"wrote {len(scenes)} scenes in {OUT}")


if __name__ == "__main__":
    main()
