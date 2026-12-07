import React, { useEffect, useRef, useState } from 'react';

export default function ConfirmButton({ children, onConfirm, className = 'btn-danger btn-sm', disabled = false, title, confirmText = 'confirm? yes' }) {
    const [armed, setArmed] = useState(false);
    const timer = useRef(null);
    useEffect(() => () => clearTimeout(timer.current), []);
    const click = (event) => {
        event.stopPropagation();
        if (disabled) return;
        if (armed) {
            clearTimeout(timer.current);
            setArmed(false);
            onConfirm?.(event);
        } else {
            setArmed(true);
            timer.current = setTimeout(() => setArmed(false), 4000);
        }
    };
    return (
        <span className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            <button type="button" disabled={disabled} title={title} onClick={click} className={className}>
                {armed ? confirmText : children}
            </button>
            {armed && <button type="button" onClick={(e) => { e.stopPropagation(); clearTimeout(timer.current); setArmed(false); }} className="btn-ghost btn-sm">no</button>}
        </span>
    );
}
