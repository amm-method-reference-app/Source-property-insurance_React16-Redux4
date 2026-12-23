'use strict';

import React from 'react';

/** Banner for errors, warnings and confirmations. Errors use role="alert" so screen readers announce them. */
export default function Notice({ kind, text, onDismiss }) {
  if (!text) return null;
  const role = kind === 'error' ? 'alert' : 'status';
  return (
    <div className={`notice notice-${kind || 'info'}`} role={role}>
      <span>{text}</span>
      {onDismiss && (
        <button type="button" className="link" onClick={onDismiss} aria-label="Dismiss message">Dismiss</button>
      )}
    </div>
  );
}
