import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useWorkspace, useWorkspaceDirty, useWorkspaceTimelineDock } from '../lib/workspace';
import { useClipDraft } from '../lib/clipDraft';
import BusyButton from './BusyButton';
// The Remotion player is the heaviest part of the bundle: load it when this
// editor first opens, not with the app.
const RemotionPreviewLazy = React.lazy(() => import('./RemotionPreview'));
function RemotionPreview(props) {
    return <React.Suspense fallback={<div className="w-full h-full bg-black" />}><RemotionPreviewLazy {...props} /></React.Suspense>;
}
import Modal from './ui/Modal';
import SegmentedControl from './ui/SegmentedControl';
import { FontPicker } from './TypographyControls';

const ENTRANCE_OPTIONS = [
    { value: 'spring', label: 'Bounce' },
    { value: 'fade', label: 'Fade' },
    { value: 'slide-up', label: 'Slide Up' },
    { value: 'none', label: 'None' },
];

// Must mirror hooks.py HOOK_STYLES.
const HOOK_STYLES = [
    { value: 'pill', label: 'Pills', box: 'rgba(255,255,255,0.98)', text: '#000', sans: true },
    { value: 'classic', label: 'Classic', box: 'rgba(255,255,255,0.94)', text: '#000' },
    { value: 'dark', label: 'Dark', box: 'rgba(18,18,20,0.92)', text: '#fff' },
    { value: 'yellow', label: 'Yellow', box: 'rgba(255,214,0,0.96)', text: '#000' },
    { value: 'red', label: 'Red', box: 'rgba(220,38,38,0.96)', text: '#fff' },
    { value: 'outline', label: 'Outline', box: 'transparent', text: '#fff', outline: true },
    { value: 'outline_yellow', label: 'Outline+', box: 'transparent', text: '#FFD600', outline: true },
];

// Bundled faces (hooks.py HOOK_FONTS, /fonts/*.ttf); any installed family
// comes from the same picker as the caption editor.
const FONT_OPTIONS = [
    { value: 'montserrat', label: 'Montserrat' },
    { value: 'anton', label: 'Anton' },
    { value: 'serif', label: 'Serif' },
];
const FONT_CSS = {
    montserrat: { fontFamily: "'Montserrat-ExtraBold', 'Montserrat', sans-serif", fontWeight: 800 },
    anton: { fontFamily: "'Anton-Regular', Impact, sans-serif", fontWeight: 400 },
    serif: { fontFamily: "'Noto Serif', Georgia, serif", fontWeight: 700 },
};
const fontCss = (f) => FONT_CSS[f] || { fontFamily: `"${f}", sans-serif`, fontWeight: 700 };
// The style's own typeface when none is picked (what hooks.py renders).
// Montserrat for every style unless another face is picked (hooks.py agrees).
const styleFont = () => 'montserrat';

// auto: the server keeps the hook off the speaker's face and the captions
// (hook_placement.py). The preview cannot see faces and draws it at the top.
const POSITION_OPTIONS = [
    { value: 'auto', label: 'auto' },
    { value: 'top', label: 'top' },
    { value: 'center', label: 'center' },
    { value: 'bottom', label: 'bottom' },
    { value: 'custom', label: 'custom' },
];

const SIZE_OPTIONS = [
    { value: 'S', label: 'Small' },
    { value: 'M', label: 'Medium' },
    { value: 'L', label: 'Large' },
];

// Last-used hook settings, restored on the next open (style always reset to
// classic otherwise, which users read as the picker being broken).
function loadHookPrefs() {
    try { return JSON.parse(localStorage.getItem('os_hook_prefs')) || {}; } catch { return {}; }
}

// The platform's own UI, as the overlay shades it (hook_placement.py holds
// the same limits for "auto").
const SAFE_TOP = 0.15;
const SAFE_BOTTOM = 0.75;
// "auto" also keeps clear of the button rail on the right.
const AUTO_MAX_WIDTH = 0.76;
const TOP_OF = { top: 0.2, center: 0.45, bottom: 0.6 };

