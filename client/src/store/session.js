'use strict';

// Session state: the bearer token and the signed-in user summary returned by the API.
// The token is kept only in memory, so a page reload signs the user out.

export const SIGNED_IN = 'session/signedIn';
export const SIGNED_OUT = 'session/signedOut';
export const SESSION_ENDED = 'session/ended';
export const PASSWORD_CHANGED = 'session/passwordChanged';

const initialState = { token: null, user: null };

export default function sessionReducer(state = initialState, action) {
  switch (action.type) {
    case SIGNED_IN:
      return { token: action.token, user: action.user };
    case SIGNED_OUT:
    case SESSION_ENDED:
      return initialState;
    case PASSWORD_CHANGED:
      return initialState;
    default:
      return state;
  }
}

export const signedIn = (token, user) => ({ type: SIGNED_IN, token, user });
export const signedOut = () => ({ type: SIGNED_OUT });
export const sessionEnded = (reason) => ({ type: SESSION_ENDED, reason });
export const passwordChanged = () => ({ type: PASSWORD_CHANGED });
