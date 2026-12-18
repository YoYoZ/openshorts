// The caption style as /api/subtitle stores it (snake_case, caption_style in
// the job metadata) turned into what the Remotion <Subtitles> layer draws.
// Shared by the subtitle editor and the workspace player, so both show the
// same captions.

export const EFFECT_TO_ANIMATION = { pop: 'pop', glow: 'word-highlight', highlight: 'karaoke', box: 'karaoke', none: 'none' };

// Characters per line at size M, per font: Anton is condensed, Montserrat
// wide. Bigger text gets proportionally fewer, so a line still fits the 9:16
// frame instead of wrapping into a wall of text.
const LINE_CHARS = { Anton: 16, 'Montserrat ExtraBold': 9, Impact: 16 };
export const lineBudget = (fontName, fontSize, oneWord) =>
    oneWord ? 1 : Math.max(6, Math.round((LINE_CHARS[fontName] || 14) * 44 / fontSize));

// libass sizes text against PlayResY 288 (subtitles.generate_ass): one unit
// there is ~3.85 CSS px in the 1080x1920 preview, measured on burned frames.
const PREVIEW_PX_PER_UNIT = 3.85;

// Same block duration as the auto captions (AUTO_CAPTION_STYLE).
export const CAPTION_MAX_DURATION = 1.4;

// What every clip ships with (subtitles.AUTO_CAPTION_STYLE).
const DEFAULT_STYLE = {
    position: 'bottom', font_size: 44, font_name: 'Anton', font_color: '#FFFFFF', highlight_color: '#FFE500',
    border_color: '#000000', border_width: 4, bg_color: '#000000', bg_opacity: 0, style: 'karaoke', effect: 'pop',
    base_opacity: 1, uppercase: true, reveal: false, shadow: 0, bold: true, italic: false, letter_spacing: 0,
};

// Mirrors subtitles._luminance (Rec. 601).
const luminance = (hex) => {
    const m = /^#?([0-9a-fA-F]{6})$/.exec(hex || '');
    if (!m) return 1;
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
};

/** Layers of stored styles, last wins; a missing value keeps the one below. */
export function mergeStyles(...layers) {
    const out = { ...DEFAULT_STYLE };
    for (const layer of layers.filter(Boolean)) {
        for (const [k, v] of Object.entries(layer)) if (v != null) out[k] = v;
        out.max_chars = layer.max_chars === 1 ? 1 : null;
    }
    return out;
}

export function captionConfig(captions, s, animation) {
    const karaoke = s.style === 'karaoke';
    return {
        captions,
        position: s.position,
        maxChars: lineBudget(s.font_name, s.font_size, s.max_chars === 1),
        maxDurationMs: CAPTION_MAX_DURATION * 1000,
        style: {
            fontFamily: s.font_name,
            fontSize: Math.round(s.font_size * 0.85 * PREVIEW_PX_PER_UNIT),
            fontColor: s.font_color,
            highlightColor: s.highlight_color,
            borderColor: s.border_color,
            borderWidth: s.border_width * 1.5,
            bgColor: s.bg_color,
            bgOpacity: s.bg_opacity,
            animation: animation ?? (karaoke ? (EFFECT_TO_ANIMATION[s.effect] || 'none') : 'none'),
            // Karaoke look reflected live in the playable preview.
            baseOpacity: karaoke ? s.base_opacity : 1,
            uppercase: karaoke ? !!s.uppercase : false,
            reveal: karaoke && !!s.reveal,
            shadow: karaoke ? s.shadow : 0,
            // Text on the active-word box: black on a light box, as burned.
            highlightTextColor: luminance(s.highlight_color) > 0.6 ? '#000000' : s.font_color,
            bold: !!s.bold,
            italic: !!s.italic,
            // One libass spacing unit is 2.8 px of a 1080-wide frame (measured);
            // the preview composition is drawn at 3.85 px per 6.67 output px.
            letterSpacing: (Number(s.letter_spacing) || 0) * 2.8125 * (PREVIEW_PX_PER_UNIT / (1920 / 288)),
        },
    };
}

/** The hook burned into a clip (auto_hook in the metadata) for <HookOverlay>. */
export function savedHookConfig(hook, duration) {
    if (!hook?.text) return null;
    return {
        text: hook.text,
        position: hook.position || 'top',
        y: typeof hook.y === 'number' ? hook.y : undefined,
        size: hook.scale || 1,
        style: hook.style || 'pill',
        font: hook.font || 'montserrat',
        maxWidth: hook.max_width,
        entranceAnimation: 'none',
        displayDurationSec: hook.duration_seconds || duration || 5,
    };
}
