import os
import tempfile
import re
import textwrap
import subprocess
import render_ops
import urllib.request
import uuid
from PIL import Image, ImageDraw, ImageFont, ImageFilter

from ffmpeg_utils import video_encode_args, QUALITY, METADATA_SCRUB


def _truncate_bytes(text, max_bytes):
    """Trim to a byte budget without splitting a multi-byte character.

    Deliberately duplicated from main.truncate_bytes: this module stays free of
    main's heavy imports (cv2, mediapipe, torch) so it can be used standalone.
    """
    encoded = text.encode("utf-8")
    if len(encoded) <= max_bytes:
        return text
    return encoded[:max_bytes].decode("utf-8", "ignore")

FONT_URL = "https://github.com/googlefonts/noto-fonts/raw/main/hinted/ttf/NotoSerif/NotoSerif-Bold.ttf"
FONT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fonts")
FONT_PATH = os.path.join(FONT_DIR, "NotoSerif-Bold.ttf")
# Bundled (SIL OFL, see fonts/Montserrat-OFL.txt): the "pill" look's sans.
PILL_FONT_PATH = os.path.join(FONT_DIR, "Montserrat-ExtraBold.ttf")

# Typefaces the hook editor offers, all bundled so the server render and the
# browser preview use the same file. The size factor (share of the box width)
# evens out their visual weight: Anton is condensed, Montserrat wide.
HOOK_FONTS = {
    "montserrat": (PILL_FONT_PATH, 0.064),
    "anton": (os.path.join(FONT_DIR, "Anton-Regular.ttf"), 0.08),
    "serif": (FONT_PATH, 0.05),
}
# Any other name is an installed family (font_catalog, the same list the
# caption editor offers), sized like a regular-width sans.
SYSTEM_FONT_FACTOR = 0.06


def resolve_hook_font(font):
    """(path, size factor) for a HOOK_FONTS key or an installed family name;
    Montserrat when the name is unknown or the family is not installed."""
    if font in HOOK_FONTS:
        return HOOK_FONTS[font]
    if font:
        try:
            import font_catalog
            path = font_catalog.find(font, bold=True)
        except Exception:
            path = None
        if path:
            return path, SYSTEM_FONT_FACTOR
    return HOOK_FONTS["montserrat"]

# Codepoint ranges NotoSerif has no glyphs for (would render as tofu boxes).
_EMOJI_RE = re.compile(
    "["
    "\U0001F000-\U0001FAFF"  # emoticons, symbols, transport, supplemental
    "\U00002600-\U000027BF"  # misc symbols + dingbats
    "\U0001F1E6-\U0001F1FF"  # regional indicators (flags)
    "\U00002B00-\U00002BFF"  # arrows, stars
    "\U0000FE0E\U0000FE0F"   # variation selectors
    "\U0000200D"             # zero-width joiner
    "\U000020E3"             # combining keycap
    "]+"
)

# Emoji-capable fonts, probed at runtime (Windows, WSL, Linux/Docker, macOS).
_EMOJI_FONT_CANDIDATES = [
    "C:\\Windows\\Fonts\\seguiemj.ttf",
    "/mnt/c/Windows/Fonts/seguiemj.ttf",
    "/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf",
    "/usr/share/fonts/noto-emoji/NotoColorEmoji.ttf",
    "/System/Library/Fonts/Apple Color Emoji.ttc",
]


# Bitmap strike sizes color-emoji fonts ship with. NotoColorEmoji (the font
# the Docker image installs) ONLY loads at its strike size — asking for an
# arbitrary size raises "invalid pixel size" — so glyphs are rendered at the
# native size and rescaled at draw time.
_EMOJI_BITMAP_SIZES = [109, 128, 136, 160, 96, 72, 64, 32]


def _load_emoji_font(font_size):
    """Return (font, native_size) for an emoji-capable font, or None.

    native_size == font_size for scalable fonts (Segoe UI Emoji); for
    fixed-bitmap fonts (NotoColorEmoji) it is the strike size the font
    actually loaded at, and the renderer scales glyphs down from it."""
    for path in _EMOJI_FONT_CANDIDATES:
        if not os.path.exists(path):
            continue
        try:
            return ImageFont.truetype(path, font_size), font_size
        except Exception:
            pass
        for native in _EMOJI_BITMAP_SIZES:
            try:
                return ImageFont.truetype(path, native), native
            except Exception:
                continue
    return None


