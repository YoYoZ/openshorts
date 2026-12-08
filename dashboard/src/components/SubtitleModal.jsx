import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useClipDraft } from '../lib/clipDraft';
import { Loader2 } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { alignEditedWords } from '../lib/alignWords';
import { useWorkspace, useWorkspaceDirty, useWorkspaceTimelineDock } from '../lib/workspace';
import { renderCaptionFrames } from '../lib/captionFrames';
import { groupCaptionsIntoBlocks } from '../remotion/lib/captions';
import BusyButton from './BusyButton';
// The Remotion player is the heaviest part of the bundle: load it when this
// editor first opens, not with the app.
const RemotionPreviewLazy = React.lazy(() => import('./RemotionPreview'));
function RemotionPreview(props) {
    return <React.Suspense fallback={<div className="w-full h-full bg-black" />}><RemotionPreviewLazy {...props} /></React.Suspense>;
}
import Modal from './ui/Modal';
import SegmentedControl from './ui/SegmentedControl';
import { FontPicker, ColorField, SliderField, ToggleChip } from './TypographyControls';

const FONT_OPTIONS = [
    { value: 'Anton', label: 'Anton' },
    { value: 'Montserrat ExtraBold', label: 'Montserrat' },
    { value: 'Verdana', label: 'Verdana' },
    { value: 'Arial', label: 'Arial' },
    { value: 'Impact', label: 'Impact' },
    { value: 'Helvetica', label: 'Helvetica' },
    { value: 'Georgia', label: 'Georgia' },
    { value: 'Courier New', label: 'Courier New' },
];

const COLOR_PRESETS = [
    { color: '#FFFFFF', label: 'White' },
    { color: '#FFFF00', label: 'Yellow' },
    { color: '#00FFFF', label: 'Cyan' },
    { color: '#00FF00', label: 'Green' },
    { color: '#FF0000', label: 'Red' },
    { color: '#FF69B4', label: 'Pink' },
];

const HIGHLIGHT_PRESETS = [
    { color: '#FFE500', label: 'Yellow' },
    { color: '#FFDD00', label: 'Gold' },
    { color: '#A3FF12', label: 'Lime' },
    { color: '#7C3AED', label: 'Purple' },
    { color: '#FF4444', label: 'Red' },
    { color: '#00FF88', label: 'Green' },
    { color: '#00BBFF', label: 'Blue' },
    { color: '#FF69B4', label: 'Pink' },
];

const ANIMATION_OPTIONS = [
    { value: 'pop', label: 'Pop' },
    { value: 'word-highlight', label: 'Glow' },
    { value: 'karaoke', label: 'Box' },
    { value: 'none', label: 'None' },
];

// Preview animation -> the effect burned server-side, so what the modal
// plays is what the clip gets. 'karaoke' in the preview is a box behind the
// active word, which is the 'highlight' effect.
const ANIMATION_TO_EFFECT = { pop: 'pop', 'word-highlight': 'glow', karaoke: 'highlight', none: 'none' };
const EFFECT_TO_ANIMATION = { pop: 'pop', glow: 'word-highlight', highlight: 'karaoke', box: 'karaoke', none: 'none' };

// Font size in the units /api/subtitle takes. M is what every clip ships
// with (subtitles.AUTO_CAPTION_STYLE font_size 44), so opening the modal and
// applying never shrinks the captions.
const SIZE_OPTIONS = [
    { value: 34, label: 'S' },
    { value: 44, label: 'M' },
    { value: 56, label: 'L' },
    { value: 70, label: 'XL' },
];

// Slider value = text height as % of the frame height. font_size is in the
// units /api/subtitle takes: burned at font_size * 0.85 on a 288-high canvas.
const sizeToPercent = (fontSize) => Math.round((fontSize * 0.85 / 288) * 100 * 2) / 2;
const percentToSize = (pct) => Math.round((pct / 100) * 288 / 0.85 * 10) / 10;

function SubtitleTimeline({ blocks, duration, selectedLine, onSelect }) {
    const { timeRef, subscribe, setTime } = useWorkspace();
    const [time, setTimelineTime] = useState(timeRef.current);
    useEffect(() => subscribe(setTimelineTime), [subscribe]);
    const seekFromEvent = (event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        setTime(Math.max(0, Math.min(duration, ((event.clientX - rect.left) / rect.width) * duration)));
    };
    const active = blocks.findIndex((block) => time * 1000 >= block.startMs && time * 1000 < block.endMs);
    return <div className="px-3 py-2">
        <div className="relative h-10 rounded-input border border-rule2 bg-paper2 overflow-hidden touch-none cursor-pointer"
            onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); seekFromEvent(event); }}
            onPointerMove={(event) => { if (event.buttons) seekFromEvent(event); }}>
            {blocks.map((block, index) => {
                const left = Math.max(0, block.startMs / 1000 / duration * 100);
                const width = Math.max(0.35, Math.min(100 - left, (block.endMs - block.startMs) / 1000 / duration * 100));
                return <button key={`${block.startMs}-${index}`} type="button" title={block.text}
                    aria-label={`Caption line ${index + 1}: ${block.text}`}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) => { event.stopPropagation(); onSelect(index, block); }}
                    className={`absolute inset-y-1 rounded-sm border transition-colors ${index === selectedLine ? 'bg-brass border-brass' : index === active ? 'bg-brass/55 border-brass' : 'bg-brass/25 border-brass/50 hover:bg-brass/45'}`}
                    style={{ left: `${left}%`, width: `${width}%` }} />;
            })}
            <div className="absolute inset-y-0 w-px bg-ink shadow-[0_0_4px_rgba(0,0,0,0.8)] pointer-events-none" style={{ left: `${Math.min(100, time / duration * 100)}%` }} />
            <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[10px] text-ink2 pointer-events-none">captions</span>
        </div>
    </div>;
}

