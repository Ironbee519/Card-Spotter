#!/usr/bin/env python3
"""App icons and a few felt-table photos for the in-app sample button."""

from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
CARDS = ROOT / "test" / "fixtures" / "cards"
SAMPLES = ROOT / "public" / "samples"
ICONS = ROOT / "public" / "icons"


def felt(height: int, width: int, seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    bg = np.zeros((height, width, 3), np.float32)
    bg[:, :, 0] = 22
    bg[:, :, 1] = 64
    bg[:, :, 2] = 42
    noise = rng.normal(0, 7, (height, width, 1))
    shade = np.linspace(-8, 10, height, dtype=np.float32)[:, None, None]
    return np.clip(bg + noise + shade, 0, 255).astype(np.uint8)


def composite(code: str, angle: float, seed: int, card_width: int = 470) -> np.ndarray:
    card = cv2.imread(str(CARDS / f"{code}.png"), cv2.IMREAD_UNCHANGED)
    if card is None:
        raise SystemExit(f"missing {code}")
    ch, cw = card.shape[:2]
    height, width = 1180, 820
    scene = felt(height, width, seed)
    dw = card_width
    dh = dw * (ch / cw)
    theta = np.deg2rad(angle)
    cx, cy = width * 0.5, height * 0.46
    corners = np.array([[-dw / 2, -dh / 2], [dw / 2, -dh / 2], [dw / 2, dh / 2], [-dw / 2, dh / 2]], np.float32)
    rot = np.array([[np.cos(theta), -np.sin(theta)], [np.sin(theta), np.cos(theta)]], np.float32)
    dst = corners @ rot.T
    dst[:, 0] += cx
    dst[:, 1] += cy
    src = np.array([[0, 0], [cw, 0], [cw, ch], [0, ch]], np.float32)
    matrix = cv2.getPerspectiveTransform(src, dst)
    warped = cv2.warpPerspective(card, matrix, (width, height), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=(0, 0, 0, 0))
    alpha = warped[:, :, 3:4].astype(np.float32) / 255.0
    color = warped[:, :, :3].astype(np.float32)
    out = scene.astype(np.float32) * (1 - alpha) + color * alpha
    return np.clip(out, 0, 255).astype(np.uint8)


def draw_icon(size: int, maskable: bool) -> Image.Image:
    felt_color = (16, 46, 36, 255)
    image = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    canvas = ImageDraw.Draw(image)
    if maskable:
        canvas.rectangle((0, 0, size, size), fill=felt_color)
        inset = int(size * 0.18)
    else:
        canvas.rounded_rectangle((0, 0, size - 1, size - 1), radius=int(size * 0.22), fill=felt_color)
        inset = int(size * 0.16)

    card = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(card)
    left, top = inset, int(size * 0.14)
    right, bottom = size - inset, int(size * 0.88)
    draw.rounded_rectangle((left, top, right, bottom), radius=int(size * 0.07), fill=(244, 239, 228, 255))
    rank_font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", int(size * 0.26))
    suit_font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", int(size * 0.2))
    draw.text((left + int(size * 0.07), top + int(size * 0.04)), "A", font=rank_font, fill=(22, 18, 16, 255))
    draw.text((left + int(size * 0.09), top + int(size * 0.30)), "♠", font=suit_font, fill=(22, 18, 16, 255))
    card = card.rotate(7, resample=Image.Resampling.BICUBIC, center=(size / 2, size / 2))
    image.alpha_composite(card)
    return image


def main() -> None:
    SAMPLES.mkdir(parents=True, exist_ok=True)
    ICONS.mkdir(parents=True, exist_ok=True)
    shots = [
        ("ace-of-spades", "AS", 8, 2),
        ("ten-of-hearts", "10H", -14, 5),
        ("queen-of-diamonds", "QD", 6, 9),
    ]
    for name, code, angle, seed in shots:
        image = composite(code, angle, seed)
        path = SAMPLES / f"{name}.jpg"
        cv2.imwrite(str(path), image, [cv2.IMWRITE_JPEG_QUALITY, 82])
        print(path, path.stat().st_size)

    for size, name in ((192, "icon-192.png"), (512, "icon-512.png"), (180, "apple-touch-icon.png")):
        draw_icon(size, maskable=False).save(ICONS / name)
    draw_icon(512, maskable=True).save(ICONS / "icon-maskable-512.png")
    draw_icon(64, maskable=False).save(ROOT / "public" / "favicon.png")
    print("icons ready")


if __name__ == "__main__":
    main()
