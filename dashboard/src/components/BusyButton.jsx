import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

export default function BusyButton({ busy, label, busyLabel = 'applying…', progress, className = '', children, ...props }) {
    const [seconds, setSeconds] = useState(0);
    useEffect(() => {
        if (!busy) { setSeconds(0); return undefined; }
        setSeconds(0);
        const started = Date.now();
        const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
        return () => clearInterval(timer);
    }, [busy]);
    return (
        <button type="button" {...props} disabled={busy || props.disabled} className={className}>
            <span className="flex flex-col items-stretch w-full">
            <span className="flex items-center justify-center gap-2">
                {busy && <Loader2 size={16} className="animate-spin shrink-0" />}
                {busy ? `${busyLabel} ${seconds}s` : (label ?? children)}
            </span>
            {busy && progress != null && (
                <span className="block h-1 rounded-full bg-paper3 overflow-hidden mt-1" aria-hidden="true">
                    <span className="block h-full bg-brass transition-[width] duration-300" style={{ width: `${Math.max(0, Math.min(1, progress)) * 100}%` }} />
                </span>
            )}
            </span>
        </button>
    );
}
