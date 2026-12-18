import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { apiJson } from './api';
import { captionConfig, mergeStyles, savedHookConfig } from './captionConfig';

const DraftContext = createContext(null);
const noop = () => {};
const EMPTY = { data: {}, dirty: {}, setPart: noop, releasePart: noop, resetKey: 0, loadError: null };

// Captions and hook: the player shows what is burned into the clip, and what
// their editor holds while it is open (setPart .. releasePart).
const LIVE_PARTS = ['subtitles', 'hook'];

/** savedHook: the clip's auto_hook. version: the clip's current file, reloads
 *  the captions after a render. resetKey: bumped when edits are discarded. */
export function ClipDraftProvider({ jobId, clipIndex, savedHook = null, version = '', resetKey = 0, children }) {
    const [data, setData] = useState({ segments: [], cuts: [], overrides: {}, effects: null, sourceUrl: null, geometry: null, duration: 0, words: [] });
    const [dirty, setDirty] = useState({});
    const [live, setLive] = useState({});
    const [savedSubtitles, setSavedSubtitles] = useState(null);
    const [loadError, setLoadError] = useState(null);
    const prevKeyRef = useRef(`${jobId}:${clipIndex}`);
    useEffect(() => {
        let alive = true;
        const key = `${jobId}:${clipIndex}`;
        if (prevKeyRef.current !== key) {
            prevKeyRef.current = key;
            setDirty({});
        }
        setLoadError(null);
        let firstError = null;
        const captureError = (err) => {
            if (!firstError) firstError = err?.detail || err?.message || 'could not load clip draft';
            return null;
        };
        Promise.all([
            apiJson(`/api/clip/${jobId}/${clipIndex}/edl`).catch(captureError),
            apiJson(`/api/clip/${jobId}/${clipIndex}/scenes`).catch(captureError),
        ]).then(([edl, scenes]) => {
            if (!alive) return;
            if (firstError) setLoadError(firstError);
            const segs = edl?.segments || [];
            const duration = edl?.duration || segs.reduce((n, s) => n + (s.end - s.start), 0) || scenes?.duration || 0;
            // The editors push their own loaded state with setPart; the fetch
            // fills the draft for tabs whose editor is not mounted.
            setData((v) => ({ ...v, segments: segs, sourceUrl: edl?.source?.url || null, words: edl?.words || [], duration,
                cuts: scenes?.saved_cuts || scenes?.auto_cuts || [], overrides: scenes?.saved_overrides || {},
                geometry: scenes ? { cropWidthFraction: scenes.crop_width_fraction, splitBox: scenes.split_box, sourceWidth: scenes.source_width, sourceHeight: scenes.source_height, scenes: scenes.scenes } : null }));
        });
        return () => { alive = false; };
    }, [jobId, clipIndex, resetKey]);
    useEffect(() => { setSavedSubtitles(null); }, [jobId, clipIndex]);
    useEffect(() => {
        let alive = true;
        Promise.all([
            apiJson(`/api/clip/${jobId}/${clipIndex}/transcript`).catch(() => null),
            apiJson('/api/settings').catch(() => null),
        ]).then(([t, settings]) => {
            if (!alive) return;
            // A clip whose captions were removed has no subtitled_ file.
            const burned = /(^|[_/])subtitled_/.test(version);
            const words = t?.editedCaptions || t?.captions;
            setSavedSubtitles(burned && words?.length
                ? captionConfig(words, mergeStyles(settings?.subtitle_defaults, t.captionStyle)) : null);
        });
        return () => { alive = false; };
    }, [jobId, clipIndex, version]);
    const setPart = useCallback((part, value) => {
        if (LIVE_PARTS.includes(part)) { setLive((v) => ({ ...v, [part]: value })); return; }
        setData((v) => ({ ...v, [part]: value }));
        setDirty((v) => ({ ...v, [part]: true }));
    }, []);
    const releasePart = useCallback((part) => {
        setLive((v) => Object.fromEntries(Object.entries(v).filter(([k]) => k !== part)));
    }, []);
    const shown = useMemo(() => ({
        ...data,
        subtitles: 'subtitles' in live ? live.subtitles : savedSubtitles,
        hook: 'hook' in live ? live.hook : savedHookConfig(savedHook, data.duration),
    }), [data, live, savedSubtitles, savedHook]);
    const value = useMemo(() => ({ data: shown, dirty, setPart, releasePart, resetKey, loadError }), [shown, dirty, setPart, releasePart, resetKey, loadError]);
    return <DraftContext.Provider value={value}>{children}</DraftContext.Provider>;
}

// Tools outside the editor shell keep their existing standalone behavior.
// eslint-disable-next-line react-refresh/only-export-components -- hook shares its provider context
export function useClipDraft() { return useContext(DraftContext) || EMPTY; }
