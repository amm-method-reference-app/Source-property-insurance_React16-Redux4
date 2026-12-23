'use strict';

import { apiRequest } from '../lib/api';
import { signedIn, signedOut, passwordChanged } from './session';
import { notify } from './ui';

/** Signs in and stores the bearer token and user summary in Redux. */
export function signIn(username, password) {
  return async (dispatch) => {
    const result = await dispatch(apiRequest('POST', '/auth/login', { username, password }));
    dispatch(signedIn(result.token, result.user));
    return result.user;
  };
}

/** Signs out on the server when possible; the local session is cleared either way. */
export function signOut() {
  return async (dispatch) => {
    try {
      await dispatch(apiRequest('POST', '/auth/logout'));
    } catch (err) {
      // The server may already have expired the session; clearing locally is still correct.
    }
    dispatch(signedOut());
  };
}

/** Changes the signed-in user's password, then requires a fresh sign-in. */
export function changePassword(currentPassword, newPassword) {
  return async (dispatch) => {
    const result = await dispatch(apiRequest('POST', '/auth/change-password', { currentPassword, newPassword }));
    dispatch(passwordChanged());
    dispatch(notify('info', result.message || 'Password changed. Sign in with the new password.'));
    return result;
  };
}
