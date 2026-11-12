import os
import re
import subprocess
import render_ops
import sys

from ffmpeg_utils import (video_encode_args, escape_filter_value, QUALITY,
                          METADATA_SCRUB)


_STDIO_CONFIGURED = False

# Shared faster-whisper config so both transcription paths (this module and
# main.transcribe_video) behave identically. "small" is meaningfully better at
# German than "base" without being much slower on CPU.
DEFAULT_WHISPER_MODEL = "small"


def get_whisper_config():
    """Return the faster-whisper model config, overridable via env vars."""
    return {
        "model_size": os.environ.get("WHISPER_MODEL", DEFAULT_WHISPER_MODEL),
        "device": os.environ.get("WHISPER_DEVICE", "cpu"),
        "compute_type": os.environ.get("WHISPER_COMPUTE", "int8"),
    }


# Decode params shared by both transcription paths. condition_on_previous_text
# is off to avoid repetition/hallucination loops; vad_filter drops silence.
WHISPER_TRANSCRIBE_PARAMS = {
    "beam_size": 5,
    "vad_filter": True,
    "condition_on_previous_text": False,
    "word_timestamps": True,
}
# Settings page: a fixed language skips detection, and the glossary (names,
# brands, terms) primes whisper's spelling of them.
if os.environ.get("TRANSCRIBE_LANGUAGE"):
    WHISPER_TRANSCRIBE_PARAMS["language"] = os.environ["TRANSCRIBE_LANGUAGE"]
if os.environ.get("TRANSCRIBE_GLOSSARY", "").strip():
    WHISPER_TRANSCRIBE_PARAMS["initial_prompt"] = (
        "Glossary: " + ", ".join(t.strip() for t in re.split(r"[,;\n]+", os.environ["TRANSCRIBE_GLOSSARY"])
                                 if t.strip()))[:800]


def merge_continuation_words(words):
    """Merge faster-whisper continuation fragments into their base word.

    faster-whisper marks a word boundary with a LEADING SPACE on each token.
    Compound-word fragments (e.g. "-Kanal.", ".200") arrive WITHOUT a leading
    space and belong to the preceding word. Without merging, "YouTube" and
    "-Kanal." get space-joined into "YouTube -Kanal." or split across subtitle
    blocks. We concatenate such fragments onto the previous word and extend its
    end time. Normal words keep their leading space, so real word boundaries
    (e.g. "ich habe") are never glued together.

    Returns a new list; the input dicts are not mutated.
    """
    merged = []
    for word in words:
        text = word.get("word", "")
        if merged and isinstance(text, str) and text and not text.startswith(" "):
            prev = merged[-1]
            prev["word"] = f"{prev.get('word', '')}{text}"
            if word.get("end") is not None:
                prev["end"] = word["end"]
        else:
            merged.append(dict(word))
    return merged


def _configure_stdio():
    global _STDIO_CONFIGURED
    if _STDIO_CONFIGURED:
        return
    _STDIO_CONFIGURED = True
    for stream_name in ("stdout", "stderr"):
        stream = getattr(sys, stream_name, None)
        if not stream or not hasattr(stream, "reconfigure"):
            continue
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass


def _log(message):
    _configure_stdio()
    stream = sys.stdout
    text = str(message)
    try:
        stream.write(text + "\n")
    except UnicodeEncodeError:
        encoding = getattr(stream, "encoding", None) or "utf-8"
        safe_text = text.encode(encoding, errors="replace").decode(encoding, errors="replace")
        stream.write(safe_text + "\n")
    stream.flush()


def _escape_ffmpeg_filter_value(value):
    """Escape a path/value for use inside a quoted FFmpeg filter argument.

    NOTE: an apostrophe in the path cannot be made safe here. ffmpeg's
    filtergraph parser is not a shell — the shell idiom ``'\\''`` was tried on
    29-jul-2026 and is worse than doing nothing: it drops the apostrophe AND
    swallows the following option, so ``ass='…Earth'\\''s.ass':fontsdir='…'``
    resolved to a filename of "…Earths.ass:fontsdir=…" and failed to open.

    The only reliable answer is to keep apostrophes OUT of any path that is
    interpolated into a filter. Callers generate their own subtitle filenames,
    so they control this: use a neutral name (``subs_<i>_<ts>.ass``), never one
    derived from a video title.

    The implementation now lives in ffmpeg_utils so the reframe engine can use
    it too: it was building `sendcmd=f='<abs path>'` unescaped, which is the
    same bug this function was written for.
    """
    return escape_filter_value(value)


def _normalize_subtitle_word(value):
    return " ".join(str(value or "").split())


def transcribe_audio(video_path):
    """
    Transcribe audio from a video file via the configured ASR backend.
    Returns transcript in the same format as main.py for compatibility.
    """
    # Lazy import: transcribe_backends imports helpers from this module.
    from transcribe_backends import transcribe_media

    _log(f"🎙️  Transcribing audio from: {video_path}")
    transcript = transcribe_media(video_path)
    _log(f"✅ Transcription complete. Language: {transcript['language']}")
    return transcript


