'use client';

import React, { useState } from 'react';

/** Shows a one-time temporary password for the admin to pass on. */
export default function TempPasswordDialog({
  title,
  email,
  password,
  onClose,
}: {
  title: string;
  email: string;
  password: string;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="dialog-backdrop">
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="temp-pw-title">
        <h2 id="temp-pw-title">{title}</h2>
        <p className="muted">
          Give this temporary password to <strong>{email}</strong>. It is shown only once. They will
          be asked to choose their own password when they sign in.
        </p>
        <div className="temp-pw">
          <code>{password}</code>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              navigator.clipboard?.writeText(password).then(() => setCopied(true)).catch(() => {});
            }}
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
        <div className="btn-row end">
          <button type="button" className="btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
