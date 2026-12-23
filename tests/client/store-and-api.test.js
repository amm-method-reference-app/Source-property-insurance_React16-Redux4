'use strict';

import { createAppStore } from '../../client/src/store';
import { apiRequest, ApiError } from '../../client/src/lib/api';
import { signIn, signOut, changePassword } from '../../client/src/store/actions';
import { signedIn } from '../../client/src/store/session';
import sessionReducer, { SIGNED_IN, SESSION_ENDED } from '../../client/src/store/session';
import uiReducer, { notify, dismissNotice } from '../../client/src/store/ui';

function jsonResponse(status, body) {
  const text = body === undefined ? '' : JSON.stringify(body);
  return { ok: status >= 200 && status < 300, status, text: () => Promise.resolve(text) };
}

const USER = { username: 'uw.lee', fullName: 'Lee', permissions: ['policy.read'] };

describe('session reducer', () => {
  test('starts signed out', () => {
    expect(sessionReducer(undefined, { type: '@@init' })).toEqual({ token: null, user: null });
  });

  test('stores the token and user on sign-in', () => {
    const state = sessionReducer(undefined, { type: SIGNED_IN, token: 'abc', user: USER });
    expect(state).toEqual({ token: 'abc', user: USER });
  });

  test('clears everything when the session ends', () => {
    const signed = { token: 'abc', user: USER };
    expect(sessionReducer(signed, { type: SESSION_ENDED, reason: 'expired' })).toEqual({ token: null, user: null });
  });
});

describe('ui reducer', () => {
  test('a notice replaces the previous one and bumps the sequence', () => {
    let state = uiReducer(undefined, notify('info', 'First'));
    state = uiReducer(state, notify('error', 'Second'));
    expect(state.notice).toEqual({ kind: 'error', text: 'Second' });
    expect(state.noticeSeq).toBe(2);
  });

  test('dismissing clears the notice', () => {
    const state = uiReducer(uiReducer(undefined, notify('info', 'Saved')), dismissNotice());
    expect(state.notice).toBeNull();
  });

  test('a session end raises a warning notice', () => {
    const state = uiReducer(undefined, { type: SESSION_ENDED, reason: 'Timed out' });
    expect(state.notice).toEqual({ kind: 'warn', text: 'Timed out' });
  });
});

describe('apiRequest thunk', () => {
  let originalFetch;
  beforeEach(() => {
    originalFetch = global.fetch;
    global.fetch = jest.fn();
  });
  afterEach(() => {
    global.fetch = originalFetch;
  });

  test('sends JSON with the bearer token and returns the parsed body', async () => {
    global.fetch.mockResolvedValue(jsonResponse(200, { ok: true }));
    const store = createAppStore();
    store.dispatch(signedIn('tok-123', USER));
    const data = await store.dispatch(apiRequest('POST', '/policies/quote', { a: 1 }));
    expect(data).toEqual({ ok: true });
    const [url, init] = global.fetch.mock.calls[0];
    expect(url).toBe('/api/policies/quote');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer tok-123');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(init.body)).toEqual({ a: 1 });
  });

  test('omits the Authorization header when signed out', async () => {
    global.fetch.mockResolvedValue(jsonResponse(200, {}));
    const store = createAppStore();
    await store.dispatch(apiRequest('GET', '/policies'));
    const [, init] = global.fetch.mock.calls[0];
    expect(init.headers.Authorization).toBeUndefined();
    expect(init.body).toBeUndefined();
  });

  test('an error response becomes an ApiError with the server code and message', async () => {
    global.fetch.mockResolvedValue(jsonResponse(409, { error: { code: 'STALE_VERSION', message: 'Reload and try again.' } }));
    const store = createAppStore();
    await expect(store.dispatch(apiRequest('POST', '/policies/1/bind', {}))).rejects.toMatchObject({
      status: 409, code: 'STALE_VERSION', message: 'Reload and try again.',
    });
  });

  test('an error without a code falls back to an HTTP status code', async () => {
    global.fetch.mockResolvedValue(jsonResponse(500, undefined));
    const store = createAppStore();
    let caught;
    try {
      await store.dispatch(apiRequest('GET', '/broken'));
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ApiError);
    expect(caught.code).toBe('HTTP_500');
    expect(caught.message).toBe('The request failed.');
  });

  test('a 401 on a signed-in request ends the session and shows a notice', async () => {
    global.fetch.mockResolvedValue(jsonResponse(401, { error: { code: 'UNAUTHENTICATED', message: 'Sign in' } }));
    const store = createAppStore();
    store.dispatch(signedIn('expired-token', USER));
    await expect(store.dispatch(apiRequest('GET', '/auth/me'))).rejects.toBeInstanceOf(ApiError);
    const state = store.getState();
    expect(state.session.token).toBeNull();
    expect(state.ui.notice.kind).toBe('warn');
  });

  test('a 401 with approver credentials does not end the signed-in session', async () => {
    global.fetch.mockResolvedValue(jsonResponse(401, { error: { code: 'INVALID_CREDENTIALS', message: 'Approver password is wrong' } }));
    const store = createAppStore();
    store.dispatch(signedIn('live-token', USER));
    await expect(store.dispatch(apiRequest('POST', '/billing/refund', {}, { approverCredentials: true })))
      .rejects.toMatchObject({ status: 401, message: 'Approver password is wrong' });
    expect(store.getState().session.token).toBe('live-token');
  });

  test('an unreachable server gives a clear NETWORK error', async () => {
    global.fetch.mockRejectedValue(new TypeError('Failed to fetch'));
    const store = createAppStore();
    await expect(store.dispatch(apiRequest('GET', '/policies')))
      .rejects.toMatchObject({ status: 0, code: 'NETWORK' });
  });

  test('a non-JSON success body resolves to null rather than throwing', async () => {
    global.fetch.mockResolvedValue({ ok: true, status: 200, text: () => Promise.resolve('<html>proxy page</html>') });
    const store = createAppStore();
    await expect(store.dispatch(apiRequest('GET', '/policies'))).resolves.toBeNull();
  });
});

describe('session actions', () => {
  let originalFetch;
  beforeEach(() => {
    originalFetch = global.fetch;
    global.fetch = jest.fn();
  });
  afterEach(() => {
    global.fetch = originalFetch;
  });

  test('signIn stores the token and returns the user summary', async () => {
    global.fetch.mockResolvedValue(jsonResponse(200, { token: 'new-token', user: USER }));
    const store = createAppStore();
    const user = await store.dispatch(signIn('uw.lee', 'pw'));
    expect(user).toEqual(USER);
    expect(store.getState().session).toEqual({ token: 'new-token', user: USER });
  });

  test('signOut clears the local session even when the server call fails', async () => {
    global.fetch.mockRejectedValue(new TypeError('offline'));
    const store = createAppStore();
    store.dispatch(signedIn('tok', USER));
    await store.dispatch(signOut());
    expect(store.getState().session.token).toBeNull();
  });

  test('changePassword ends the session and asks for a fresh sign-in', async () => {
    global.fetch.mockResolvedValue(jsonResponse(200, { message: 'Password changed.' }));
    const store = createAppStore();
    store.dispatch(signedIn('tok', USER));
    await store.dispatch(changePassword('old-pass-1', 'new-pass-2'));
    expect(store.getState().session.token).toBeNull();
    expect(store.getState().ui.notice.text).toBe('Password changed.');
  });
});