def generate_srt_from_video(video_path, output_path, max_chars=20, max_duration=2.0,
                            style="classic", **style_opts):
    """
    Transcribe a video and generate a subtitle file directly (SRT, or karaoke
    ASS when style="karaoke"). Used for dubbed videos without a transcript.
    """
    transcript = transcribe_audio(video_path)

    # Get video duration to use as clip_end
    import cv2
    cap = cv2.VideoCapture(video_path)
    fps = cap.get(cv2.CAP_PROP_FPS)
    frame_count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    duration = frame_count / fps if fps else 0
    cap.release()

    if style == "karaoke":
        return generate_ass(transcript, 0, duration, output_path, max_chars, max_duration, **style_opts)
    return generate_srt(transcript, 0, duration, output_path, max_chars, max_duration)


def fix_word_overlaps(words, start="start", end="end", min_dur=0.04):
    """Copies of ``words`` in their SPOKEN order (never re-sorted) with times
    made monotonic: no word runs past the next one's start, and a word whose
    start jumps back before the previous word starts where that one ends.

    Whisper (local and Groq) sometimes stretches a word across its neighbours
    (" пізніше." 881.97-882.85 over " Давайте" 882.37-882.81) or stamps one far
    too early (" проблема." 0.40 after " одна" 0.58). Sorting by time turned
    the latter into "ще проблема. одна"; fixing the times keeps the sentence.
    """
    out = [dict(w) for w in words]
    for a, b in zip(out, out[1:]):
        a_s, a_e = float(a[start]), float(a[end])
        b_s, b_e = float(b[start]), float(b[end])
        if b_s >= a_e:
            continue
        if b_s >= a_s + min_dur:
            a[end] = b_s                      # trim the word that overran
        else:
            b[start] = b_s = max(a_e, a_s + min_dur)   # glitched early stamp
        if b_e < b_s + min_dur:
            b[end] = b_s + min_dur
    return out


def _collect_word_blocks(transcript, clip_start, clip_end, max_chars=20, max_duration=2.0):
    """
    Flatten transcript words for a clip range and group them into short blocks
    suitable for vertical video. Returns a list of blocks; each block is a list
    of {'word', 'start', 'end'} dicts with times relative to the clip.

    Continuation fragments are merged defensively here too, because transcripts
    from old jobs on disk store unmerged tokens (the leading space is still
    present, so the boundary signal survives).
    """
    flat_words = []
    for segment in transcript.get('segments', []):
        flat_words.extend(segment.get('words', []))
    flat_words = fix_word_overlaps(merge_continuation_words(flat_words))

    words = []
    for word_info in flat_words:
        # Midpoint inside the clip (see app.get_clip_transcript): a word the
        # cut sliced off no longer opens the first caption.
        mid = (word_info.get('start', 0) + word_info.get('end', 0)) / 2
        if clip_start <= mid < clip_end:
            cleaned_word = _normalize_subtitle_word(word_info.get('word', ''))
            if not cleaned_word:
                continue
            words.append({
                'word': cleaned_word,
                'start': max(0, word_info['start'] - clip_start),
                'end': max(0, word_info['end'] - clip_start),
            })

    blocks = []
    current_block = []
    block_start = None

    for word in words:
        if not current_block:
            current_block = [word]
            block_start = word['start']
            continue

        current_text_len = sum(len(w['word']) + 1 for w in current_block)
        duration = word['end'] - block_start

        if current_text_len + len(word['word']) > max_chars or duration > max_duration:
            blocks.append(current_block)
            current_block = [word]
            block_start = word['start']
        else:
            current_block.append(word)

    if current_block:
        blocks.append(current_block)
    return blocks


def generate_srt(transcript, clip_start, clip_end, output_path, max_chars=20, max_duration=2.0):
    """
    Generates an SRT file from the transcript for a specific time range.
    Groups words into short lines suitable for vertical video.
    """
    blocks = _collect_word_blocks(transcript, clip_start, clip_end, max_chars, max_duration)
    if not blocks:
        return False

    srt_content = ""
    for index, block in enumerate(blocks, 1):
        text = " ".join(w['word'] for w in block).strip()
        srt_content += format_srt_block(index, block[0]['start'], block[-1]['end'], text)

    # Write UTF-8 with BOM so Windows/FFmpeg subtitle readers reliably detect Unicode text.
    with open(output_path, 'w', encoding='utf-8-sig') as f:
        f.write(srt_content)

    return True


# Vertical margin for burned captions, in PlayResY=288 units (so ~15% of the
# frame height). The old hardcoded 25 (8.7%) put captions underneath TikTok's
# and Reels' own bottom UI — the caption/username block and the music ticker —
# where they were partly covered on the platform even though the exported file
# looked fine.
SAFE_MARGIN_V = 43
# Bottom captions sit higher still: YouTube Shorts covers roughly the bottom
# 22% (title, channel, subscribe) and puts its like/comment/share column on the
# right from ~38% to ~78% of the height. 75 units ends the block at ~74%.
SAFE_MARGIN_BOTTOM = 75
# Side margins keep wrapped lines off that right column (and centred). In
# libass units of the default PlayResX (PlayResY * 4/3 = 384): 46 is 12%.
SAFE_MARGIN_H = 46


def _margin_v_for(ass_alignment, margin_v):
    """Vertical margin for an ASS alignment: the bottom-safe one for bottom
    captions when the caller kept the default."""
    if margin_v == SAFE_MARGIN_V and int(ass_alignment) in (1, 2, 3):
        return SAFE_MARGIN_BOTTOM
    return int(_clamp_number(margin_v, 0, 200, SAFE_MARGIN_V))


