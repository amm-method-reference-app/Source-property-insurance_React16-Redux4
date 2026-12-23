'use strict';

import React from 'react';
import Field from './Field';

/**
 * Second-person approval inputs. The approver types their own username and password; the server
 * verifies them and requires a different user holding the approval permission.
 */
export default function ApproverFields({ username, password, onUsername, onPassword, required }) {
  return (
    <fieldset className="approver">
      <legend>Supervisor approval {required ? '(required)' : '(needed above the threshold)'}</legend>
      <Field label="Approver username">
        <input value={username} onChange={onUsername} autoComplete="off" />
      </Field>
      <Field label="Approver password">
        <input type="password" value={password} onChange={onPassword} autoComplete="off" />
      </Field>
    </fieldset>
  );
}

/** Adds approver credentials to a request body only when the approver typed a username. */
export function withApprover(body, username, password) {
  if (!username) return body;
  return { ...body, approverUsername: username.trim(), approverPassword: password };
}
