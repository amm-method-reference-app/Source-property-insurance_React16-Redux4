'use strict';

import React from 'react';

/**
 * Base class for views. Provides form-field change handlers and a `run` helper that
 * blocks duplicate submissions while a request is in flight and reports errors inline.
 * Subclasses that define componentDidMount must call super.componentDidMount().
 */
export default class ViewBase extends React.Component {
  constructor(props) {
    super(props);
    this.inFlight = false;
    this.mounted = false;
  }

  componentDidMount() {
    this.mounted = true;
  }

  componentWillUnmount() {
    this.mounted = false;
  }

  /** Returns an onChange handler that stores an input's value under state[group][field]. */
  changeIn(group, field) {
    return (event) => {
      const value = event.target.value;
      this.setState((prev) => ({ [group]: { ...prev[group], [field]: value } }));
    };
  }

  /** Returns an onChange handler that stores an input's value directly under state[field]. */
  change(field) {
    return (event) => {
      const value = event.target.value;
      this.setState({ [field]: value });
    };
  }

  /**
   * Runs one user action. Ignored while a previous action is still in flight, so a double
   * click cannot submit twice. Errors are shown in `state.error`.
   */
  run(action, onSuccess) {
    if (this.inFlight) return Promise.resolve(undefined);
    this.inFlight = true;
    this.setState({ busy: true, error: '', message: '' });
    return Promise.resolve()
      .then(action)
      .then((result) => {
        this.inFlight = false;
        if (this.mounted) {
          this.setState({ busy: false });
          if (onSuccess) onSuccess(result);
        }
        return result;
      }, (err) => {
        this.inFlight = false;
        if (this.mounted) {
          this.setState({ busy: false, error: (err && err.message) || 'Something went wrong. Please try again.' });
        }
        return undefined;
      });
  }
}
