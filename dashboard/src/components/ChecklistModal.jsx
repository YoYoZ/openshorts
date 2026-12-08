import React, { useEffect, useState } from 'react';
import { CheckCircle2, AlertTriangle, XCircle, Info, Loader2, RotateCcw } from 'lucide-react';
import Modal from './ui/Modal';
import { apiFetch } from '../lib/api';

const GROUPS = [
    ['format', 'format'], ['audio', 'audio'], ['opening', 'first seconds'],
    ['safe', 'safe zones'], ['text', 'title & description'], ['publish', 'publishing'],
];

const STATUS_ICON = {
    ok: <CheckCircle2 size={14} className="text-ok shrink-0" />,
    warn: <AlertTriangle size={14} className="text-warn shrink-0" />,
    fail: <XCircle size={14} className="text-danger shrink-0" />,
    info: <Info size={14} className="text-muted shrink-0" />,
};

// Compact badge for a checklist summary: red count, amber count, or a tick.
export function ChecksBadge({ summary, className = '' }) {
    if (!summary) return null;
    if (summary.fail) return <span className={`readout text-danger ${className}`}>{summary.fail}✕</span>;
    if (summary.warn) return <span className={`readout text-warn ${className}`}>{summary.warn}!</span>;
    return <span className={`readout text-ok ${className}`}>✓</span>;
}