def _split_emoji_runs(text):
    """Split text into (is_emoji, chunk) runs."""
    runs = []
    pos = 0
    for m in _EMOJI_RE.finditer(text):
        if m.start() > pos:
            runs.append((False, text[pos:m.start()]))
        runs.append((True, m.group()))
        pos = m.end()
    if pos < len(text):
        runs.append((False, text[pos:]))
    return runs


def _emoji_scale(font, emoji_font):
    """Draw-time scale factor from the emoji font's native size to the text
    size. 1.0 for scalable emoji fonts; < 1 for fixed-bitmap strikes."""
    efont, native = emoji_font
    target = getattr(font, "size", native)
    return target / float(native) if native else 1.0


def _measure_width(draw, text, font, emoji_font):
    """Pixel width of a line, measuring emoji runs with the emoji font.

    emoji_font is the (font, native_size) pair from _load_emoji_font, or None."""
    width = 0.0
    for is_emoji, chunk in _split_emoji_runs(text):
        if is_emoji and emoji_font:
            width += (draw.textlength(chunk, font=emoji_font[0])
                      * _emoji_scale(font, emoji_font))
        else:
            width += draw.textlength(chunk, font=font)
    return width


def _render_emoji_chunk(chunk, emoji_font, scale, fill):
    """Rasterize an emoji run at the font's native size, scaled to the text
    size. Returns an RGBA image ready to alpha-composite, or None."""
    efont, native = emoji_font
    probe = ImageDraw.Draw(Image.new('RGBA', (1, 1)))
    w = int(probe.textlength(chunk, font=efont))
    if w <= 0:
        return None
    # Emoji glyphs can overshoot the em box slightly; 1.3x covers it.
    tmp = Image.new('RGBA', (w, int(native * 1.3)), (0, 0, 0, 0))
    d = ImageDraw.Draw(tmp)
    try:
        d.text((0, 0), chunk, font=efont, embedded_color=True)
    except TypeError:
        d.text((0, 0), chunk, font=efont, fill=fill)
    if scale == 1.0:
        return tmp
    return tmp.resize((max(int(w * scale), 1), max(int(tmp.height * scale), 1)),
                      Image.LANCZOS)


def _draw_mixed(img, draw, xy, text, font, emoji_font, fill, outline=None):
    """Draw a line onto img, rendering emoji runs with the emoji font (in
    color if supported, rescaled when the font is a fixed-size bitmap).
    outline: optional (color, px) stroke drawn under the text."""
    x, y = xy
    stroke_w = outline[1] if outline else 0
    stroke_fill = outline[0] if outline else None
    for is_emoji, chunk in _split_emoji_runs(text):
        if is_emoji and emoji_font:
            scale = _emoji_scale(font, emoji_font)
            rendered = _render_emoji_chunk(chunk, emoji_font, scale, fill)
            if rendered is not None:
                img.alpha_composite(rendered, (int(x), int(y)))
                x += draw.textlength(chunk, font=emoji_font[0]) * scale
        else:
            if stroke_w:
                draw.text((x, y), chunk, font=font, fill=fill,
                          stroke_width=stroke_w, stroke_fill=stroke_fill)
            else:
                draw.text((x, y), chunk, font=font, fill=fill)
            x += draw.textlength(chunk, font=font)


def _break_long_word(draw, word, font, emoji_font, max_width):
    """Character-level hard wrap for a single word wider than max_width."""
    pieces = []
    current = ""
    for ch in word:
        if current and _measure_width(draw, current + ch, font, emoji_font) > max_width:
            pieces.append(current)
            current = ch
        else:
            current += ch
    if current:
        pieces.append(current)
    return pieces