// Characters per line at size M, per font: Anton is condensed, Montserrat
// wide. Bigger text gets proportionally fewer, so a line still fits the 9:16
// frame instead of wrapping into a wall of text.
const LINE_CHARS = { Anton: 16, 'Montserrat ExtraBold': 9, Impact: 16 };
const lineBudget = (fontName, fontSize, oneWord) =>
    oneWord ? 1 : Math.max(6, Math.round((LINE_CHARS[fontName] || 14) * 44 / fontSize));

// libass sizes text against PlayResY 288 (subtitles.generate_ass): one unit
// there is ~3.85 CSS px in the 1080x1920 preview, measured on burned frames.
const PREVIEW_PX_PER_UNIT = 3.85;

const POSITION_OPTIONS = [
    { value: 'top', label: 'top' },
    { value: 'middle', label: 'middle' },
    { value: 'bottom', label: 'bottom' },
];

// Ready-made caption looks burned server-side as karaoke ASS (word highlight):
// dimmed base text + strong active word, optional glow/pop/box effect.
const CAPTION_PRESETS = [
    // What every clip ships with (subtitles.AUTO_CAPTION_STYLE).
    { id: 'default', label: 'Default',  style: 'karaoke', effect: 'pop',       highlightColor: '#FFE500', baseOpacity: 1.0, uppercase: true,  fontName: 'Anton', borderWidth: 4, fontSize: 44 },
    // Trending short-form looks (2026): word-by-word build-up, a box behind
    // the active word, one big word at a time, and the clean shadow-only look.
    { id: 'hormozi', label: 'Hormozi',  style: 'karaoke', effect: 'pop',       highlightColor: '#FFE500', baseOpacity: 1.0, uppercase: true,  fontName: 'Montserrat ExtraBold', borderWidth: 4, shadow: 2, reveal: true, fontSize: 44 },
    { id: 'pill',    label: 'Pill',     style: 'karaoke', effect: 'highlight', highlightColor: '#7C3AED', baseOpacity: 1.0, uppercase: true,  fontName: 'Montserrat ExtraBold', borderWidth: 3, fontSize: 44 },
    { id: 'oneword', label: 'One word', style: 'karaoke', effect: 'pop',       highlightColor: '#FFFFFF', baseOpacity: 1.0, uppercase: true,  fontName: 'Anton', borderWidth: 5, oneWord: true, fontSize: 70 },
    { id: 'clean',   label: 'Clean',    style: 'karaoke', effect: 'none',      highlightColor: '#FFFFFF', baseOpacity: 0.7, uppercase: false, fontName: 'Montserrat ExtraBold', borderWidth: 0, shadow: 2, fontSize: 34 },
    { id: 'lime',    label: 'Lime box', style: 'karaoke', effect: 'highlight', highlightColor: '#A3FF12', baseOpacity: 1.0, uppercase: true,  fontName: 'Montserrat ExtraBold', borderWidth: 3, fontSize: 44 },
    { id: 'tiktok',  label: 'TikTok',     style: 'karaoke', effect: 'none', highlightColor: '#FE2C55', baseOpacity: 0.75, uppercase: false, fontName: 'Verdana', borderWidth: 2 },
    { id: 'reels',   label: 'Reels',      style: 'karaoke', effect: 'none', highlightColor: '#E1306C', baseOpacity: 0.7,  uppercase: false, fontName: 'Verdana', borderWidth: 2 },
    { id: 'shorts',  label: 'Shorts Pop', style: 'karaoke', effect: 'pop',  highlightColor: '#FF0000', baseOpacity: 0.7,  uppercase: false, fontName: 'Verdana', borderWidth: 2 },
    { id: 'gold',    label: 'Gold Glow',  style: 'karaoke', effect: 'glow', highlightColor: '#FFD700', baseOpacity: 0.6,  uppercase: false, fontName: 'Verdana', borderWidth: 2 },
    { id: 'neon',    label: 'Neon',       style: 'karaoke', effect: 'glow', highlightColor: '#00FF88', baseOpacity: 0.55, uppercase: false, fontName: 'Verdana', borderWidth: 2 },
    { id: 'cyber',   label: 'Cyber',      style: 'karaoke', effect: 'glow', highlightColor: '#00FFFF', baseOpacity: 0.5,  uppercase: false, fontName: 'Verdana', borderWidth: 2 },
    { id: 'karaoke', label: 'Karaoke',    style: 'karaoke', effect: 'none', highlightColor: '#FF6B6B', baseOpacity: 0.6,  uppercase: false, fontName: 'Verdana', borderWidth: 2 },
    { id: 'minimal', label: 'Minimal',    style: 'karaoke', effect: 'none', highlightColor: '#FFFFFF', baseOpacity: 0.65, uppercase: false, fontName: 'Verdana', borderWidth: 1 },
    { id: 'beast',   label: 'Beast',      style: 'karaoke', effect: 'pop',  highlightColor: '#FFD700', baseOpacity: 1.0,  uppercase: true,  fontName: 'Impact',  borderWidth: 3 },
    { id: 'boxed',   label: 'Boxed',      style: 'karaoke', effect: 'box',  highlightColor: '#7C3AED', baseOpacity: 0.85, uppercase: false, fontName: 'Verdana', borderWidth: 2 },
    { id: 'classic', label: 'Classic',    style: 'classic', effect: 'none', highlightColor: '#FFD700', baseOpacity: 1.0,  uppercase: false, fontName: 'Verdana', borderWidth: 2 },
];

