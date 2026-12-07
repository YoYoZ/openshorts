// Draft-player diagnostics. A rare preview bug (the draft goes black on some
// clips after some sequence of edits) is hard to reproduce, so the player keeps
// a short history of what happened and sends it to the backend log
// (/api/client-log, self-host only) when the picture stays black or a decoder
// reports an error. Nothing is shown to the user.
import { getApiUrl } from '../config';

const MAX_EVENTS = 60;
const events = [];
let lastReport = 0;

export function diag(kind, data) {
    events.push({ t: Math.round(performance.now()), kind, ...(data || {}) });
    if (events.length > MAX_EVENTS) events.shift();
}

export function reportDiag(kind, state) {
    const now = performance.now();
    if (now - lastReport < 30_000) return; // one report per 30 s at most
    lastReport = now;
    const body = JSON.stringify({ kind, state, events: events.slice(), ua: navigator.userAgent });
    try {
        console.warn('[draft-diag]', kind, state);
        fetch(getApiUrl('/api/client-log'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {});
    } catch { /* diagnostics never break the player */ }
}