# The caption look applied automatically to every generated clip. Chosen by
# rendering four candidates on a real clip and comparing them (25-jul-2026):
# white Anton uppercase with a yellow active word, heavy black outline, gentle
# pop. Yellow because it is the one colour that almost never occurs in footage,
# so the active word reads instantly on any background; the base text stays
# fully opaque (dimming it tested worse over bright scenes). This is a starting
# point, not a cage — the subtitle modal still overrides every field.
# Outline widths are given in the editor's units. The editor preview draws
# them at 3.85 * 0.85 CSS px per unit on its 1080x1920 frame (Subtitles.tsx),
# while libass draws PlayResY 288 units at 1920 / 288 = 6.67 px: the burned
# outline came out twice as thick as the preview's, eating into the letters.
# Scaling the burn by the ratio of the two makes them the same width.
OUTLINE_BURN_SCALE = (3.85 * 0.85) / (1920 / 288)
# Glow (effect "glow"), matched side by side against the real editor preview
# (Remotion, CSS text-shadow 12px + 24px over a 2px-per-unit stroke) on the
# same word of a real clip, 11-nov-2026:
GLOW_HALO_BLUR = 2.5       # blur of the halo layer under the word, in units
GLOW_HALO_EXTRA = 1.0      # halo reaches this far past the outline, in units
GLOW_EDGE_DARKEN = 0.35    # the active word's outline: highlight colour at 35%
                           # brightness (the preview's glow tints its thin
                           # black stroke dark red)

AUTO_CAPTION_STYLE = {
    "style": "karaoke",
    "alignment": "bottom",
    "font_name": "Anton",
    "font_size": 44,
    "font_color": "#FFFFFF",
    "highlight_color": "#FFE500",
    "border_color": "#000000",
    "border_width": 4,
    "effect": "pop",
    "base_opacity": 1.0,
    "uppercase": True,
    "max_chars": 16,
    "max_duration": 1.4,
    "bold": True,
    "italic": False,
    "letter_spacing": 0.0,
    "shadow": 0,
}


# Named looks for /api/subtitle `preset` (and the MCP add_subtitles tool), in
# request-field names. Mirrors the dashboard's CAPTION_PRESETS in
# SubtitleModal.jsx (a test checks the ids): "default" is what every clip
# ships with, the rest are the short-form looks trending in 2026.
_PRESET_BASE = {"style": "karaoke", "font_color": "#FFFFFF", "bg_opacity": 0.0,
                "base_opacity": 1.0, "reveal": False, "shadow": 0,
                "max_duration": 1.4}
CAPTION_PRESETS = {
    "default": {**_PRESET_BASE, "font_name": "Anton", "font_size": 44,
                "highlight_color": "#FFE500", "border_width": 4, "effect": "pop",
                "uppercase": True, "max_chars": 16},
    # Words appear as they are spoken, yellow active word, shadow.
    "hormozi": {**_PRESET_BASE, "font_name": "Montserrat ExtraBold", "font_size": 44,
                "highlight_color": "#FFE500", "border_width": 4, "shadow": 2,
                "effect": "pop", "uppercase": True, "reveal": True, "max_chars": 9},
    # Solid box behind the active word (CapCut / Submagic).
    "pill": {**_PRESET_BASE, "font_name": "Montserrat ExtraBold", "font_size": 44,
             "highlight_color": "#7C3AED", "border_width": 3, "effect": "highlight",
             "uppercase": True, "max_chars": 9},
    "lime": {**_PRESET_BASE, "font_name": "Montserrat ExtraBold", "font_size": 44,
             "highlight_color": "#A3FF12", "border_width": 3, "effect": "highlight",
             "uppercase": True, "max_chars": 9},
    # One big word at a time.
    "oneword": {**_PRESET_BASE, "font_name": "Anton", "font_size": 70,
                "highlight_color": "#FFFFFF", "border_width": 5, "effect": "pop",
                "uppercase": True, "max_chars": 1},
    # No outline, soft shadow, sentence case.
    "clean": {**_PRESET_BASE, "font_name": "Montserrat ExtraBold", "font_size": 34,
              "highlight_color": "#FFFFFF", "border_width": 0, "shadow": 2,
              "effect": "none", "uppercase": False, "base_opacity": 0.7,
              "max_chars": 12},
}

# Characters per line at font size 44, per font (Anton is condensed,
# Montserrat wide). Mirrors lineBudget in SubtitleModal.jsx.
_LINE_CHARS = {"Anton": 16, "Montserrat ExtraBold": 9, "Impact": 16}


def line_budget(font_name, font_size):
    """max_chars that keeps one line inside the 9:16 frame at this size."""
    size = _clamp_number(font_size, 10, 200, 44)
    return max(6, round(_LINE_CHARS.get(font_name, 14) * 44 / size))


# ---- caption fit ----------------------------------------------------------
# libass scales a font so usWinAscent + usWinDescent spans the style's
# Fontsize (in PlayResY units), so a run of text is exactly
#   sum(advance widths) / (winAscent + winDescent) * Fontsize   PlayRes units.
# That matches burned frames within ~1%, which is what lets a long word be
# shrunk before it runs off the frame instead of after.
_FONTS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fonts")
_BUNDLED_FONTS = {"anton": "Anton-Regular.ttf",
                  "montserrat extrabold": "Montserrat-ExtraBold.ttf"}
# Fallback metrics when a font or a glyph cannot be found: Verdana Bold is
# among the widest common sans faces, so the estimate errs on shrinking.
_FALLBACK_FONT_FILES = ("verdanab.ttf", "DejaVuSans-Bold.ttf")
# Most of the frame width a caption line may take; the rest is breathing
# room for the outline and the pop effect's 108% scale.
FIT_WIDTH_SHARE = 0.76   # frame width minus both SAFE_MARGIN_H
_metrics_cache = {}


