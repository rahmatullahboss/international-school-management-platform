#!/usr/bin/env python3
"""Generate crisp Ozzyl School branded Android launcher icons and splash screens."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

LANCZOS = getattr(Image, "Resampling", Image).LANCZOS
RES_DIR = Path("apps/capacitor-shell/android/app/src/main/res")

EMERALD_DARK = (6, 78, 59, 255)      # #064e3b
EMERALD_MID = (4, 120, 87, 255)      # #047857
EMERALD_BRIGHT = (5, 150, 105, 255)  # #059669
MINT_SOFT = (209, 250, 229, 255)     # #d1fae5
WHITE = (255, 255, 255, 255)
GOLD_ACCENT = (251, 191, 36, 255)    # #fbbf24


def make_gradient(width: int, height: int) -> Image.Image:
    img = Image.new("RGBA", (width, height), EMERALD_MID)
    px = img.load()
    for y in range(height):
        t = y / max(1, height - 1)
        r = int(EMERALD_DARK[0] * (1 - t) + EMERALD_BRIGHT[0] * t)
        g = int(EMERALD_DARK[1] * (1 - t) + EMERALD_BRIGHT[1] * t)
        b = int(EMERALD_DARK[2] * (1 - t) + EMERALD_BRIGHT[2] * t)
        for x in range(width):
            px[x, y] = (r, g, b, 255)
    return img


def draw_ozzyl_crest(draw: ImageDraw.ImageDraw, cx: float, cy: float, radius: float) -> None:
    # Subtle outer ring
    ring_w = max(2, int(radius * 0.055))
    draw.ellipse(
        [cx - radius, cy - radius, cx + radius, cy + radius],
        outline=(255, 255, 255, 70),
        width=ring_w,
    )
    # Graduation cap top diamond
    top_y = cy - radius * 0.50
    mid_y = cy - radius * 0.10
    left_x = cx - radius * 0.68
    right_x = cx + radius * 0.68
    bot_y = cy + radius * 0.24
    draw.polygon(
        [(cx, top_y), (right_x, mid_y), (cx, bot_y), (left_x, mid_y)],
        fill=WHITE,
    )
    # Cap base / book body
    base_left = cx - radius * 0.42
    base_right = cx + radius * 0.42
    base_top = cy + radius * 0.12
    base_bot = cy + radius * 0.50
    draw.polygon(
        [
            (base_left, base_top),
            (cx, cy + radius * 0.34),
            (base_right, base_top),
            (base_right, base_bot - radius * 0.08),
            (cx, base_bot + radius * 0.08),
            (base_left, base_bot - radius * 0.08),
        ],
        fill=MINT_SOFT,
    )
    # Tassel cord + gold drop
    tassel_x = cx + radius * 0.54
    tassel_top = mid_y + radius * 0.04
    tassel_bot = cy + radius * 0.46
    draw.line(
        [(tassel_x, tassel_top), (tassel_x, tassel_bot)],
        fill=GOLD_ACCENT,
        width=max(3, int(radius * 0.075)),
    )
    dot_r = radius * 0.095
    draw.ellipse(
        [tassel_x - dot_r, tassel_bot - dot_r, tassel_x + dot_r, tassel_bot + dot_r],
        fill=GOLD_ACCENT,
    )


def render_icon(size: int, round_mask: bool = False, foreground_only: bool = False) -> Image.Image:
    ss = 4
    w = size * ss
    if foreground_only:
        img = Image.new("RGBA", (w, w), (0, 0, 0, 0))
        draw = ImageDraw.Draw(img)
        # Android adaptive icon safe zone is central 66%
        draw_ozzyl_crest(draw, w / 2, w / 2, w * 0.28)
    else:
        img = make_gradient(w, w)
        draw = ImageDraw.Draw(img)
        draw_ozzyl_crest(draw, w / 2, w / 2, w * 0.36)
        if round_mask:
            mask = Image.new("L", (w, w), 0)
            mdraw = ImageDraw.Draw(mask)
            mdraw.ellipse([0, 0, w - 1, w - 1], fill=255)
            out = Image.new("RGBA", (w, w), (0, 0, 0, 0))
            out.paste(img, (0, 0), mask)
            img = out
        else:
            mask = Image.new("L", (w, w), 0)
            mdraw = ImageDraw.Draw(mask)
            r = int(w * 0.22)
            mdraw.rounded_rectangle([0, 0, w - 1, w - 1], radius=r, fill=255)
            out = Image.new("RGBA", (w, w), (0, 0, 0, 0))
            out.paste(img, (0, 0), mask)
            img = out
    return img.resize((size, size), LANCZOS)


def load_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for path in [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    ]:
        if Path(path).exists():
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def render_splash(width: int, height: int) -> Image.Image:
    img = make_gradient(width, height)
    draw = ImageDraw.Draw(img)
    unit = min(width, height)
    cx = width / 2
    cy = height * 0.44
    badge_r = unit * 0.17

    # Soft translucent badge behind crest
    draw.ellipse(
        [cx - badge_r * 1.25, cy - badge_r * 1.25, cx + badge_r * 1.25, cy + badge_r * 1.25],
        fill=(255, 255, 255, 26),
    )
    draw_ozzyl_crest(draw, cx, cy, badge_r)

    title_font = load_font(max(18, int(unit * 0.072)))
    sub_font = load_font(max(12, int(unit * 0.032)))
    title = "Ozzyl School"
    subtitle = "SCHOOL & MADRASA PLATFORM"

    tb = draw.textbbox((0, 0), title, font=title_font)
    tw = tb[2] - tb[0]
    ty = cy + badge_r * 1.55
    draw.text((cx - tw / 2, ty), title, fill=WHITE, font=title_font)

    sb = draw.textbbox((0, 0), subtitle, font=sub_font)
    sw = sb[2] - sb[0]
    sy = ty + (tb[3] - tb[1]) + max(8, int(unit * 0.024))
    draw.text((cx - sw / 2, sy), subtitle, fill=MINT_SOFT, font=sub_font)

    return img


def main() -> None:
    mipmap_sizes = {
        "mipmap-mdpi": (48, 108),
        "mipmap-hdpi": (72, 162),
        "mipmap-xhdpi": (96, 216),
        "mipmap-xxhdpi": (144, 324),
        "mipmap-xxxhdpi": (192, 432),
    }
    for folder, (icon_px, fg_px) in mipmap_sizes.items():
        d = RES_DIR / folder
        d.mkdir(parents=True, exist_ok=True)
        render_icon(icon_px, round_mask=False).save(d / "ic_launcher.png")
        render_icon(icon_px, round_mask=True).save(d / "ic_launcher_round.png")
        render_icon(fg_px, foreground_only=True).save(d / "ic_launcher_foreground.png")

    splash_sizes = {
        "drawable": (480, 800),
        "drawable-port-mdpi": (320, 480),
        "drawable-port-hdpi": (480, 800),
        "drawable-port-xhdpi": (720, 1280),
        "drawable-port-xxhdpi": (960, 1600),
        "drawable-port-xxxhdpi": (1280, 1920),
        "drawable-land-mdpi": (480, 320),
        "drawable-land-hdpi": (800, 480),
        "drawable-land-xhdpi": (1280, 720),
        "drawable-land-xxhdpi": (1600, 960),
        "drawable-land-xxxhdpi": (1920, 1280),
    }
    for folder, (w, h) in splash_sizes.items():
        d = RES_DIR / folder
        d.mkdir(parents=True, exist_ok=True)
        render_splash(w, h).save(d / "splash.png")

    print("Generated all Ozzyl School Android launcher icons and splash screens.")


if __name__ == "__main__":
    main()