// Mirrors subtitles._luminance (Rec. 601).
const luminance = (hex) => {
    const m = /^#?([0-9a-fA-F]{6})$/.exec(hex || '');
    if (!m) return 1;
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
};


export default function SubtitleModal({ inline = false, shell = false, isOpen, onClose, onGenerate, onApplyAll, onRemove, isProcessing, applyPending = false, videoUrl, jobId, clipIndex, existingHook, bulkCount = 0, bulkProgress }) {
    const { setPart } = useClipDraft();
    const workspace = useWorkspace();
    const timelineDock = useWorkspaceTimelineDock();
    // Opens on the look the clip already has (the Default preset), so
    // "apply" without touching anything changes nothing.
    const [position, setPosition] = useState('bottom');
    const [fontSize, setFontSize] = useState(44);
    const [fontName, setFontName] = useState('Anton');
    const [fontColor, setFontColor] = useState('#FFFFFF');
    const [highlightColor, setHighlightColor] = useState('#FFE500');
    const [borderColor, setBorderColor] = useState('#000000');
    const [borderWidth, setBorderWidth] = useState(4);
    const [bgColor, setBgColor] = useState('#000000');
    const [bgOpacity, setBgOpacity] = useState(0.0);
    const [animation, setAnimationState] = useState('pop');
    const [showTextEditor, setShowTextEditor] = useState(false);

    // Karaoke (server-side ASS burn) state
    const [style, setStyle] = useState('karaoke'); // classic | karaoke
    const [effect, setEffect] = useState('pop'); // none | glow | pop | box | highlight
    const [baseOpacity, setBaseOpacity] = useState(1.0);
    const [uppercase, setUppercase] = useState(true);
    const [reveal, setReveal] = useState(false);
    const [shadow, setShadow] = useState(0);
    const [bold, setBold] = useState(true);
    const [italic, setItalic] = useState(false);
    const [letterSpacing, setLetterSpacing] = useState(0);   // ASS units (subtitles.generate_ass)
    const [oneWord, setOneWord] = useState(false);
    const [activePreset, setActivePreset] = useState('default');

    const setAnimation = (value) => {
        setAnimationState(value);
        if (style === 'karaoke') setEffect(ANIMATION_TO_EFFECT[value] || 'none');
    };

    const applyPreset = (p) => {
        setActivePreset(p.id);
        setStyle(p.style);
        setEffect(p.effect);
        setHighlightColor(p.highlightColor);
        setBaseOpacity(p.baseOpacity);
        setUppercase(p.uppercase);
        setFontName(p.fontName);
        setBorderWidth(p.borderWidth);
        setFontColor('#FFFFFF');
        setBgOpacity(0);
        setReveal(!!p.reveal);
        setShadow(p.shadow || 0);
        setBold(p.bold ?? true);
        setItalic(!!p.italic);
        setLetterSpacing(p.letterSpacing || 0);
        setOneWord(!!p.oneWord);
        if (p.fontSize) setFontSize(p.fontSize);
        setAnimationState(p.style === 'karaoke' ? (EFFECT_TO_ANIMATION[p.effect] || 'none') : 'none');
    };

    // Reopen on the look last applied to this clip (caption_style in the
    // job metadata, field names as /api/subtitle takes them).
    const restoreStyle = (s) => {
        setActivePreset(null);
        if (s.position) setPosition(s.position);
        if (s.font_size) setFontSize(s.font_size);
        if (s.font_name) setFontName(s.font_name);
        if (s.font_color) setFontColor(s.font_color);
        if (s.highlight_color) setHighlightColor(s.highlight_color);
        if (s.border_color) setBorderColor(s.border_color);
        if (s.border_width != null) setBorderWidth(s.border_width);
        if (s.bg_color) setBgColor(s.bg_color);
        if (s.bg_opacity != null) setBgOpacity(s.bg_opacity);
        if (s.style) setStyle(s.style);
        if (s.effect) setEffect(s.effect);
        if (s.base_opacity != null) setBaseOpacity(s.base_opacity);
        if (s.uppercase != null) setUppercase(!!s.uppercase);
        if (s.reveal != null) setReveal(!!s.reveal);
        if (s.shadow != null) setShadow(s.shadow);
        if (s.bold != null) setBold(!!s.bold);
        if (s.italic != null) setItalic(!!s.italic);
        if (s.letter_spacing != null) setLetterSpacing(Number(s.letter_spacing) || 0);
        setOneWord(s.max_chars === 1);
        setAnimationState(s.style === 'karaoke' ? (EFFECT_TO_ANIMATION[s.effect] || 'none') : 'none');
    };

    const maxChars = lineBudget(fontName, fontSize, oneWord);
    // Same block duration as the auto captions (AUTO_CAPTION_STYLE).
    const maxDuration = 1.4;

    // Remotion preview state
    const [captions, setCaptions] = useState([]);
    const [originalCaptions, setOriginalCaptions] = useState([]);
    const [editableText, setEditableText] = useState('');
    // Cyrillic captions: the font picker offers fonts that can write them first.
    const needsCyrillic = /[Ѐ-ӿ]/.test(editableText || '');
    const [durationSec, setDurationSec] = useState(30);
    const [captionsLoading, setCaptionsLoading] = useState(false);
    const [useRemotionPreview, setUseRemotionPreview] = useState(false);
    const [frameProgress, setFrameProgress] = useState(null);

    // Unapplied edits (text and look) survive closing the editor: they are
    // kept per clip in localStorage and win over the server copy on reopen.
    const draftKey = `subtitle-draft:${jobId}:${clipIndex}`;
    const hydrated = useRef(false);
    // A draft belongs to one cut of the clip (fingerprint of its transcript
    // words) and exists only while it differs from what was loaded: a draft
    // saved on open used to bring an old cut's words back after a re-cut.
    const draftFp = useRef(null);
    const baseline = useRef(null);
    const currentStyle = () => ({
        position, font_size: fontSize, font_name: fontName, font_color: fontColor,
        highlight_color: highlightColor, border_color: borderColor, border_width: borderWidth,
        bg_color: bgColor, bg_opacity: bgOpacity, style, effect, base_opacity: baseOpacity,
        uppercase, reveal, shadow, max_chars: oneWord ? 1 : null,
        bold, italic, letter_spacing: letterSpacing,
    });
    const clearDraft = () => { try { localStorage.removeItem(draftKey); } catch { /* storage off */ } };

    // Fetch word-level captions when modal opens
    useEffect(() => {
        if (!isOpen || !jobId || clipIndex === undefined) { hydrated.current = false; return; }
        hydrated.current = false;
        baseline.current = null;

        setCaptionsLoading(true);
        // The clip's transcript, and the default look from Settings, together.
        Promise.all([
            apiFetch(`/api/clip/${jobId}/${clipIndex}/transcript`).then((res) => (res.ok ? res.json() : null)),
            apiFetch('/api/settings').then((res) => (res.ok ? res.json() : null)).catch(() => null),
        ])
            .then(([data, settings]) => {
                if (data && data.captions && data.captions.length > 0) {
                    // Edited words last applied to this clip win; alignment of
                    // further edits still runs against the transcript timings.
                    const shown = data.editedCaptions || data.captions;
                    const first = data.captions[0], last = data.captions[data.captions.length - 1];
                    draftFp.current = `${data.captions.length}:${first.start}:${last.end}:${data.durationSec || ''}`;
                    setCaptions(shown);
                    setOriginalCaptions(data.captions);
                    setEditableText(shown.map(c => c.text).join(' '));
                    // Layers, last wins: Settings default → this clip's applied
                    // look → an unapplied draft.
                    if (settings?.subtitle_defaults) restoreStyle(settings.subtitle_defaults);
                    if (data.captionStyle) restoreStyle(data.captionStyle);
                    let draft = null;
                    try { draft = JSON.parse(localStorage.getItem(draftKey) || 'null'); } catch { draft = null; }
                    // v2: drafts saved before word timings were repaired carry
                    // out-of-order / overlapping times; let them go.
                    // v4 drafts carry the snapshot they started from, so a
                    // draft identical to it is not "unsaved". Older drafts
                    // could never compare clean: drop them.
                    if (draft && draft.v !== 4) { try { localStorage.removeItem(draftKey); } catch { /* storage off */ } draft = null; }
                    if (draft && draft.fp === draftFp.current && typeof draft.base === 'string') {
                        baseline.current = draft.base;   // a restored draft stays until applied
                        if (draft.captions?.length) setCaptions(draft.captions);
                        if (typeof draft.text === 'string') setEditableText(draft.text);
                        if (draft.style) restoreStyle(draft.style);
                    }
                    hydrated.current = true;
                    setDurationSec(data.durationSec || 30);
                    setUseRemotionPreview(true);
                } else {
                    setUseRemotionPreview(false);
                }
            })
            .catch(() => setUseRemotionPreview(false))
            .finally(() => setCaptionsLoading(false));
    }, [isOpen, jobId, clipIndex, draftKey]);

    // Keep the draft current while the editor is open (after it has loaded,
    // so the defaults never overwrite a saved draft).
    useEffect(() => {
        if (!isOpen || !hydrated.current) return;
        const snap = JSON.stringify({ text: editableText, style: currentStyle() });
        if (baseline.current === null) { baseline.current = snap; return; }
        try {
            if (snap === baseline.current) localStorage.removeItem(draftKey);
            else localStorage.setItem(draftKey, JSON.stringify({ v: 4, fp: draftFp.current, base: baseline.current, text: editableText, captions, style: currentStyle() }));
        } catch { /* storage full or off: the editor still works */ }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, editableText, captions, position, fontSize, fontName, fontColor, highlightColor,
        borderColor, borderWidth, bgColor, bgOpacity, style, effect, baseOpacity, uppercase,
        reveal, shadow, oneWord]);

    // When the user edits text, keep every untouched word on its own timestamp
    // and re-time only what changed (see lib/alignWords).
    // The preview follows the caret: the word being edited is on screen.
    const [seekReq, setSeekReq] = useState(null);
    const [selectedLine, setSelectedLine] = useState(-1);
    const textAreaRef = useRef(null);
    const captionBlocks = groupCaptionsIntoBlocks(captions, maxChars, maxDuration * 1000);
    const selectCaptionLine = (index, block) => {
        setSelectedLine(index);
        workspace.setTime(block.startMs / 1000);
        setSeekReq({ t: block.startMs / 1000, n: Date.now() });
        const text = editableText;
        let wordOffset = 0;
        for (let i = 0; i < index; i++) wordOffset += captionBlocks[i]?.words.length || 0;
        const start = captions.slice(0, wordOffset).reduce((sum, word) => sum + word.text.length + 1, 0);
        const end = Math.min(text.length, start + block.words.reduce((sum, word) => sum + word.text.length, 0) + Math.max(0, block.words.length - 1));
        const textarea = textAreaRef.current;
        textarea?.focus();
        textarea?.setSelectionRange(start, end);
    };
    const followCaret = (e) => {
        const text = e.target.value;
        const pos = e.target.selectionStart ?? 0;
        const before = text.slice(0, pos).split(/\s+/).filter(Boolean).length;
        const inWord = pos > 0 && !/\s/.test(text[pos - 1]);
        const c = captions[Math.max(0, inWord ? before - 1 : before)];
        if (c && typeof c.startMs === 'number') {
            setSeekReq({ t: c.startMs / 1000, n: Date.now() });
            const line = captionBlocks.findIndex((block) => c.startMs >= block.startMs && c.startMs < block.endMs);
            if (line >= 0) setSelectedLine(line);
        }
    };

    const handleTextEdit = (newText) => {
        setEditableText(newText);
        setCaptions(alignEditedWords(originalCaptions, newText));
    };

    const applyThisClip = async (styleOptions) => {
        clearDraft();
        let captionFramesUploaded = false;
        let captionFrameFingerprint = null;
        if (useRemotionPreview && captions.length && jobId && clipIndex !== undefined) {
            setFrameProgress({ done: 0, total: 0 });
            try {
                const { fingerprint, frames } = await renderCaptionFrames({
                    subtitles: subtitleConfig,
                    durationInSeconds: durationSec,
                    onProgress: (done, total) => setFrameProgress({ done, total }),
                });
                captionFrameFingerprint = fingerprint;
                const body = new FormData();
                const entries = frames.map((frame, i) => ({ start: frame.start, end: frame.end, name: `frame_${i}.png` }));
                body.append('meta', JSON.stringify({ fingerprint, duration: durationSec, frames: entries, caption_style: {
                    style: styleOptions.style, position: styleOptions.position, font_size: styleOptions.fontSize,
                    font_name: styleOptions.fontName, font_color: styleOptions.fontColor, border_color: styleOptions.borderColor,
                    border_width: styleOptions.borderWidth, bg_color: styleOptions.bgColor, bg_opacity: styleOptions.bgOpacity,
                    highlight_color: styleOptions.highlightColor, effect: styleOptions.effect, base_opacity: styleOptions.baseOpacity,
                    uppercase: styleOptions.uppercase, reveal: styleOptions.reveal, shadow: styleOptions.shadow,
                    max_chars: styleOptions.maxChars, max_duration: styleOptions.maxDuration,
                    bold: styleOptions.bold, italic: styleOptions.italic, letter_spacing: styleOptions.letterSpacing,
                } }));
                frames.forEach((frame, i) => body.append('files', frame.blob, entries[i].name));
                const upload = await apiFetch(`/api/clip/${jobId}/${clipIndex}/caption-frames`, { method: 'POST', body });
                if (!upload.ok) throw new Error(`upload failed (${upload.status})`);
                captionFramesUploaded = true;
            } catch (error) {
                console.warn('Exact caption frame preparation failed; applying with ASS fallback.', error);
            } finally {
                setFrameProgress(null);
            }
        }
        onGenerate({ ...styleOptions, captionFramesUploaded, captionFrameFingerprint });
    };

    // Build subtitle config for Remotion
    const subtitleConfig = {
        captions,
        position,
        maxChars,
        maxDurationMs: maxDuration * 1000,
        style: {
            fontFamily: fontName,
            fontSize: Math.round(fontSize * 0.85 * PREVIEW_PX_PER_UNIT),
            fontColor,
            highlightColor,
            borderColor,
            borderWidth: borderWidth * 1.5,
            bgColor,
            bgOpacity,
            animation,
            // Karaoke look reflected live in the playable preview.
            baseOpacity: style === 'karaoke' ? baseOpacity : 1,
            uppercase: style === 'karaoke' ? uppercase : false,
            reveal: style === 'karaoke' && reveal,
            shadow: style === 'karaoke' ? shadow : 0,
            // Text on the active-word box: black on a light box, as burned.
            highlightTextColor: luminance(highlightColor) > 0.6 ? '#000000' : fontColor,
            bold,
            italic,
            // One libass spacing unit is 2.8 px of a 1080-wide frame (measured);
            // the preview composition is drawn at 3.85 px per 6.67 output px.
            letterSpacing: letterSpacing * 2.8125 * (PREVIEW_PX_PER_UNIT / (1920 / 288)),
        },
    };
    const currentSnapshot = JSON.stringify({ text: editableText, style: currentStyle() });
    const dirty = hydrated.current && baseline.current !== null && currentSnapshot !== baseline.current;
    useWorkspaceDirty(shell && dirty);
    useEffect(() => { if (inline || (shell && isOpen)) setPart('subtitles', subtitleConfig); }, [inline, shell, isOpen, setPart, captions, position, maxChars, maxDuration, fontName, fontSize, fontColor, highlightColor, borderColor, borderWidth, bgColor, bgOpacity, animation, style, baseOpacity, uppercase, reveal, shadow, bold, italic, letterSpacing]);
    if (!isOpen) return null;

    // Fallback: static CSS preview (same as original)
    const bw = Math.max(borderWidth, 0);
    const bc = borderColor;
    const outlineShadow = bw > 0 ? [
        `-${bw}px -${bw}px 0 ${bc}`, `${bw}px -${bw}px 0 ${bc}`,
        `-${bw}px ${bw}px 0 ${bc}`, `${bw}px ${bw}px 0 ${bc}`,
        `0 -${bw}px 0 ${bc}`, `0 ${bw}px 0 ${bc}`,
        `-${bw}px 0 0 ${bc}`, `${bw}px 0 0 ${bc}`,
    ].join(', ') : 'none';

    const fallbackPreviewStyle = {
        fontFamily: fontName,
        color: fontColor,
        fontSize: '20px',
        fontWeight: 'bold',
        maxWidth: '85%',
        padding: '6px 12px',
        borderRadius: '4px',
        textAlign: 'center',
        lineHeight: '1.3',
        ...(bgOpacity > 0
            ? {
                backgroundColor: `${bgColor}${Math.round(bgOpacity * 255).toString(16).padStart(2, '0')}`,
                textShadow: 'none',
            }
            : { textShadow: outlineShadow }
        ),
    };

    return (
        <Modal inline={inline} isOpen={isOpen} onClose={onClose} size="xl" eyebrow="EDITOR · SUBTITLES" title="subtitles">
            {shell && timelineDock && captionBlocks.length > 0 && createPortal(<SubtitleTimeline blocks={captionBlocks} duration={durationSec || 1} selectedLine={selectedLine} onSelect={selectCaptionLine} />, timelineDock)}
            {/* As a workspace tab: three full-height columns. The preview keeps
                its 9:16 shape, the style settings scroll in the middle, and the
                caption text gets all the remaining width (as a popup the text
                stays a collapsible box inside the settings). */}
            <div className={`flex flex-col md:flex-row gap-6 ${inline ? 'md:h-full md:min-h-0' : ''}`}>
                {/* Left: Preview */}
                {!shell && <div className={`flex-1 flex flex-col items-center justify-center bg-black rounded-card border border-rule overflow-hidden relative aspect-[9/16] ${inline ? 'md:h-full md:min-h-0 md:flex-none md:w-auto md:max-w-[38%]' : 'max-h-[600px]'}`}>
                    {captionsLoading ? (
                        <div className="flex items-center gap-2 text-muted">
                            <Loader2 size={16} className="animate-spin" />
                            <span className="text-sm lowercase">loading preview…</span>
                        </div>
                    ) : useRemotionPreview ? (
                        <RemotionPreview
                            videoUrl={videoUrl}
                            durationInSeconds={durationSec}
                            subtitles={subtitleConfig}
                            hook={existingHook || null}
                            seekTo={seekReq}
                            initialTime={workspace.timeRef.current}
                            onTime={workspace.setTime}
                        />
                    ) : (
                        <>
                            <video src={videoUrl} className="w-full h-full object-contain opacity-50" muted playsInline />
                            <div className={`absolute w-full px-8 text-center transition-all duration-200 pointer-events-none flex flex-col items-center justify-center
                                ${position === 'top' ? 'top-20' : ''}
                                ${position === 'middle' ? 'top-0 bottom-0' : ''}
                                ${position === 'bottom' ? 'bottom-[26%]' : ''}
                            `}>
                                <span style={fallbackPreviewStyle}>
                                    This is how your subtitles<br/>will appear on the video
                                </span>
                            </div>
                        </>
                    )}
                </div>}

                {/* Right: Controls */}
                <div className={`w-full flex flex-col ${inline ? 'md:w-96 md:shrink-0 md:h-full md:min-h-0' : 'md:w-80'}`}>
                    <div className="space-y-5 flex-1 overflow-y-auto custom-scrollbar pr-1">
                        {/* Caption presets (server-side karaoke burn) */}
                        <div>
                            <p className="eyebrow mb-2">Preset</p>
                            <div className="grid grid-cols-3 gap-1.5">
                                {CAPTION_PRESETS.map((p) => (
                                    <button
                                        key={p.id}
                                        onClick={() => applyPreset(p)}
                                        className={`px-2 py-1.5 rounded-input border text-xs transition-colors flex items-center gap-1.5 justify-center
                                            ${activePreset === p.id
                                                ? 'border-[color:var(--color-accent)] text-ink'
                                                : 'border-rule2 text-muted hover:border-[color:var(--color-accent)]'}`}
                                        title={p.label}
                                    >
                                        <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: p.highlightColor }} />
                                        {p.label}
                                    </button>
                                ))}
                            </div>
                            {style === 'karaoke' && (
                                <div className="mt-3 space-y-3 animate-fade">
                                    <div className="flex items-center justify-between">
                                        <span className="readout">UPPERCASE</span>
                                        <label className="relative inline-flex items-center cursor-pointer">
                                            <input type="checkbox" checked={uppercase} onChange={(e) => setUppercase(e.target.checked)} className="sr-only peer" />
                                            <div className="w-8 h-4 rounded-full bg-paper3 peer-checked:bg-brass transition-colors after:content-[''] after:absolute after:top-0 after:left-0 after:h-4 after:w-4 after:rounded-full after:bg-ink after:transition-all peer-checked:after:translate-x-full"></div>
                                        </label>
                                    </div>
                                    <div>
                                        <div className="flex justify-between mb-1">
                                            <span className="readout">Dim inactive words</span>
                                            <span className="readout">{Math.round(baseOpacity * 100)}%</span>
                                        </div>
                                        <input
                                            type="range"
                                            min="30"
                                            max="100"
                                            value={Math.round(baseOpacity * 100)}
                                            onChange={(e) => setBaseOpacity(parseInt(e.target.value) / 100)}
                                            className="w-full accent-[var(--color-accent)]"
                                        />
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* Position Selector */}
                        <div>
                            <p className="eyebrow mb-2">Position</p>
                            <SegmentedControl
                                options={POSITION_OPTIONS}
                                value={position}
                                onChange={setPosition}
                                size="sm"
                            />
                        </div>

                        {/* Size: text height as % of the frame height (font_size units
                            are PlayResY-288 points before the 0.85 burn factor). */}
                        <div>
                            <div className="flex items-baseline justify-between mb-2">
                                <p className="eyebrow">Size</p>
                                <span className="readout tabular-nums">{sizeToPercent(fontSize).toFixed(1)}</span>
                            </div>
                            <input
                                type="range"
                                min={4}
                                max={20}
                                step={0.5}
                                value={sizeToPercent(fontSize)}
                                onChange={(e) => setFontSize(percentToSize(Number(e.target.value)))}
                                className="w-full accent-[color:var(--color-accent)]"
                            />
                            <div className="flex justify-between readout mt-1"><span>4</span><span>20</span></div>
                        </div>

                        {style === 'karaoke' && (
                            <div className="space-y-3">
                                <div className="flex items-center justify-between">
                                    <span className="readout">One word at a time</span>
                                    <label className="relative inline-flex items-center cursor-pointer">
                                        <input type="checkbox" checked={oneWord} onChange={(e) => setOneWord(e.target.checked)} className="sr-only peer" />
                                        <div className="w-8 h-4 rounded-full bg-paper3 peer-checked:bg-brass transition-colors after:content-[''] after:absolute after:top-0 after:left-0 after:h-4 after:w-4 after:rounded-full after:bg-ink after:transition-all peer-checked:after:translate-x-full"></div>
                                    </label>
                                </div>
                                {!oneWord && (
                                    <div className="flex items-center justify-between">
                                        <span className="readout">Reveal word by word</span>
                                        <label className="relative inline-flex items-center cursor-pointer">
                                            <input type="checkbox" checked={reveal} onChange={(e) => setReveal(e.target.checked)} className="sr-only peer" />
                                            <div className="w-8 h-4 rounded-full bg-paper3 peer-checked:bg-brass transition-colors after:content-[''] after:absolute after:top-0 after:left-0 after:h-4 after:w-4 after:rounded-full after:bg-ink after:transition-all peer-checked:after:translate-x-full"></div>
                                        </label>
                                    </div>
                                )}
                            </div>
                        )}

                        {/* Animation Style (new) */}
                        <div>
                            <p className="eyebrow mb-2">Animation</p>
                            <SegmentedControl
                                options={ANIMATION_OPTIONS}
                                value={animation}
                                onChange={setAnimation}
                                columns={2}
                                size="sm"
                            />
                        </div>

                        {/* Editable Transcript (collapsible; its own column in a tab) */}
                        {useRemotionPreview && !inline && (
                            <div>
                                <button
                                    type="button"
                                    onClick={() => setShowTextEditor(!showTextEditor)}
                                    className="w-full flex items-center justify-between mb-2"
                                >
                                    <span className="eyebrow">Edit text ({captions.length} words)</span>
                                    <span className={`text-muted transition-transform ${showTextEditor ? 'rotate-180' : ''}`}>▾</span>
                                </button>
                                {showTextEditor && (
                                    <textarea
                                        ref={textAreaRef}
                                        value={editableText}
                                        onChange={(e) => handleTextEdit(e.target.value)}
                                        onSelect={followCaret}
                                        rows={5}
                                        dir="auto"
                                        className="input-field resize-none leading-relaxed animate-fade"
                                        placeholder="edit subtitle text…"
                                    />
                                )}
                            </div>
                        )}

                        {/* Typography: any installed font, real colour pickers, sliders. */}
                        <div className="space-y-3">
                            <p className="eyebrow">Font</p>
                            <FontPicker value={fontName} onChange={setFontName} needsCyrillic={needsCyrillic} />
                            <div className="flex items-center gap-2">
                                <ToggleChip on={bold} onClick={() => setBold((v) => !v)} title="bold"><b>B</b></ToggleChip>
                                <ToggleChip on={italic} onClick={() => setItalic((v) => !v)} title="italic"><i>I</i></ToggleChip>
                                <ToggleChip on={uppercase} onClick={() => setUppercase((v) => !v)} title="capital letters">AA</ToggleChip>
                            </div>
                            <SliderField label="Letter spacing" value={letterSpacing} onChange={setLetterSpacing}
                                min={-2} max={12} step={0.5} format={(v) => (v === 0 ? 'normal' : `${v > 0 ? '+' : ''}${v}`)} />
                        </div>

                        <ColorField label="Text color" value={fontColor} onChange={setFontColor}
                            presets={COLOR_PRESETS.map((c) => c.color)} />

                        <ColorField label="Highlight (spoken word)" value={highlightColor} onChange={setHighlightColor}
                            presets={HIGHLIGHT_PRESETS.map((c) => c.color)} />

                        <div className="space-y-3">
                            <ColorField label="Outline" value={borderColor} onChange={setBorderColor}
                                presets={['#000000', '#FFFFFF', '#1A1A1A']} />
                            <SliderField label="Outline width" value={borderWidth} onChange={setBorderWidth}
                                min={0} max={10} step={1} format={(v) => (v === 0 ? 'none' : v)} />
                            <SliderField label="Shadow" value={shadow} onChange={setShadow}
                                min={0} max={6} step={1} format={(v) => (v === 0 ? 'none' : v)} />
                        </div>

                        {/* Background Box */}
                        <div>
                            <div className="flex items-center justify-between mb-2">
                                <p className="eyebrow">Background</p>
                                <label className="relative inline-flex items-center cursor-pointer">
                                    <input type="checkbox" checked={bgOpacity > 0} onChange={(e) => setBgOpacity(e.target.checked ? 0.5 : 0)} className="sr-only peer" />
                                    <div className="w-8 h-4 rounded-full bg-paper3 peer-checked:bg-brass transition-colors after:content-[''] after:absolute after:top-0 after:left-0 after:h-4 after:w-4 after:rounded-full after:bg-ink after:transition-all peer-checked:after:translate-x-full"></div>
                                </label>
                            </div>
                            {bgOpacity > 0 && (
                                <div className="space-y-3 animate-fade">
                                    <div className="flex items-center gap-3">
                                        <label className="relative w-8 h-8 rounded-input border border-rule2 cursor-pointer overflow-hidden shrink-0" title="Background color">
                                            <div className="w-full h-full" style={{ backgroundColor: bgColor }} />
                                            <input type="color" value={bgColor} onChange={(e) => setBgColor(e.target.value)} className="absolute inset-0 opacity-0 cursor-pointer" />
                                        </label>
                                        <div className="flex-1">
                                            <input
                                                type="range"
                                                min="10"
                                                max="100"
                                                value={Math.round(bgOpacity * 100)}
                                                onChange={(e) => setBgOpacity(parseInt(e.target.value) / 100)}
                                                className="w-full accent-[var(--color-accent)]"
                                            />
                                            <div className="flex justify-between">
                                                <span className="readout">Transparent</span>
                                                <span className="readout">{Math.round(bgOpacity * 100)}%</span>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>

                    <div className="mt-5 shrink-0 space-y-2">
                        {(() => {
                            // Text edits must survive the server render path too
                            // (issue #69): send the edited words whenever the text
                            // differs from what the transcript produced.
                            const textEdited = originalCaptions.length > 0
                                && editableText.trim() !== originalCaptions.map((c) => c.text).join(' ').trim();
                            const styleOptions = {
                                position, fontSize, fontName, fontColor, borderColor, borderWidth, bgColor, bgOpacity,
                                // Karaoke burn (server-side ASS render)
                                style, effect, baseOpacity, uppercase, highlightColor,
                                reveal: !oneWord && reveal, shadow, maxChars, maxDuration,
                                bold, italic, letterSpacing,
                                // Remotion data
                                remotion: useRemotionPreview ? subtitleConfig : null,
                                captions: textEdited ? captions : null,
                                // Text back to the transcript: drop the clip's saved edits.
                                resetWords: originalCaptions.length > 0 && !textEdited,
                            };
                            const bulkRunning = bulkProgress?.running;
                            return (
                                <>
                                    <div className="flex gap-2">
                                        {shell ? (dirty && <button onClick={() => { if (baseline.current) { const parsed = JSON.parse(baseline.current); setEditableText(parsed.text); setCaptions(alignEditedWords(originalCaptions, parsed.text)); restoreStyle(parsed.style); } }} className="btn-quiet btn-sm">revert</button>) : <button onClick={onClose} className="btn-ghost">cancel</button>}
                                        <BusyButton
                                            onClick={() => applyThisClip(styleOptions)}
                                            busy={isProcessing && !bulkRunning}
                                            disabled={applyPending || (isProcessing && bulkRunning)}
                                            label="apply subtitles"
                                            title={applyPending ? 'a subtitle render is already running for this clip' : undefined}
                                            className="btn-primary flex-1"
                                        />
                                    </div>
                                    {frameProgress && <p className="readout normal-case">preparing exact captions… {frameProgress.done}/{frameProgress.total || '…'}</p>}
                                    {onApplyAll && bulkCount > 1 && (
                                        <BusyButton
                                            onClick={() => onApplyAll({ ...styleOptions, captions: null })}
                                            busy={!!bulkRunning}
                                            progress={bulkRunning && bulkProgress?.total ? bulkProgress.current / bulkProgress.total : undefined}
                                            busyLabel={`applying to clip ${bulkProgress?.current || 0} of ${bulkProgress?.total || bulkCount}…`}
                                            label={`apply this style to all ${bulkCount} clips`}
                                            disabled={isProcessing && !bulkRunning}
                                            className="btn-ghost w-full"
                                        />
                                    )}
                                    {onApplyAll && bulkCount > 1 && (
                                        <p className="readout normal-case">Also the default for new projects.</p>
                                    )}
                                    {/* Clips ship captioned by default, so the way
                                        out has to be here — otherwise a user who
                                        doesn't want captions is stuck with them. */}
                                    {onRemove && (
                                        <button
                                            onClick={() => { clearDraft(); onRemove(); }}
                                            disabled={isProcessing}
                                            className="btn-danger btn-sm disabled:opacity-50"
                                        >
                                            remove captions from this clip
                                        </button>
                                    )}
                                </>
                            );
                        })()}
                    </div>
                </div>

                {/* The caption text, in a workspace tab: all the width that is left. */}
                {inline && useRemotionPreview && (
                    <div className="w-full md:flex-1 md:min-w-[280px] flex flex-col md:h-full md:min-h-0">
                        <div className="flex items-baseline justify-between mb-2 shrink-0">
                            <span className="eyebrow">Caption text</span>
                            <span className="readout normal-case">{captions.length} words</span>
                        </div>
                        <textarea
                            ref={textAreaRef}
                            value={editableText}
                            onChange={(e) => handleTextEdit(e.target.value)}
                            onSelect={followCaret}
                            dir="auto"
                            spellCheck
                            className="input-field resize-none leading-relaxed text-[15px] flex-1 min-h-[240px]"
                            placeholder="edit subtitle text…"
                        />
                        <p className="text-[11px] text-muted mt-2 shrink-0 leading-snug">
                            Fix words here; timing follows the spoken audio. Apply renders the clip with this text.
                        </p>
                    </div>
                )}
            </div>
        </Modal>
    );
}