const LEGACY_SIZES = { S: 0.8, M: 1.0, L: 1.3 };
function hookFormState(saved, text, prefs) {
    const size = saved ? saved.scale : prefs.size;
    return {
        text: saved?.text || text || 'POV: You are using the viral hook feature',
        position: (saved ? saved.position : prefs.pos) || 'auto',
        y: (saved ? saved.y : prefs.y) ?? 0.3,
        size: typeof size === 'number' ? size : (LEGACY_SIZES[size] ?? 1.0),
        style: (saved ? saved.style : prefs.style) || 'pill',
        font: (saved ? saved.font : prefs.font) || null,
        entranceAnimation: prefs.entranceAnimation || 'spring',
        displayDuration: saved?.duration_seconds || 5,
    };
}
// The height only counts when it is the user's own ("custom").
const formKey = (f) => JSON.stringify({ ...f, y: f.position === 'custom' ? f.y : null });

export default function HookModal({ inline = false, shell = false, onHookOverlay, isOpen, onClose, onGenerate, onApplyAll, bulkCount = 0, bulkProgress, onRemove, isProcessing, applyPending = false, videoUrl, initialText, durationInSeconds, existingSubtitles, hasCaptions, serverRender, burnedHook, savedHook = null }) {
    const workspace = useWorkspace();
    const timelineDock = useWorkspaceTimelineDock();
    const { setPart, releasePart, resetKey } = useClipDraft();
    // Opens on the hook burned into this clip; a clip without one opens on
    // the last used look.
    const [initial, setInitial] = useState(() => hookFormState(savedHook, initialText, loadHookPrefs()));
    const [text, setText] = useState(initial.text);
    // Stored as `pos`, not `position`: before 'auto' existed every save wrote
    // 'top' whether or not the user ever touched the control.
    const [position, setPosition] = useState(initial.position);
    const [y, setY] = useState(initial.y);
    const previewRef = useRef(null);
    const dragY = (event) => {
        const bounds = previewRef.current?.getBoundingClientRect();
        if (!bounds) return;
        const boxHeight = Math.min(0.24, 0.07 * size);
        setPosition('custom');
        setY(Math.max(0, Math.min(1 - boxHeight, (event.clientY - bounds.top) / bounds.height - boxHeight / 2)));
    };
    const snapY = () => {
        const boxHeight = Math.min(0.24, 0.07 * size);
        const topEdge = SAFE_TOP;
        const bottomEdge = SAFE_BOTTOM - boxHeight;
        setY((current) => Math.abs(current - topEdge) <= 0.03 ? topEdge
            : Math.abs(current - bottomEdge) <= 0.03 ? bottomEdge : current);
    };
    // Size multiplier (1 = the style's default); old prefs stored S/M/L.
    const [size, setSize] = useState(initial.size);
    const [style, setStyle] = useState(initial.style);
    // null = follow the style's own typeface.
    const [font, setFont] = useState(initial.font);
    const effectiveFont = font || styleFont(style);
    const [entranceAnimation, setEntranceAnimation] = useState(initial.entranceAnimation);
    const [displayDuration, setDisplayDuration] = useState(initial.displayDuration);
    const [timelineTime, setTimelineTime] = useState(workspace.time);
    const wsSubscribe = workspace.subscribe;
    useEffect(() => (shell ? wsSubscribe(setTimelineTime) : undefined), [shell, wsSubscribe]);

    const form = { text, position, y, size, style, font, entranceAnimation, displayDuration };
    const dirty = formKey(form) !== formKey(initial);
    // "auto": where the server put it; a hook placed before the limits above
    // existed is shown where a new render would move it once edited.
    const savedAutoY = savedHook?.position === 'auto' && typeof savedHook.y === 'number' ? savedHook.y : TOP_OF.top;
    const autoY = dirty ? Math.max(SAFE_TOP, savedAutoY) : savedAutoY;
    const revert = (v) => {
        setText(v.text); setPosition(v.position); setY(v.y); setSize(v.size); setStyle(v.style);
        setFont(v.font); setEntranceAnimation(v.entranceAnimation); setDisplayDuration(v.displayDuration);
    };
    // Discarded from the workspace: this editor stays mounted between tabs.
    const lastReset = useRef(resetKey);
    useEffect(() => {
        if (lastReset.current === resetKey) return;
        lastReset.current = resetKey;
        revert(initial);
    }, [resetKey, initial]);

    // Build hook config for Remotion preview
    const hookConfig = {
        text: text || 'enter your text…',
        position,
        y: position === 'auto' ? autoY : y,
        size,
        style,
        font: effectiveFont,
        maxWidth: position === 'auto' ? (dirty ? AUTO_MAX_WIDTH : savedHook?.max_width) : undefined,
        entranceAnimation,
        displayDurationSec: displayDuration,
    };
    useWorkspaceDirty(shell && isOpen && dirty && !applyPending);
    useEffect(() => (inline && isOpen ? () => releasePart('hook') : undefined), [inline, isOpen, releasePart]);
    React.useEffect(() => { if (inline && isOpen) setPart('hook', hookConfig); }, [inline, isOpen, setPart, text, position, y, autoY, size, style, effectiveFont, entranceAnimation, displayDuration]);
    React.useEffect(() => {
        if (!inline || !shell || !isOpen || position !== 'custom' || !onHookOverlay) return undefined;
        onHookOverlay(<div ref={previewRef} className="absolute inset-0 z-20 pointer-events-none">
            <div className="absolute inset-x-0 top-0 h-[15%] bg-red-500/20"><span className="text-[9px] text-white/80">YouTube UI</span></div>
            <div className="absolute inset-x-0 bottom-0 h-[25%] bg-red-500/20"><span className="text-[9px] text-white/80">YouTube UI</span></div>
            <div className="absolute right-0 top-0 h-[75%] w-[12%] bg-red-500/20" />
            <div className="absolute left-0 right-[12%] border border-dashed border-white/80 bg-black/10 cursor-grab active:cursor-grabbing touch-none pointer-events-auto"
                style={{ top: `${y * 100}%`, height: `${Math.min(24, 7 * size)}%` }}
                onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); dragY(e); }} onPointerMove={(e) => { if (e.buttons) dragY(e); }} onPointerUp={snapY} title="drag the hook up or down; corner handle resizes">
                <span onPointerDown={(e) => { e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); }} onPointerMove={(e) => { if (e.buttons) { const r = previewRef.current?.getBoundingClientRect(); if (r) setSize(Math.max(0.5, Math.min(2, 0.5 + ((e.clientX - r.left) / r.width) * 1.5))); } }} className="absolute -right-2 -bottom-2 w-4 h-4 rounded-full bg-white border-2 border-black cursor-ew-resize" />
            </div>
        </div>);
        return () => onHookOverlay(null);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- dragY/snapY only read size, which is a dep
    }, [inline, shell, isOpen, position, y, size, onHookOverlay]);

    if (!isOpen) return null;

    const useRemotionPreview = !!videoUrl;

    // Fallback preview logic (same as original)
    const getPositionClass = () => {
        switch (position) {
            case 'center': return 'items-center justify-center';
            case 'bottom': return 'items-center justify-end pb-[20%]';
            case 'top': default: return 'items-center justify-start pt-[20%]';
        }
    };

    const getSizeStyle = () => ({ fontSize: `${Math.round(18 * size)}px`, maxWidth: '95%' });

    const pillFontFace = "@font-face{font-family:'Montserrat-ExtraBold';src:url('/fonts/Montserrat-ExtraBold.ttf') format('truetype');font-weight:800;}"
        + "@font-face{font-family:'Anton-Regular';src:url('/fonts/Anton-Regular.ttf') format('truetype');font-weight:400;}";

    const hookTimeline = shell && timelineDock && <div className="px-3 py-2">
        <div className="relative h-10 rounded-input border border-rule2 bg-paper2 overflow-hidden touch-none cursor-pointer"
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); const rect = e.currentTarget.getBoundingClientRect(); workspace.setTime(((e.clientX - rect.left) / rect.width) * (durationInSeconds || 1)); }}
            onPointerMove={(e) => { if (!e.buttons) return; const rect = e.currentTarget.getBoundingClientRect(); workspace.setTime(((e.clientX - rect.left) / rect.width) * (durationInSeconds || 1)); }}>
            <div className="absolute inset-y-1 left-0 rounded-sm bg-brass/35 border border-brass/70" style={{ width: `${durationInSeconds ? Math.min(100, displayDuration / durationInSeconds * 100) : 100}%` }} />
            <div className="absolute inset-y-0 w-px bg-ink shadow-[0_0_4px_rgba(0,0,0,0.8)]" style={{ left: `${Math.min(100, (timelineTime / (durationInSeconds || 1)) * 100)}%` }} />
            <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[10px] text-ink2 pointer-events-none">hook</span>
        </div>
    </div>;

    return (
        <Modal inline={inline} isOpen={isOpen} onClose={onClose} size="lg" eyebrow="EDITOR · HOOK" title="edit hook">
            {hookTimeline && createPortal(hookTimeline, timelineDock)}
            <style>{pillFontFace}</style>
            {/* Inline (workspace tab): preview | text, style, font | placement,
                timing, actions, all at full height so nothing scrolls. */}
            <div className={`flex flex-col md:flex-row gap-6 ${inline ? 'md:h-full md:min-h-0' : ''}`}>
                {/* Left: Preview */}
                {!shell && <div ref={previewRef} className={`w-full max-w-[300px] mx-auto md:mx-0 shrink-0 flex flex-col items-center justify-center bg-black rounded-card border border-rule overflow-hidden relative aspect-[9/16] ${inline ? 'md:h-full md:min-h-0 md:w-auto md:max-w-[38%]' : 'md:w-[300px] self-start'}`}>
                    {useRemotionPreview ? (
                        <RemotionPreview
                            videoUrl={videoUrl}
                            durationInSeconds={durationInSeconds || 30}
                            hook={hookConfig}
                            subtitles={existingSubtitles || null}
                            initialTime={workspace.timeRef.current}
                            onTime={workspace.setTime}
                        />
                    ) : (
                        <>
                            <video src={videoUrl} className="w-full h-full object-contain opacity-50" muted playsInline />
                            <div className={`absolute w-full px-8 text-center transition-all duration-200 pointer-events-none flex flex-col h-full ${getPositionClass()}`}>
                                <div
                                    className="text-black font-bold px-3 py-2 rounded-xl shadow-2xl text-center whitespace-pre-wrap transition-all duration-200"
                                    style={{
                                        ...getSizeStyle(),
                                        backgroundColor: 'rgba(255, 255, 255, 0.82)',
                                        ...fontCss(effectiveFont),
                                        boxShadow: '0 4px 15px rgba(0,0,0,0.5)',
                                        paddingTop: '10px',
                                        paddingBottom: '10px',
                                        paddingLeft: '12px',
                                        paddingRight: '12px'
                                    }}
                                >
                                    {text || 'enter your text…'}
                                </div>
                            </div>
                        </>
                    )}
                    {position === 'custom' && <>
                        <div className="absolute inset-x-0 top-0 h-[15%] bg-red-500/20 pointer-events-none"><span className="text-[9px] text-white/80">YouTube UI</span></div>
                        <div className="absolute inset-x-0 bottom-0 h-[25%] bg-red-500/20 pointer-events-none"><span className="text-[9px] text-white/80">YouTube UI</span></div>
                        <div className="absolute right-0 top-0 h-[75%] w-[12%] bg-red-500/20 pointer-events-none" />
                        <div className="absolute left-0 right-[12%] h-[12%] border border-dashed border-white/80 bg-black/10 cursor-grab active:cursor-grabbing touch-none"
                            style={{ top: `${y * 100}%` }}
                            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); dragY(e); }}
                            onPointerMove={(e) => { if (e.buttons) dragY(e); }}
                            title="drag hook; hold alt to enter the YouTube UI zones" />
                    </>}
                </div>}

                {/* Middle: what the hook says and how it looks */}
                <div className={`w-full flex flex-col space-y-5 ${inline ? 'md:flex-1 md:min-w-[280px] md:h-full md:min-h-0 md:overflow-y-auto custom-scrollbar md:pr-1' : 'md:w-80'}`}>
                        {/* Text Input */}
                        <div>
                            <p className="eyebrow mb-2">Text</p>
                            <textarea
                                value={text}
                                onChange={(e) => setText(e.target.value)}
                                rows={inline ? 3 : 4}
                                className="input-field resize-none"
                                placeholder="enter text that will stop the scroll…"
                            />
                        </div>

                        {/* Style (new) */}
                        <div>
                            <p className="eyebrow mb-2">Style</p>
                            <div className={`grid gap-1.5 ${inline ? 'grid-cols-4' : 'grid-cols-3'}`}>
                                {HOOK_STYLES.map((s) => (
                                    <button
                                        key={s.value}
                                        onClick={() => setStyle(s.value)}
                                        className={`px-1 py-2 rounded-input border text-xs transition-colors
                                            ${style === s.value ? 'border-[color:var(--color-accent)]' : 'border-rule2 hover:border-[color:var(--color-accent)]'}`}
                                        title={s.label}
                                    >
                                        {s.value === 'pill' ? (
                                            <span className="flex flex-col items-center gap-0.5 py-0.5" style={fontCss(font || styleFont(s.value))}>
                                                <span className="rounded-md px-1.5 text-[13px] leading-5 bg-white text-black">Aa Bb</span>
                                                <span className="rounded-md px-1.5 text-[13px] leading-5 bg-white text-black">Cc</span>
                                            </span>
                                        ) : (
                                            <span
                                                className="block rounded-md px-1 py-1.5 text-[15px] leading-5"
                                                style={{
                                                    ...fontCss(font || styleFont(s.value)),
                                                    backgroundColor: s.box,
                                                    color: s.text,
                                                    textShadow: s.outline ? '-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000' : 'none',
                                                }}
                                            >Aa</span>
                                        )}
                                        <span className="block mt-1 text-muted">{s.label}</span>
                                    </button>
                                ))}
                            </div>
                        </div>

                        {/* Typeface */}
                        <div>
                            <p className="eyebrow mb-2">Font</p>
                            <FontPicker value={FONT_CSS[effectiveFont] ? '' : effectiveFont} onChange={setFont}
                                needsCyrillic={/[Ѐ-ӿ]/.test(text)} />
                            <p className="readout normal-case mt-2 mb-1.5">or bundled</p>
                            <div className="grid grid-cols-3 gap-1.5">
                                {FONT_OPTIONS.map((f) => (
                                    <button
                                        key={f.value}
                                        onClick={() => setFont(f.value)}
                                        className={`px-1 py-2 rounded-input border text-[15px] text-ink transition-colors
                                            ${effectiveFont === f.value ? 'border-[color:var(--color-accent)]' : 'border-rule2 hover:border-[color:var(--color-accent)]'}`}
                                        style={FONT_CSS[f.value]}
                                    >
                                        {f.label}
                                    </button>
                                ))}
                            </div>
                        </div>
                </div>

                {/* Right: placement, timing, actions */}
                <div className={`w-full flex flex-col ${inline ? 'md:w-80 md:shrink-0 md:h-full md:min-h-0' : 'md:w-80'}`}>
                    <div className="space-y-5 flex-1 overflow-y-auto custom-scrollbar pr-1">
                        {/* Position Control */}
                        <div>
                            <p className="eyebrow mb-2">Position</p>
                            <SegmentedControl
                                options={POSITION_OPTIONS}
                                value={position}
                                onChange={(next) => {
                                    if (next === 'custom' && position !== 'custom') setY(Math.max(SAFE_TOP, position === 'auto' ? autoY : TOP_OF[position]));
                                    setPosition(next);
                                }}
                                size="sm"
                            />
                            {position === 'auto' && (
                                <p className="text-[11px] text-muted mt-1.5 leading-relaxed">
                                    Placed clear of the app's buttons and the captions, and
                                    off faces where it can. A new spot is picked when you apply.
                                </p>
                            )}
                            {position === 'bottom' && hasCaptions && (
                                <p className="text-[11px] text-warn mt-1.5 leading-relaxed">
                                    This clip has captions near the bottom — the hook may
                                    overlap them (and TikTok's UI). Top is the safe zone.
                                </p>
                            )}
                        </div>

                        {/* Size Control */}
                        <div>
                            <div className="flex items-baseline justify-between mb-2">
                                <p className="eyebrow">Size</p>
                                <span className="readout tabular-nums">{Math.round(size * 100)}%</span>
                            </div>
                            <input
                                type="range"
                                min={0.5}
                                max={2}
                                step={0.05}
                                value={size}
                                onChange={(e) => setSize(Number(e.target.value))}
                                className="w-full accent-[color:var(--color-accent)]"
                            />
                            <div className="flex justify-between readout mt-1"><span>50%</span><span>200%</span></div>
                        </div>

                        {/* Entrance Animation (new) */}
                        {!serverRender && (
                        <div>
                            <p className="eyebrow mb-2">Entrance</p>
                            <SegmentedControl
                                options={ENTRANCE_OPTIONS}
                                value={entranceAnimation}
                                onChange={setEntranceAnimation}
                                columns={2}
                                size="sm"
                            />
                        </div>
                        )}

                        {/* Display Duration (new) */}
                        <div>
                            <div className="flex items-center justify-between mb-2">
                                <p className="eyebrow">Duration</p>
                                <span className="readout">{displayDuration}S</span>
                            </div>
                            <input
                                type="range"
                                min="2"
                                max="15"
                                value={displayDuration}
                                onChange={(e) => setDisplayDuration(parseInt(e.target.value))}
                                className="w-full accent-[var(--color-accent)]"
                            />
                            <div className="flex justify-between">
                                <span className="readout">2S</span>
                                <span className="readout">15S</span>
                            </div>
                        </div>

                        {burnedHook && (
                            <div className="p-3 border border-rule rounded-input text-xs text-muted space-y-2">
                                <p>
                                    This clip has a hook burned in ("{burnedHook}").
                                    Generating replaces it with the new one.
                                </p>
                                {onRemove && (
                                    <button
                                        onClick={onRemove}
                                        disabled={isProcessing}
                                        className="btn-danger btn-sm"
                                    >
                                        remove hook from clip
                                    </button>
                                )}
                            </div>
                        )}

                        <div className="p-3 border border-rule rounded-input text-xs text-muted">
                            Tip: keep it short and punchy. Using "POV:" or specific questions works best for retention.
                        </div>
                    </div>

                    <div className="flex gap-2 mt-5 shrink-0">
                        {shell ? (dirty && <button onClick={() => revert(initial)} className="btn-quiet btn-sm">revert</button>) : <button onClick={onClose} className="btn-ghost">cancel</button>}
                        <BusyButton
                            onClick={() => {
                                try {
                                    localStorage.setItem('os_hook_prefs', JSON.stringify({
                                        style, font, pos: position, y, size, entranceAnimation,
                                    }));
                                } catch { /* ignore */ }
                                const applied = form;
                                void Promise.resolve(onGenerate({
                                    text, position, y: position === 'custom' ? y : undefined, size, style, font: effectiveFont,
                                    // Remotion data
                                    remotion: hookConfig,
                                })).then((ok) => { if (ok) setInitial(applied); });
                            }}
                            busy={isProcessing}
                            disabled={applyPending || !text.trim()}
                            label="apply hook"
                            title={applyPending ? 'a hook render is already running for this clip' : undefined}
                            className="btn-primary flex-1"
                        />
                    </div>
                    {onApplyAll && bulkCount > 1 && (() => {
                        const running = !!bulkProgress?.running;
                        const finished = !running && bulkProgress?.total > 0 && bulkProgress.current === bulkProgress.total;
                        return (
                            <div className="mt-2 shrink-0">
                                <BusyButton
                                    type="button"
                                    onClick={() => {
                                        try {
                                            localStorage.setItem('os_hook_prefs', JSON.stringify({
                                                style, font, pos: position, y, size, entranceAnimation,
                                            }));
                                        } catch { /* ignore */ }
                                        onApplyAll({ position, y: position === 'custom' ? y : undefined, size, style, font: effectiveFont, remotion: hookConfig });
                                    }}
                                    busy={running}
                                    progress={running && bulkProgress?.total ? bulkProgress.current / bulkProgress.total : undefined}
                                    busyLabel={`applying to clip ${bulkProgress?.current || 0} of ${bulkProgress?.total || bulkCount}…`}
                                    label={`apply this style to all ${bulkCount} clips`}
                                    disabled={isProcessing && !running}
                                    className="btn-ghost w-full"
                                    title="Each clip keeps its own hook text; this look also becomes the default for new projects."
                                />
                                {finished && bulkProgress.errors > 0 && (
                                    <p className="text-xs text-danger mt-1">{bulkProgress.errors} clip(s) failed.</p>
                                )}
                                <p className="readout normal-case mt-1.5">
                                    Keeps each clip's own text. Also the default for new projects.
                                </p>
                            </div>
                        );
                    })()}
                </div>
            </div>
        </Modal>
    );
}
