'use strict';

import { sessionEnded } from '../store/session';

/** Error raised for every failed API call. `code` is the server's stable error code. */
export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

/**
 * Thunk: one JSON request to the API using the token in Redux.
 * A 401 on a signed-in request ends the session, except when the request carries approver
 * credentials (`options.approverCredentials`), where a 401 means the approver was rejected.
 */
export function apiRequest(method, path, body, options = {}) {
  return (dispatch, getState) => {
    const token = getState().session.token;
    const headers = { Accept: 'application/json' };
    const init = { method, headers, cache: 'no-store', credentials: 'same-origin' };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    if (token) headers.Authorization = `Bearer ${token}`;

    return fetch(`/api${path}`, init)
      .catch(() => {
        throw new ApiError(0, 'NETWORK', 'The server cannot be reached. Check that it is running, then try again.');
      })
      .then((res) => res.text().then((text) => {
        let data = null;
        if (text) {
          try {
            data = JSON.parse(text);
          } catch (parseErr) {
            data = null;
          }
        }
        if (res.ok) return data;
        const error = (data && data.error) || {};
        if (res.status === 401 && token && !options.approverCredentials) {
          dispatch(sessionEnded('Your session has ended. Please sign in again.'));
        }
        throw new ApiError(res.status, error.code || `HTTP_${res.status}`, error.message || 'The request failed.');
      }));
  };
}