def download_font_if_needed():
    """Downloads a serif font for the hook text if not present."""
    if not os.path.exists(FONT_DIR):
        os.makedirs(FONT_DIR)
    if not os.path.exists(FONT_PATH):
        print(f"⬇️ Downloading font from {FONT_URL}...")
        try:
            # Add user agent to avoid 403s slightly
            req = urllib.request.Request(
                FONT_URL, 
                headers={'User-Agent': 'Mozilla/5.0'}
            )
            with urllib.request.urlopen(req) as response, open(FONT_PATH, 'wb') as out_file:
                out_file.write(response.read())
            print("✅ Font downloaded.")
        except Exception as e:
            print(f"❌ Failed to download font: {e}")

# Hook visual styles. Each maps to box fill (RGBA, alpha 0 = no box), text
# color, and an optional text outline (color, px) for box-less looks.
HOOK_STYLES = {
    # Default. TikTok-native look: every line its own white rounded box,
    # black bold sans (Montserrat ExtraBold).
    "pill":    {"box": (255, 255, 255, 250), "text": (0, 0, 0), "outline": None, "shadow": False,
                "font": PILL_FONT_PATH, "pills": True},
    # White card, black serif text (original look).
    "classic": {"box": (255, 255, 255, 240), "text": (0, 0, 0), "outline": None, "shadow": True},
    # Dark card, white text.
    "dark":    {"box": (18, 18, 20, 235),    "text": (255, 255, 255), "outline": None, "shadow": True},
    # Bright yellow card, black text (high-contrast TikTok look).
    "yellow":  {"box": (255, 214, 0, 245),   "text": (0, 0, 0), "outline": None, "shadow": True},
    # Red "breaking" card, white text.
    "red":     {"box": (220, 38, 38, 245),   "text": (255, 255, 255), "outline": None, "shadow": True},
    # No box: white text with a thick black outline (caption/MrBeast style).
    "outline": {"box": (0, 0, 0, 0),         "text": (255, 255, 255), "outline": ((0, 0, 0), 8), "shadow": False},
    # No box: yellow text with black outline.
    "outline_yellow": {"box": (0, 0, 0, 0),  "text": (255, 214, 0),   "outline": ((0, 0, 0), 8), "shadow": False},
}


