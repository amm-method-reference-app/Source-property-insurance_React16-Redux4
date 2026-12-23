'use strict';

import React from 'react';

/** Labelled form control wrapper. The label wraps the control so it is announced correctly. */
export default function Field({ label, hint, children }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

/** Select list from [value, label] pairs. */
export function Select({ value, onChange, options, required, disabled }) {
  return (
    <select value={value} onChange={onChange} required={required} disabled={disabled}>
      {options.map(([optionValue, optionLabel]) => (
        <option key={optionValue} value={optionValue}>{optionLabel}</option>
      ))}
    </select>
  );
}
