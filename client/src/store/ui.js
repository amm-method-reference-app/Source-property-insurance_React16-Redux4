'use strict';

import { SESSION_ENDED } from './session';

// Global UI state: one notice banner at a time.

export const NOTIFY = 'ui/notify';
export const DISMISS_NOTICE = 'ui/dismissNotice';

const initialState = { notice: null, noticeSeq: 0 };

export default function uiReducer(state = initialState, action) {
  switch (action.type) {
    case NOTIFY:
      return { notice: { kind: action.kind, text: action.text }, noticeSeq: state.noticeSeq + 1 };
    case SESSION_ENDED:
      return { notice: { kind: 'warn', text: action.reason || 'Your session has ended. Please sign in again.' }, noticeSeq: state.noticeSeq + 1 };
    case DISMISS_NOTICE:
      return { ...state, notice: null };
    default:
      return state;
  }
}

export const notify = (kind, text) => ({ type: NOTIFY, kind, text });
export const dismissNotice = () => ({ type: DISMISS_NOTICE });