def _find_font_file(font_name):
    """Path of a font file for ``font_name`` (bold face preferred), or None."""
    key = str(font_name or "").strip().lower()
    try:
        import font_catalog
        found = font_catalog.find(font_name, bold=True)
        if found:
            return found
    except Exception:
        pass
    if key in _BUNDLED_FONTS:
        path = os.path.join(_FONTS_DIR, _BUNDLED_FONTS[key])
        if os.path.exists(path):
            return path
    try:
        import logging
        from matplotlib import font_manager
        # "Failed to find font weight bold" is expected for single-weight
        # faces like Impact; the regular file is the right one then.
        logging.getLogger("matplotlib.font_manager").setLevel(logging.ERROR)
        props = font_manager.FontProperties(family=font_name, weight="bold")
        return font_manager.findfont(props, fallback_to_default=False)
    except Exception:
        return None


def _font_metrics(path):
    """(cmap, advance widths, winAscent + winDescent) for a font file."""
    if path in _metrics_cache:
        return _metrics_cache[path]
    metrics = None
    try:
        from fontTools.ttLib import TTFont
        font = TTFont(path, lazy=True, fontNumber=0)
        os2 = font["OS/2"]
        height = (os2.usWinAscent + os2.usWinDescent) or font["head"].unitsPerEm
        metrics = (font.getBestCmap() or {}, font["hmtx"].metrics, height)
    except Exception:
        metrics = None
    _metrics_cache[path] = metrics
    return metrics


def _fallback_metrics():
    candidates = [os.path.join(os.environ.get("WINDIR", r"C:\Windows"), "Fonts", f)
                  for f in _FALLBACK_FONT_FILES]
    try:
        from matplotlib import font_manager
        candidates.append(font_manager.findfont(
            font_manager.FontProperties(family="DejaVu Sans", weight="bold")))
    except Exception:
        pass
    for path in candidates:
        if path and os.path.exists(path):
            m = _font_metrics(path)
            if m:
                return m
    return None


def font_covers(font_name, text):
    """True when ``font_name`` has a glyph for every visible char of ``text``
    (unknown fonts count as covering: nothing better to switch to)."""
    path = _find_font_file(font_name)
    m = _font_metrics(path) if path else None
    if not m:
        return True
    cmap = m[0]
    return all(ord(c) in cmap for c in text if not c.isspace())


def text_width_units(text, font_name, fontsize):
    """Width of ``text`` in PlayRes units at ``fontsize`` (libass sizing)."""
    path = _find_font_file(font_name)
    primary = _font_metrics(path) if path else None
    fallback = _fallback_metrics()
    width = 0.0
    for ch in text:
        for m in (primary, fallback):
            if not m:
                continue
            cmap, hmtx, height = m
            glyph = cmap.get(ord(ch))
            if glyph is not None and glyph in hmtx:
                width += hmtx[glyph][0] / height * fontsize
                break
        else:
            width += 0.6 * fontsize   # no metrics at all: a typical bold glyph
    return width


def fit_scale(words, font_name, fontsize, frame_aspect, uppercase=False,
              grow=1.0, outline=0.0, spacing=0.0):
    """Percent (<=100) to scale a caption block by so its widest word fits.

    Lines wrap on spaces, so only a single word can be wider than the frame.
    frame_aspect is width / height of the video (9/16 for a short); grow is
    how far an animation enlarges the active word (1.08 for pop) and outline
    the border width, both in PlayRes units.
    """
    avail = 288 * float(frame_aspect or 9 / 16) * FIT_WIDTH_SHARE
    widest = 0.0
    for w in words:
        text = w.upper() if uppercase else w
        # Spacing is in horizontal script units (PlayResX 384 across the
        # width), the widths here in vertical ones (PlayResY 288): measured,
        # one unit is 2.8 px on a 1080-wide frame = aspect * 0.75 vertical units.
        gap = max(0.0, float(spacing or 0)) * float(frame_aspect or 9 / 16) * 0.75
        width = (text_width_units(text, font_name, fontsize)
                 + gap * max(0, len(text) - 1)) * grow + 2 * outline
        widest = max(widest, width)
    if widest <= avail:
        return 100
    return max(35, int(avail / widest * 100))


def frame_aspect_of(video_path, default=9 / 16):
    """width / height of a video file, or ``default`` when it can't be read."""
    try:
        import cv2
        cap = cv2.VideoCapture(video_path)
        try:
            w = cap.get(cv2.CAP_PROP_FRAME_WIDTH)
            h = cap.get(cv2.CAP_PROP_FRAME_HEIGHT)
        finally:
            cap.release()
        return (w / h) if w and h else default
    except Exception:
        return default


