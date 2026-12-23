'use strict';

import { createStore, applyMiddleware, combineReducers } from 'redux';
import thunk from 'redux-thunk';
import session from './session';
import ui from './ui';

/** Builds the application store. Thunk middleware lets actions perform API calls. */
export function createAppStore() {
  const reducer = combineReducers({ session, ui });
  return createStore(reducer, applyMiddleware(thunk));
}