// Pre-publish checklist for one clip (GET /api/clip/{job}/{index}/checks).
export default function ChecklistModal({ inline = false, isOpen, onClose, jobId, clipIndex, clipVersion, onResult, onFix, clip, activeLayers, serverVideoFile, burnedHook }) {
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);

    const load = async () => {
        setLoading(true);
        setError(null);
        try {
            const res = await apiFetch(`/api/clip/${jobId}/${clipIndex}/checks`);
            const body = await res.json();
            if (!res.ok) throw new Error(body.detail || `HTTP ${res.status}`);
            setData(body);
            onResult?.(clipIndex, body);
        } catch (e) {
            setError(e.message);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        if (isOpen) load();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, clipVersion]);

    const items = data?.items || [];
    const burnedSubs = /(^|_)subtitled_/.test(serverVideoFile || '');
    const seconds = clip?.recipe?.segments?.length
        ? clip.recipe.segments.reduce((sum, s) => sum + (Number(s.end) - Number(s.start) || 0), 0)
        : (Number(clip?.end) - Number(clip?.start));
    const duration = Number.isFinite(seconds) && seconds >= 0
        ? `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}` : null;
    const segmentCount = clip?.recipe?.segments?.length;
    const segs = clip?.recipe?.segments || [];
    const trimmed = segs.length > 1 || (segs.length === 1 && (Math.abs(segs[0].start - clip?.start) > 0.01 || Math.abs(segs[0].end - clip?.end) > 0.01));
    const framing = clip?.crop_overrides && typeof clip.crop_overrides === 'object' ? clip.crop_overrides : null;
    const custom = framing ? Object.keys(framing).filter((k) => k !== 'cuts').length : 0;
    const zones = framing ? (Array.isArray(framing.cuts) ? framing.cuts.length + 1 : 1) : null;
    const captionStyle = typeof clip?.caption_style === 'object' ? clip?.caption_style?.style : clip?.caption_style;
    const hookText = activeLayers?.hook?.text || burnedHook || clip?.auto_hook?.text;
    const hookDuration = activeLayers?.hook?.duration || clip?.auto_hook?.duration_seconds;
    const chain = clip?.audio_fx?.chain;
    const summaryRows = [
        { tab: 'trim', label: 'trim', changed: trimmed, fact: [duration, segmentCount != null ? `${segmentCount} segment${segmentCount === 1 ? '' : 's'}` : null].filter(Boolean).join(' · ') },
        { tab: 'frame', label: 'framing', changed: custom > 0, fact: zones != null ? `${zones} zone${zones === 1 ? '' : 's'} · ${custom} custom` : null },
        { tab: 'subs', label: 'subtitles', changed: !!(captionStyle || burnedSubs || activeLayers?.subtitles), fact: [captionStyle || 'default style', burnedSubs ? 'burned' : null].filter(Boolean).join(' · ') },
        { tab: 'hook', label: 'hook', changed: !!hookText, fact: [hookText ? `“${hookText}”` : null, hookDuration ? `${hookDuration} s` : null].filter(Boolean).join(' · ') },
        { tab: 'audio', label: 'audio', changed: !!chain?.length, fact: chain?.length != null ? `${chain.length} effect${chain.length === 1 ? '' : 's'}` : null },
    ].map((row) => {
        const groups = { trim: ['format'], frame: ['safe'], hook: ['opening'], audio: ['audio'] };
        const warning = items.some((item) => groups[row.tab]?.includes(item.group) && ['warn', 'fail'].includes(item.status));
        return { ...row, status: warning ? 'warning' : row.changed ? 'changed' : 'default' };
    });
    return (
        <Modal inline={inline} isOpen={isOpen} onClose={onClose} eyebrow="BEFORE YOU POST" title={`checklist · clip #${clipIndex + 1}`} size="md"
            footer={(
                <div className="flex items-center gap-3">
                    {data?.summary && (
                        <span className="text-xs text-muted mr-auto">
                            {data.summary.fail ? <span className="text-danger">{data.summary.fail} blocking · </span> : null}
                            {data.summary.warn ? <span className="text-warn">{data.summary.warn} to improve · </span> : null}
                            {data.summary.ok} fine
                        </span>
                    )}
                    <button type="button" onClick={load} disabled={loading} className="btn-ghost btn-sm">
                        {loading ? <Loader2 size={12} className="animate-spin" /> : <RotateCcw size={12} />} re-check
                    </button>
                    {!inline && <button type="button" onClick={onClose} className="btn-primary btn-sm">close</button>}
                </div>
            )}>
            {error && <p className="text-sm text-danger">{error}</p>}
            {loading && !data && (
                <p className="text-sm text-muted flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> measuring the clip…</p>
            )}
            {data?.error && <p className="text-sm text-danger">{data.error}</p>}
            {inline && <section className="mb-4" aria-label="edit summary">
                <p className="eyebrow mb-1.5">EDIT SUMMARY</p>
                <div className="divide-y divide-rule border border-rule rounded-input">
                    {summaryRows.map((row) => <div key={row.tab} className="flex items-center gap-2 px-3 py-2 text-xs">
                        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${row.status === 'warning' ? 'bg-warn' : row.status === 'changed' ? 'bg-ok' : 'bg-muted'}`} />
                        <span className="w-16 shrink-0 text-ink2">{row.label}</span>
                        <span className={`w-16 shrink-0 ${row.status === 'warning' ? 'text-warn' : 'text-muted'}`}>{row.status}</span>
                        <span className="min-w-0 flex-1 truncate text-muted readout">{row.fact || '—'}</span>
                        <button type="button" onClick={() => onFix?.(row.tab)} className="btn-quiet btn-sm shrink-0">go to</button>
                    </div>)}
                </div>
            </section>}
            <div className="space-y-4">
                {GROUPS.map(([key, label]) => {
                    const rows = items.filter((i) => i.group === key);
                    if (!rows.length) return null;
                    return (
                        <div key={key}>
                            <p className="eyebrow mb-1.5">{label}</p>
                            <div className="divide-y divide-rule border border-rule rounded-input">
                                {rows.map((i) => (
                                    <div key={i.id} className="flex items-start gap-2.5 px-3 py-2">
                                        <span className="mt-0.5">{STATUS_ICON[i.status]}</span>
                                        <div className="min-w-0">
                                            <p className="text-sm text-ink2">{i.label}</p>
                                            {i.detail && (
                                                <p className={`text-xs break-words ${i.status === 'ok' || i.status === 'info' ? 'text-muted' : 'text-ink2/80'}`}>{i.detail}</p>
                                            )}
                                            {i.fix && i.status !== 'ok' && onFix && (
                                                <button type="button" onClick={() => onFix(i.fix)} className="text-xs text-brass hover:underline mt-0.5">
                                                    fix it in the {i.fix} tab →
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    );
                })}
            </div>
        </Modal>
    );
}
