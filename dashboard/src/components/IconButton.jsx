import React from 'react';

export default function IconButton({ label, className = '', children, ...props }) {
    return (
        <button type="button" {...props} aria-label={label} title={label} className={`btn-icon ${className}`.trim()}>
            {children}
        </button>
    );
}
