import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { apiJson } from './api';

const DraftContext = createContext(null);
const noop = () => {};
const EMPTY = { data: {}, dirty: {}, setPart: noop, loadError: null };

export function ClipDraftProvider({ jobId, clipIndex, children }) {
    const [data, setData] = useState({ segments: [], cuts: [], overrides: {}, subtitles: null, hook: null, effects: null, sourceUrl: null, geometry: null, duration: 0, words: [] });
    const [dirty, setDirty] = useState({});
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
    }, [jobId, clipIndex]);
    const setPart = useCallback((part, value) => {
        setData((v) => ({ ...v, [part]: value }));
        setDirty((v) => ({ ...v, [part]: true }));
    }, []);
    const value = useMemo(() => ({ data, dirty, setPart, loadError }), [data, dirty, setPart, loadError]);
    return <DraftContext.Provider value={value}>{children}</DraftContext.Provider>;
}

// Tools outside the editor shell keep their existing standalone behavior.
// eslint-disable-next-line react-refresh/only-export-components -- hook shares its provider context
export function useClipDraft() { return useContext(DraftContext) || EMPTY; }