def _draw_pills(lines, font, emoji_font, font_size, box_fill, text_fill, output_image_path):
    """One rounded box per line, stacked and centred (the "pill" style).

    Every box has the same height (from the font's own ascent/descent plus
    accents), so the stack reads as one block whatever the letters are.
    """
    lines = [ln for ln in lines if ln.strip()] or [" "]
    pad_x = int(font_size * 0.48)
    pad_y = int(font_size * 0.24)
    radius = int(font_size * 0.36)
    probe = ImageDraw.Draw(Image.new('RGBA', (1, 1)))
    top, bottom = probe.textbbox((0, 0), "ÁÉÍÓÚÑgjpqy", font=font)[1::2]
    line_h = (bottom - top) + 2 * pad_y
    widths = [int(_measure_width(probe, ln, font, emoji_font)) for ln in lines]
    canvas_w = max(widths) + 2 * pad_x + 40
    canvas_h = line_h * len(lines) + 40

    img = Image.new('RGBA', (canvas_w, canvas_h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    for i, (ln, w) in enumerate(zip(lines, widths)):
        box_w = w + 2 * pad_x
        x0 = (canvas_w - box_w) // 2
        y0 = 20 + i * line_h
        draw.rounded_rectangle([x0, y0, x0 + box_w, y0 + line_h], radius=radius, fill=box_fill)
        _draw_mixed(img, draw, (x0 + pad_x, y0 + pad_y - top), ln, font, emoji_font,
                    fill=text_fill, outline=None)
    img.save(output_image_path)
    return output_image_path, canvas_w, canvas_h


def create_hook_image(text, target_width, output_image_path="hook_overlay.png", font_scale=1.0, style="pill",
                      font=None, max_width=None):
    """
    Generates a hook overlay image using pixel-based wrapping.
    target_width: The max width the box should occupy (e.g. 85% of video);
      the font size follows it
    max_width: wrap narrower than that at the same font size (pixels), as far
      as the longest word allows
    style: one of HOOK_STYLES (pill/classic/dark/yellow/red/outline/outline_yellow)
    """
    download_font_if_needed()

    look = HOOK_STYLES.get(style, HOOK_STYLES["pill"])
    box_fill = look["box"]
    text_fill = look["text"]
    outline = look["outline"]
    has_box = box_fill[3] > 0
    draw_shadow = look["shadow"]
    
    # Configuration
    shadow_offset = (5, 5) 
    shadow_blur = 10
    
    # Font Size Calculation (approx 5% of width - tuned to match Noto Serif Bold metrics in browser)
    pills = bool(look.get("pills"))
    # A chosen typeface (HOOK_FONTS key) wins; otherwise the style's own
    # (pill -> Montserrat, the rest -> Noto Serif, as they always rendered).
    # Montserrat for every style unless another face is chosen: the serif
    # default of the boxed styles looked like a rendering bug next to the
    # sans everything else uses.
    font_path, size_factor = resolve_hook_font(font)
    base_font_size = int(target_width * size_factor)
    font_size = int(base_font_size * font_scale)
    # Box padding follows the font size (a fixed 30 px looked cramped once
    # the text grew); HookOverlay.tsx uses the same ratios for the preview.
    padding_x = int(font_size * 0.8)
    padding_y = int(font_size * 0.5)
    line_spacing = int(font_size * 0.25)
    cornerradius = int(font_size * 0.35)
    
    try:
        font = ImageFont.truetype(font_path, font_size)
    except Exception as e:
        print(f"⚠️ Warning: Could not load font {font_path}, using default. Error: {e}")
        font = ImageFont.load_default()

    # Emoji handling: render with an emoji-capable font if one exists,
    # otherwise strip emoji instead of drawing tofu boxes.
    emoji_font = None
    if _EMOJI_RE.search(text):
        emoji_font = _load_emoji_font(font_size)
        if emoji_font is None:
            text = _EMOJI_RE.sub("", text)
            text = re.sub(r"[ \t]{2,}", " ", text).strip()

    # Wrap text logic (Pixel-based)
    dummy_img = Image.new('RGBA', (1, 1))
    draw = ImageDraw.Draw(dummy_img)

    max_text_width = target_width - (2 * padding_x)
    if max_width and max_width < target_width:
        # 40: the shadow margin around the drawn box.
        longest = max((_measure_width(draw, w, font, emoji_font) for w in text.split()), default=0)
        max_text_width = min(max_text_width, max(max_width - 40 - 2 * padding_x, longest))

    # Handle manual newlines first
    paragraphs = text.split('\n')
    lines = []

    def wrap(words, width):
        out, current_line = [], []
        for word in words:
            # Test if adding word fits
            test_line = ' '.join(current_line + [word])
            if _measure_width(draw, test_line, font, emoji_font) <= width:
                current_line.append(word)
                continue
            # Word doesn't fit on the current line
            if current_line:
                out.append(' '.join(current_line))
                current_line = []
            if _measure_width(draw, word, font, emoji_font) <= width:
                current_line = [word]
            else:
                # Single word wider than the box: hard-wrap it character-wise
                # so it can't get cut off at the edges.
                pieces = _break_long_word(draw, word, font, emoji_font, max_text_width)
                out.extend(pieces[:-1])
                current_line = [pieces[-1]] if pieces else []
        if current_line:
            out.append(' '.join(current_line))
        return out

    for p in paragraphs:
        if not p.strip():
            lines.append("")
            continue
        words = p.split()
        wrapped = wrap(words, max_text_width)
        # Balance: the narrowest width that keeps the same number of lines,
        # so a hook never ends on one orphaned word ("...просить / ключ").
        if len(wrapped) > 1:
            lo = max(_measure_width(draw, w, font, emoji_font) for w in words)
            hi = max_text_width
            while hi - lo > 4:
                mid = (lo + hi) / 2
                if len(wrap(words, mid)) <= len(wrapped):
                    hi = mid
                else:
                    lo = mid
            wrapped = wrap(words, hi)
        lines.extend(wrapped)

    if pills:
        return _draw_pills(lines, font, emoji_font, font_size, box_fill, text_fill,
                           output_image_path)

    # Recalculate true width/height
    max_line_width = 0
    text_heights = []

    for line in lines:
        if not line:
            text_heights.append(font_size) # Use font size for empty line height
            continue

        w = _measure_width(draw, line, font, emoji_font)
        bbox = draw.textbbox((0, 0), line, font=font)
        h = bbox[3] - bbox[1]
        max_line_width = max(max_line_width, int(w))
        text_heights.append(h)
    
    # Box dimensions
    # We want the box to fit the text exactly + padding
    # Ensure min width for aesthetic reasons if text is short (at least 30% of target)
    box_width = max(max_line_width + (2 * padding_x), int(target_width * 0.3))
    
    # Total Text Height: sum(heights) + spacing * (n-1)
    if not text_heights:
         total_text_height = font_size
    else:
         total_text_height = sum(text_heights) + (len(text_heights) - 1) * line_spacing
         
    box_height = total_text_height + (2 * padding_y)
    
    # Create Final Image with Rounded Corners and Shadow
    # 1. Canvas for Shadow (larger than box)
    canvas_w = box_width + 40
    canvas_h = box_height + 40
    
    img = Image.new('RGBA', (canvas_w, canvas_h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # 2. Draw Shadow (only for boxed styles)
    if draw_shadow and has_box:
        shadow_box = [
            (20 + shadow_offset[0], 20 + shadow_offset[1]),
            (20 + box_width + shadow_offset[0], 20 + box_height + shadow_offset[1])
        ]
        draw.rounded_rectangle(shadow_box, radius=cornerradius, fill=(0, 0, 0, 100))
        # 3. Blur Shadow
        img = img.filter(ImageFilter.GaussianBlur(5))

    # 4. Draw Box (sharper, on top of blurred shadow)
    draw_final = ImageDraw.Draw(img)

    if has_box:
        main_box = [
            (20, 20),
            (20 + box_width, 20 + box_height)
        ]
        draw_final.rounded_rectangle(main_box, radius=cornerradius, fill=box_fill)

    # 5. Draw Text
    current_y = 20 + padding_y
    for i, line in enumerate(lines):
        if not line:
            current_y += font_size + line_spacing
            continue

        line_w = _measure_width(draw_final, line, font, emoji_font)
        bbox = draw_final.textbbox((0, 0), line, font=font)
        line_h = text_heights[i] if i < len(text_heights) else bbox[3] - bbox[1]

        # Center X
        x = 20 + int(box_width - line_w) // 2

        # Draw text in the style's color (emoji runs use the emoji font)
        # Draw at the ink top (bbox[1] is the font's internal leading), so the
        # padding above the text equals the padding below it.
        _draw_mixed(img, draw_final, (x, current_y - bbox[1]), line, font, emoji_font,
                    fill=text_fill, outline=outline)

        current_y += line_h + line_spacing
        
    img.save(output_image_path)
    return output_image_path, canvas_w, canvas_h

def _auto_place(video_path, text, target_box_width, hook_filename, font_scale, style, font,
                video_width, video_height, duration, ranges, has_captions, first_dims):
    """position='auto': pick the height (and, only if every height covers a
    face, a smaller text) with hook_placement. Returns {"image": (path, w, h),
    "y_px", "y", "scale"}, or None to fall back to the legacy top spot (no
    readable frames, no MediaPipe, or nothing fits between the bands)."""
    import hook_placement
    import layout_ranges as _layouts

    window_end = float(duration) if duration else hook_placement.DEFAULT_WINDOW
    if ranges is None:
        ranges = _layouts.read(video_path)
    bands = hook_placement.caption_bands(_layouts.normalise(ranges), 0.0, window_end, has_captions)
    frames = hook_placement.detect_faces(video_path, 0.0, window_end)
    if frames is None:
        print("   ℹ️ Hook placement: no frames read, keeping the top spot.")
        return None

    max_width = int(video_width * hook_placement.MAX_WIDTH)
    dims = {1.0: first_dims}

    def measure(rel):
        if rel not in dims:
            _, w, h = create_hook_image(text, target_box_width, hook_filename,
                                        font_scale=font_scale * rel, style=style, font=font,
                                        max_width=max_width)
            dims[rel] = (w, h)
        w, h = dims[rel]
        return w / video_width, h / video_height

    # Only move the hook, never shrink it: the size is the user's choice, and
    # a silently smaller box read as a broken size control.
    rel, y, cost = hook_placement.best_scale(measure, frames, bands, scales=(1.0,))
    if y is None:
        print("   ℹ️ Hook placement: no spot clears the captions, keeping the top spot.")
        return None
    # The temp PNG holds the last size measured: render the chosen one again.
    _, w, h = create_hook_image(text, target_box_width, hook_filename,
                                font_scale=font_scale * rel, style=style, font=font, max_width=max_width)
    n_faces = sum(len(f) for f in frames)
    print(f"   🎯 Hook placement: y={y:.2f} scale={rel:g} face cover={cost:.2f} "
          f"({n_faces} faces in {len(frames)} frames, bands={bands})")
    return {"image": (hook_filename, w, h), "y_px": int(round(y * video_height)),
            "y": round(y, 3), "scale": rel}


def custom_overlay_y(y, video_h, box_h):
    """Clamp a fractional custom hook position to the visible video frame."""
    return max(0, min(int(float(y) * video_h), max(0, video_h - box_h)))


def add_hook_to_video(video_path, text, output_path, position="top", font_scale=1.0, duration=None, style="pill",
                      y=None,
                      also=None, font=None, layout_ranges=None, has_captions=True):
    """
    Overlays text hook onto video.
    position: 'top', 'center', 'bottom', or 'auto' (hook_placement: off the
      faces in the hook's window and off the caption bands; what the job
      pipeline and an editor left on "auto" use). An explicit top/center/
      bottom is drawn exactly where it always was.
    layout_ranges / has_captions: only read by 'auto', to know where the
      captions sit (seam on SPLIT stretches, bottom elsewhere). None reads
      the clip's own ``.layout.json`` sidecar.
    font_scale: float multiplier (1.0 = default)
    style: hook look (see HOOK_STYLES)
    also: optional (vf, path): ALSO write ``path`` = the hooked picture with
      ``vf`` applied (the captions), from the same decode. The job pipeline
      needs both files (the editor re-captions from the hooked one), and one
      ffmpeg with two outputs saves a full decode + pass per clip.
    """
    if not os.path.exists(video_path):
        raise FileNotFoundError(f"Video {video_path} not found")

    # 1. Probe video width to scale text properly
    try:
        cmd = ['ffprobe', '-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=s=x:p=0', video_path]
        res = subprocess.check_output(cmd, timeout=60).decode().strip()
        # Takes first stream if multiple
        dims = res.split('\n')[0].split('x')
        video_width = int(dims[0])
        video_height = int(dims[1])
    except Exception as e:
        print(f"⚠️ FFprobe failed: {e}. Assuming 1080x1920")
        video_width = 1080
        video_height = 1920
        
    # 2. Generate Image
    # Box check: Don't let it be wider than 90% of screen
    target_box_width = int(video_width * 0.9)
    
    # Unique per invocation so parallel jobs can't overwrite each other's overlay.
    # The uuid alone guarantees that; the source name rides along only as a
    # debugging hint, so it is trimmed by BYTES (filesystems cap at 255 bytes,
    # and one Bengali or Arabic character costs three). Embedding it untrimmed
    # raised OSError 36 and killed the endpoint in prod on 26-jul-2026.
    # In the system temp dir, not the working directory: the process may run
    # from a read-only tree (the remote worker's container), where writing the
    # overlay next to the code failed and every clip came out without its hook.
    stem = os.path.splitext(os.path.basename(video_path))[0]
    hook_filename = os.path.join(
        tempfile.gettempdir(),
        f"temp_hook_{uuid.uuid4().hex[:8]}_{_truncate_bytes(stem, 80)}.png")
    
    try:
        import hook_placement
        auto = position == "auto" and y is None
        img_path, box_w, box_h = create_hook_image(
            text, target_box_width, hook_filename, font_scale=font_scale, style=style, font=font,
            max_width=int(video_width * hook_placement.MAX_WIDTH) if auto else None)
        placed = None
        if auto:
            placed = _auto_place(video_path, text, target_box_width, hook_filename, font_scale,
                                 style, font, video_width, video_height, duration,
                                 layout_ranges, has_captions, (box_w, box_h))
            if placed:
                img_path, box_w, box_h = placed["image"]

        # 3. Calculate Overlay Position
        overlay_x = (video_width - box_w) // 2
        
        if y is not None:
            overlay_y = custom_overlay_y(y, video_height, box_h)
        elif placed:
            overlay_y = placed["y_px"]
        elif auto:
            overlay_y = int(video_height * hook_placement.fallback_y(box_h / video_height))
        elif position == "center":
            overlay_y = (video_height - box_h) // 2
        elif position == "bottom":
             # Bottom 20% mark (approx)
             overlay_y = int(video_height * 0.70)
        else:
             # Top 20% mark
             overlay_y = int(video_height * 0.20)
        
        # 4. FFmpeg Command
        print(f"🎬 Overlaying hook: '{text}' at {overlay_x},{overlay_y}")
        
        overlay = (f"[0:v][1:v]overlay={overlay_x}:{overlay_y}"
                   + (f":enable='between(t,0,{float(duration)})'" if duration else ""))
        tail = ['-c:a', 'copy', *video_encode_args(QUALITY), *METADATA_SCRUB,
                '-movflags', '+faststart']
        if also and isinstance(also, dict):
            list_path, extra_path = also["concat_list"], also["output"]
            # Hook first, then both outputs come from the HOOKED picture: the
            # plain hooked file, and the same with the caption frames on top
            # (frames sized to the video by scale2ref).
            complex_filter = (f"{overlay}[h];[h]split=2[hookout][h2];"
                              "[2:v]format=rgba[raw];[raw][h2]scale2ref[cap][base];"
                              "[base][cap]overlay=0:0:format=auto[sub]")
            ffmpeg_cmd = ['ffmpeg', '-y', '-i', video_path, '-i', img_path,
                          '-f', 'concat', '-safe', '0', '-i', list_path,
                          '-filter_complex', complex_filter,
                          '-map', '[hookout]', '-map', '0:a?', *tail, output_path,
                          '-map', '[sub]', '-map', '0:a?', *tail, extra_path]
        elif also:
            extra_vf, extra_path = also
            ffmpeg_cmd = [
                'ffmpeg', '-y',
                '-i', video_path,
                '-i', img_path,
                '-filter_complex', f"{overlay},split=2[h][c];[c]{extra_vf}[s]",
                '-map', '[h]', '-map', '0:a?', *tail, output_path,
                '-map', '[s]', '-map', '0:a?', *tail, extra_path,
            ]
        else:
            ffmpeg_cmd = [
                'ffmpeg', '-y',
                '-i', video_path,
                '-i', img_path,
                '-filter_complex', overlay,
                *tail,
                output_path
            ]
        
        render_ops.run(ffmpeg_cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=1800)
        print(f"✅ Hook added to {output_path}")
        if auto:
            return {"position": "auto", "y": round(overlay_y / video_height, 3),
                    "scale": placed["scale"] if placed else 1.0,
                    "height": round(box_h / video_height, 3), "max_width": hook_placement.MAX_WIDTH}
        return True

    except subprocess.TimeoutExpired:
        print("❌ FFmpeg hook overlay timed out after 1800s.")
        raise RuntimeError("FFmpeg hook overlay timed out after 1800s.")
    except subprocess.CalledProcessError as e:
        print(f"❌ FFmpeg Error: {e.stderr.decode() if e.stderr else 'Unknown'}")
        raise e
    except Exception as e:
        print(f"❌ Hook Gen Error: {e}")
        raise e
    finally:
        # Cleanup temp image
        if os.path.exists(hook_filename):
            os.remove(hook_filename)