def _ass_time(seconds):
    """Format seconds as ASS timestamp H:MM:SS.cc (centiseconds)."""
    seconds = max(0, seconds)
    hours = int(seconds // 3600)
    minutes = int((seconds % 3600) // 60)
    secs = int(seconds % 60)
    centis = int(round((seconds - int(seconds)) * 100))
    if centis >= 100:
        centis = 99
    return f"{hours}:{minutes:02d}:{secs:02d}.{centis:02d}"


def _hex_to_ass_inline_color(hex_color, fallback="FFFFFF"):
    """Convert #RRGGBB to the &HBBGGRR& form used by inline \\c override tags."""
    hex_digits = str(hex_color or "").lstrip('#')
    if not _HEX_COLOR_RE.match(hex_digits):
        hex_digits = fallback
    r = hex_digits[0:2]
    g = hex_digits[2:4]
    b = hex_digits[4:6]
    return f"&H{b}{g}{r}&".upper()


def _escape_ass_text(text):
    """Neutralize characters that would start ASS override blocks."""
    # Line breaks too: one inside a word would end the Dialogue line and let
    # the rest be read as an event or a section of its own.
    return (str(text).replace('\\', '/').replace('{', '(').replace('}', ')')
            .replace('\r', ' ').replace('\n', ' '))


def _dim_hex_color(hex_color, opacity, fallback="FFFFFF"):
    """Fully-opaque 'dimmed' variant of a color (scaled toward black).

    Dimming via alpha looks muddy in ASS: libass draws the outline as a
    filled shape UNDER the fill, so a semi-transparent white fill blends
    with its own black outline into dark grey. Scaling the RGB instead
    keeps the text crisp on every player."""
    hex_digits = str(hex_color or "").lstrip('#')
    if not _HEX_COLOR_RE.match(hex_digits):
        hex_digits = fallback
    # Gentle curve: even strong dimming stays a readable light silver, matching
    # the airy look of browser-alpha dimming over bright video.
    factor = 0.5 + 0.5 * _clamp_number(opacity, 0.05, 1.0, 1.0)
    r = min(255, round(int(hex_digits[0:2], 16) * factor))
    g = min(255, round(int(hex_digits[2:4], 16) * factor))
    b = min(255, round(int(hex_digits[4:6], 16) * factor))
    return f"{r:02X}{g:02X}{b:02X}"


def generate_ass(transcript, clip_start, clip_end, output_path,
                 max_chars=20, max_duration=2.0, alignment='bottom',
                 fontsize=16, font_name="Verdana", font_color="#FFFFFF",
                 border_color="#000000", border_width=2,
                 highlight_color="#FFD700", bg_color="#000000", bg_opacity=0.0,
                 effect="none", base_opacity=1.0, uppercase=False,
                 margin_v=SAFE_MARGIN_V, split_ranges=None,
                 reveal=False, shadow=0, frame_aspect=None,
                 bold=True, italic=False, letter_spacing=0.0):
    """
    Generates a karaoke-style ASS file: each block is shown like the SRT path,
    but the currently spoken word is rendered in highlight_color (modern
    TikTok/CapCut caption look). One dialogue event per word, back to back, so
    the highlight moves with the audio without flicker.

    effect: "none" | "glow" (neon shine around the active word) |
            "pop" (active word scales up) | "box" (thick colored outline) |
            "highlight" (active word on a solid box in highlight_color, the
            CapCut / Submagic look).
    base_opacity: opacity of the non-active words — dimmed base text is the
    modern captioneer look (e.g. 0.4).
    reveal: words not spoken yet are invisible, so the line builds up word
    by word (Hormozi style). They keep their slot (alpha, not removal), so
    the line never reflows while it fills.
    shadow: drop shadow depth in PlayRes units (0 = none). With border_width
    0 it is the soft "clean" look; a hard outline does not need it.
    max_chars=1 puts one word on screen at a time.
    """
    blocks = _collect_word_blocks(transcript, clip_start, clip_end, max_chars, max_duration)
    if not blocks:
        return False

    # Match the SRT burn path: PlayResY 288 keeps font sizes consistent.
    final_fontsize = int(_clamp_number(fontsize, 10, 200, 16) * 0.85)
    if final_fontsize < 10:
        final_fontsize = 10

    align_map = {'top': 8, 'middle': 5, 'bottom': 2}
    ass_alignment = align_map.get(str(alignment).lower(), 2)

    # On a SPLIT scene the two speakers are stacked and the seam between the
    # halves (exactly mid-frame) is the one place the text covers nobody, so
    # every word event inside such a stretch is anchored there with an inline
    # \an5, per event rather than per style: a clip mixes stacked and single
    # shots, and the text moves with the cut. ``split_ranges`` is a list of
    # (start, end) in clip seconds (layout_ranges.split_ranges); the style's
    # own alignment still rules everywhere else. Only the ASS path can do
    # this: SRT burns carry one alignment for the whole file.
    seam_ranges = [(float(a), float(b)) for a, b in (split_ranges or [])]

    def seam_prefix(t):
        return "{\\an5}" if any(a <= t < b for a, b in seam_ranges) else ""

    safe_font = _sanitize_font_name(font_name)
    # Anton has no Cyrillic (or Greek, ...): libass then silently draws those
    # words in some wide system face while every size budget assumes a
    # condensed one. Impact is the closest condensed face with that coverage,
    # and it is what the preview's CSS stack falls back to as well.
    if safe_font.lower() == "anton":
        all_text = "".join(w['word'] for b in blocks for w in b)
        if not font_covers("Anton", all_text) and font_covers("Impact", all_text):
            safe_font = "Impact"
    base_opacity =_clamp_number(base_opacity, 0.05, 1.0, 1.0)
    # ASS Bold/Italic are -1 (on) / 0; Spacing is extra space between letters
    # in PlayRes units (the editor's letter spacing).
    b_flag, i_flag = (-1 if bold else 0), (-1 if italic else 0)
    spacing = round(_clamp_number(letter_spacing, -5, 20, 0), 2)
    # Dim inactive words via a fully-opaque scaled color (NOT alpha — see
    # _dim_hex_color); the active word overrides the color inline.
    primary_colour = hex_to_ass_color(_dim_hex_color(font_color, base_opacity), 1.0)
    bg_opacity = _clamp_number(bg_opacity, 0.0, 1.0, 0.0)
    border_width = _clamp_number(border_width, 0, 10, 2)
    shadow = int(_clamp_number(shadow, 0, 6, 0))

    if bg_opacity > 0:
        border_style = 3
        outline_colour = hex_to_ass_color(bg_color, bg_opacity, fallback="000000")
        outline_width = 1
    else:
        border_style = 1
        outline_colour = hex_to_ass_color(border_color, 1.0, fallback="000000")
        # 0 means no outline: the editor's "none" is a choice, not a hint
        # (a 1px floor here drew borders the user had switched off).
        outline_width = round(float(border_width) * OUTLINE_BURN_SCALE, 2)

    back_colour = hex_to_ass_color("#000000", 0.55 if shadow else 0.0)
    highlight_inline = _hex_to_ass_inline_color(highlight_color, fallback="FFD700")

    # Inline override tags for the active word; {\r} after it resets to the
    # (dimmed) style so the rest of the block stays untouched.
    halo_prefix = None
    if effect == "glow":
        # Drawn like the editor preview (a coloured word with its normal
        # outline, plus a soft halo around the letters): the old single-layer
        # version turned the outline itself into a 4-unit blurred band in the
        # highlight colour, which at 1080x1920 reads as a solid slab behind
        # the word. The halo is a second, lower layer (see the events below):
        # the same line with every glyph transparent except the active word,
        # drawn in the highlight colour a little wider than the black outline
        # (so the glow starts where the outline ends), translucent and
        # blurred. Calibrated by eye against the preview's CSS on a real
        # frame (11-nov-2026): a wider or stronger halo blooms over the word.
        active_prefix = f"{{\\c{highlight_inline}}}"
        hx = str(highlight_color or "#FFD700").lstrip("#")
        if _HEX_COLOR_RE.match(hx):
            dk = [int(int(hx[k:k + 2], 16) * GLOW_EDGE_DARKEN) for k in (0, 2, 4)]
            active_prefix = (f"{{\\c{highlight_inline}"
                             f"\\3c&H{dk[2]:02X}{dk[1]:02X}{dk[0]:02X}&}}")
        # Like CSS text-shadow: a blurred copy of the word's shape (glyphs
        # plus outline) in the highlight colour, under it.
        halo_prefix = (f"{{\\1c{highlight_inline}\\3c{highlight_inline}"
                       f"\\bord{max(outline_width, 0.5) + GLOW_HALO_EXTRA:g}\\blur{GLOW_HALO_BLUR:g}}}")
    elif effect == "box":
        box_bord = max(4, int(outline_width) + 3)
        active_prefix = (f"{{\\c&HFFFFFF&\\3c{highlight_inline}"
                         f"\\bord{box_bord}\\blur0}}")
    elif effect == "highlight":
        # A second style with BorderStyle 3 draws an opaque box around just
        # the active word (libass boxes each style run separately). The text
        # on it flips to black when the box is light, or yellow would carry
        # white text nobody can read.
        active_prefix = "{\\rActive}"
    elif effect == "pop":
        # Gentle pop. The old 75->112 range started the word so small that any
        # frame caught mid-animation read as a sizing bug rather than a beat.
        # Built per block below, relative to that block's fit scale.
        active_prefix = None
    else:
        active_prefix = f"{{\\c{highlight_inline}}}"

    active_style = ""
    if effect == "highlight":
        box_colour = hex_to_ass_color(highlight_color, 1.0, fallback="FFD700")
        on_box = "#000000" if _luminance(highlight_color) > 0.6 else font_color
        # Padding scales with the text so the box keeps its shape at any size.
        pad = max(2, round(final_fontsize * 0.12))
        active_style = (
            f"Style: Active,{safe_font},{final_fontsize},"
            f"{hex_to_ass_color(on_box, 1.0)},{hex_to_ass_color(on_box, 1.0)},"
            f"{box_colour},{box_colour},{b_flag},{i_flag},0,0,100,100,{spacing},0,3,{pad},0,"
            f"{ass_alignment},{SAFE_MARGIN_H},{SAFE_MARGIN_H},{_margin_v_for(ass_alignment, margin_v)},1\n"
        )

    header = (
        "[Script Info]\n"
        "ScriptType: v4.00+\n"
        "PlayResY: 288\n"
        "WrapStyle: 0\n"
        "ScaledBorderAndShadow: yes\n"
        "\n"
        "[V4+ Styles]\n"
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, "
        "OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, "
        "ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, "
        "Alignment, MarginL, MarginR, MarginV, Encoding\n"
        f"Style: Default,{safe_font},{final_fontsize},{primary_colour},{primary_colour},"
        f"{outline_colour},{back_colour},{b_flag},{i_flag},0,0,100,100,{spacing},0,{border_style},"
        f"{outline_width},{shadow},{ass_alignment},{SAFE_MARGIN_H},{SAFE_MARGIN_H},{_margin_v_for(ass_alignment, margin_v)},1\n"
        f"{active_style}"
        "\n"
        "[Events]\n"
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
    )

    # One scale for the whole clip, from its widest word: shrinking caption by
    # caption made the text size jump between shots. {\r} resets to the
    # style, so every reset re-applies the scale.
    pct = fit_scale([w['word'].strip() for b in blocks for w in b], safe_font,
                    final_fontsize, frame_aspect, uppercase,
                    grow=1.08 if effect == "pop" else 1.0,
                    outline=outline_width, spacing=spacing)
    fit = f"\\fscx{pct}\\fscy{pct}" if pct < 100 else ""
    events = []
    for block in blocks:
        reset = f"{{\\r{fit}}}"
        if active_prefix is None:   # pop: 90% -> 108% of the block's scale
            lo, hi = round(pct * 0.90), round(pct * 1.08)
            prefix = (f"{{\\c{highlight_inline}"
                      f"\\fscx{lo}\\fscy{lo}\\t(0,110,\\fscx{hi}\\fscy{hi})}}")
        elif active_prefix == "{\\rActive}":
            prefix = f"{{\\rActive{fit}}}"
        else:
            prefix = active_prefix
        for i, word in enumerate(block):
            # Event runs until the next word starts (no flicker in gaps);
            # the last word holds until the block ends.
            ev_start = block[0]['start'] if i == 0 else word['start']
            ev_end = block[i + 1]['start'] if i < len(block) - 1 else block[-1]['end']
            if ev_end <= ev_start:
                continue

            parts = []
            for j, other in enumerate(block):
                text = _escape_ass_text(other['word'])
                if uppercase:
                    text = text.upper()
                if j == i:
                    parts.append(f"{prefix}{text}{reset}")
                elif reveal and j > i:
                    parts.append(f"{{\\alpha&HFF&}}{text}{reset}")
                else:
                    parts.append(text)

            if halo_prefix:
                # Same words, same positions, everything invisible but the
                # active word's halo; under the normal line (layer 0 vs 1).
                hidden = "{\\alpha&HFF&}"
                halo_parts = []
                for j, other in enumerate(block):
                    text = _escape_ass_text(other['word'])
                    if uppercase:
                        text = text.upper()
                    halo_parts.append(f"{halo_prefix}{text}{hidden}" if j == i else text)
                events.append(
                    f"Dialogue: 0,{_ass_time(ev_start)},{_ass_time(ev_end)},Default,,0,0,0,,"
                    f"{seam_prefix(ev_start)}{'{' + fit + '}' if fit else ''}{hidden}{' '.join(halo_parts)}"
                )
            events.append(
                f"Dialogue: {1 if halo_prefix else 0},{_ass_time(ev_start)},{_ass_time(ev_end)},Default,,0,0,0,,"
                f"{seam_prefix(ev_start)}{'{' + fit + '}' if fit else ''}{' '.join(parts)}"
            )

    if not events:
        return False

    with open(output_path, 'w', encoding='utf-8-sig') as f:
        f.write(header + "\n".join(events) + "\n")

    return True

def format_srt_block(index, start, end, text):
    def format_time(seconds):
        hours = int(seconds // 3600)
        minutes = int((seconds % 3600) // 60)
        secs = int(seconds % 60)
        millis = int((seconds - int(seconds)) * 1000)
        return f"{hours:02d}:{minutes:02d}:{secs:02d},{millis:03d}"
        
    return f"{index}\n{format_time(start)} --> {format_time(end)}\n{text}\n\n"

_HEX_COLOR_RE = re.compile(r'^[0-9A-Fa-f]{6}$')
_FONT_NAME_RE = re.compile(r'[^A-Za-z0-9 _-]')


def hex_to_ass_color(hex_color, opacity=1.0, fallback="FFFFFF"):
    """Convert #RRGGBB to ASS &HAABBGGRR format. opacity: 0.0=transparent, 1.0=opaque.

    Invalid hex (e.g. "#GGGGGG", None, wrong length) falls back to `fallback`
    instead of raising, so a bad color from the client can't 500 the request.
    """
    hex_digits = str(hex_color or "").lstrip('#')
    if not _HEX_COLOR_RE.match(hex_digits):
        hex_digits = fallback
    opacity = _clamp_number(opacity, 0.0, 1.0, 1.0)
    r = int(hex_digits[0:2], 16)
    g = int(hex_digits[2:4], 16)
    b = int(hex_digits[4:6], 16)
    alpha = round((1.0 - opacity) * 255)
    return f"&H{alpha:02X}{b:02X}{g:02X}{r:02X}"


def _luminance(hex_color):
    """Relative brightness 0-1 of #RRGGBB (Rec. 601 weights); 1.0 if invalid."""
    hex_digits = str(hex_color or "").lstrip('#')
    if not _HEX_COLOR_RE.match(hex_digits):
        return 1.0
    r, g, b = (int(hex_digits[i:i + 2], 16) for i in (0, 2, 4))
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255


def _clamp_number(value, lo, hi, default):
    """Coerce value to float and clamp to [lo, hi]; use default if not numeric."""
    try:
        num = float(value)
    except (TypeError, ValueError):
        num = float(default)
    return max(lo, min(hi, num))


def _sanitize_font_name(name):
    """Strip anything but [A-Za-z0-9 _-] so the font name can't inject extra
    ASS override fields (commas/braces/backslashes) into force_style."""
    cleaned = _FONT_NAME_RE.sub('', str(name or '')).strip()
    return cleaned or "Verdana"


def subtitles_filter(srt_path, alignment=2, fontsize=16,
                     font_name="Verdana", font_color="#FFFFFF",
                     border_color="#000000", border_width=2,
                     bg_color="#000000", bg_opacity=0.0,
                     bold=True, italic=False, letter_spacing=0.0):
    """The -vf string burn_subtitles uses (also fed to hooks.add_hook_to_video)."""
    # Position mapping
    ass_alignment = 2
    align_lower = str(alignment).lower()
    if align_lower == 'top':
        ass_alignment = 6
    elif align_lower == 'middle':
        ass_alignment = 10
    elif align_lower == 'bottom':
        ass_alignment = 2

    # Font size scaling for ASS virtual resolution (PlayResY=288 default)
    # For vertical 1080x1920 video, we need larger text for readability
    final_fontsize = int(_clamp_number(fontsize, 10, 200, 16) * 0.85)
    if final_fontsize < 10:
        final_fontsize = 10

    safe_font_name = _sanitize_font_name(font_name)
    bg_opacity = _clamp_number(bg_opacity, 0.0, 1.0, 0.0)
    border_width = _clamp_number(border_width, 0, 10, 2)

    # Path handling for FFmpeg filter syntax
    safe_srt_path = _escape_ffmpeg_filter_value(srt_path)

    # Convert colors to ASS format and build style
    primary_colour = hex_to_ass_color(font_color, 1.0)

    if bg_opacity > 0:
        # Box mode: opaque background box
        border_style = 3
        outline_colour = hex_to_ass_color(bg_color, bg_opacity, fallback="000000")
        outline_width = 1
    else:
        # Outline mode: text border/outline (see OUTLINE_BURN_SCALE)
        border_style = 1
        outline_colour = hex_to_ass_color(border_color, 1.0, fallback="000000")
        outline_width = round(float(border_width) * OUTLINE_BURN_SCALE, 2)

    back_colour = hex_to_ass_color("#000000", 0.0)

    style_string = (
        f"Alignment={ass_alignment},"
        f"Fontname={safe_font_name},"
        f"Fontsize={final_fontsize},"
        f"PrimaryColour={primary_colour},"
        f"OutlineColour={outline_colour},"
        f"BackColour={back_colour},"
        f"BorderStyle={border_style},"
        f"Outline={outline_width},"
        f"Shadow=0,"
        f"MarginV={SAFE_MARGIN_BOTTOM if ass_alignment == 2 else SAFE_MARGIN_V},"
        f"MarginL={SAFE_MARGIN_H},MarginR={SAFE_MARGIN_H},"
        f"Bold={-1 if bold else 0},Italic={-1 if italic else 0},"
        f"Spacing={round(_clamp_number(letter_spacing, -5, 20, 0), 2)}"
    )

    # Let libass see the fonts bundled with the app (e.g. Anton for Impact)
    # even when the system fontconfig has no cache for them.
    fonts_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fonts")
    safe_fonts_dir = _escape_ffmpeg_filter_value(fonts_dir)

    # The first option is named explicitly (filename=) rather than positional:
    # ffmpeg 8's filtergraph parser rejects a quoted positional value that is
    # followed by more :name=value options ("No option name near ..."), while
    # the named form parses on every version back to 4.x.
    if str(srt_path).lower().endswith('.ass'):
        # ASS files (karaoke style) carry their own styles; force_style would
        # override the per-word color tags.
        vf = f"ass=filename='{safe_srt_path}':fontsdir='{safe_fonts_dir}'"
    else:
        vf = (f"subtitles=filename='{safe_srt_path}':fontsdir='{safe_fonts_dir}'"
              f":charenc=UTF-8:force_style='{style_string}'")

    return vf


def burn_subtitles(video_path, srt_path, output_path, alignment=2, fontsize=16,
                   font_name="Verdana", font_color="#FFFFFF",
                   border_color="#000000", border_width=2,
                   bg_color="#000000", bg_opacity=0.0,
                   bold=True, italic=False, letter_spacing=0.0, overlay_list_path=None):
    """
    Burns subtitles into the video using FFmpeg.
    Supports two modes:
    - Outline mode (bg_opacity=0): Text with colored outline/border
    - Box mode (bg_opacity>0): Text with semi-transparent background box
    """
    vf = subtitles_filter(srt_path, alignment=alignment, fontsize=fontsize,
                          font_name=font_name, font_color=font_color,
                          border_color=border_color, border_width=border_width,
                          bg_color=bg_color, bg_opacity=bg_opacity,
                          bold=bold, italic=italic, letter_spacing=letter_spacing)

    if overlay_list_path:
        cmd = ['ffmpeg', '-y', '-i', video_path, '-f', 'concat', '-safe', '0', '-i', overlay_list_path,
               '-filter_complex', '[1:v]format=rgba[raw];[raw][0:v]scale2ref[cap][base];[base][cap]overlay=0:0:format=auto',
               '-c:a', 'copy', *video_encode_args(QUALITY), *METADATA_SCRUB,
               '-movflags', '+faststart', output_path]
    else:
        cmd = [
        'ffmpeg', '-y',
        '-i', video_path,
        '-vf', vf,
        '-c:a', 'copy',
        *video_encode_args(QUALITY),
        *METADATA_SCRUB,
        '-movflags', '+faststart',
        output_path
        ]

    _log(f"🎬 Burning subtitles: {' '.join(cmd)}")
    result = render_ops.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
                            timeout=1800)

    if result.returncode != 0:
        stderr_text = result.stderr.decode(errors='replace')
        _log(f"❌ FFmpeg Subtitle Error: {stderr_text}")
        raise Exception(f"FFmpeg failed: {stderr_text}")

    return True

