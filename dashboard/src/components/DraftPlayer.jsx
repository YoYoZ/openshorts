import React, { useEffect, useMemo, useRef } from 'react';
import { Player } from '@remotion/player';
import { ClipDraft } from '../remotion/compositions/ClipDraft';
import { useClipDraft } from '../lib/clipDraft';
import { useWorkspace } from '../lib/workspace';
import { diag, reportDiag } from '../lib/draftDiag';

export default function DraftPlayer({ overlay }) {
    const { data } = useClipDraft();
    const { timeRef, setTime, subscribe } = useWorkspace();
    const ref = useRef(null);
    const seeded = useRef(false);
    const fps = 30;
    // The segments are the live edit (Trim pushes them as you change them);
    // data.duration is the length of the last render and goes stale.
    const segTotal = data.segments.reduce((n, s) => n + s.end - s.start, 0);
    const duration = Math.max(1, segTotal || data.duration);
    const frames = Math.max(1, Math.floor(duration * fps));
    const inputProps = useMemo(() => ({ ...data, durationInFrames: frames, fps }), [data, frames]);
    const boxRef = useRef(null);
    // Diagnostics (lib/draftDiag): what the draft is showing, and a watchdog that
    // reports when the picture stays black for 2 s.
    useEffect(() => {
        diag('draft', { src: String(data.sourceUrl || '').slice(-60), segs: data.segments.map((s) => [s.start, s.end]), frames,
            modes: Object.values(data.overrides || {}).map((v) => (v && typeof v === 'object' ? v.mode || (v.top ? 'split' : '?') : typeof v)).join(',') });
    }, [data, frames]);
    useEffect(() => {
        const p = ref.current;
        if (!p) return undefined;
        const on = (name) => () => diag(name, { f: p.getCurrentFrame() });
        const evs = ['play', 'pause', 'ended', 'seeked'].map((n) => [n, on(n)]);
        const onErr = (e) => { diag('player-error', { message: String(e?.detail?.error?.message || '').slice(0, 300) }); reportDiag('player-error', { message: String(e?.detail?.error?.message || '') }); };
        evs.forEach(([n, h]) => p.addEventListener(n, h));
        p.addEventListener('error', onErr);
        const probe = document.createElement('canvas'); probe.width = 16; probe.height = 9;
        const ctx = probe.getContext('2d', { willReadFrequently: true });
        let blackTicks = 0;
        const timer = setInterval(() => {
            const box = boxRef.current;
            if (!box || !data.segments.length) return;
            const canvases = [...box.querySelectorAll('canvas')].filter((c) => c.width > 32);
            const videos = box.querySelectorAll('video').length;
            let max = 0;
            try {
                // Each layer separately: a segment warming up underneath is
                // allowed to be blank; black means every layer is black.
                const layers = [...canvases, ...box.querySelectorAll('video')];
                for (const c of layers) {
                    ctx.clearRect(0, 0, 16, 9);
                    try { ctx.drawImage(c, 0, 0, 16, 9); } catch { continue; }
                    const d = ctx.getImageData(0, 0, 16, 9).data;
                    for (let i = 0; i < d.length; i += 4) max = Math.max(max, d[i], d[i + 1], d[i + 2]);
                }
            } catch { return; }
            blackTicks = max < 8 ? blackTicks + 1 : 0;
            if (blackTicks === 4) reportDiag('black', { frame: p.getCurrentFrame(), playing: p.isPlaying(), canvases: canvases.length, videos, frames });
        }, 500);
        return () => { clearInterval(timer); evs.forEach(([n, h]) => p.removeEventListener(n, h)); p.removeEventListener('error', onErr); };
    }, [data.segments.length, frames]);
    useEffect(() => subscribe((time) => { const p = ref.current; if (p && Math.abs(p.getCurrentFrame() / fps - time) > .12) p.seekTo(Math.round(time * fps)); }), [subscribe]);
    useEffect(() => {
        const p = ref.current;
        if (!p) return undefined;
        const onFrame = (e) => { if (seeded.current) setTime(e.detail.frame / fps); };
        p.addEventListener('frameupdate', onFrame);
        if (!seeded.current) { p.seekTo(Math.min(frames - 1, Math.round(timeRef.current * fps))); seeded.current = true; }
        return () => p.removeEventListener('frameupdate', onFrame);
    }, [frames, setTime, timeRef]);
    return <div ref={boxRef} className="relative w-full h-full max-h-full max-w-full mx-auto bg-black rounded-card overflow-hidden"><Player ref={ref} component={ClipDraft} inputProps={inputProps} durationInFrames={frames} fps={fps} compositionWidth={1080} compositionHeight={1920} controls loop={false} style={{ width: '100%', height: '100%' }} />{overlay}</div>;
}
