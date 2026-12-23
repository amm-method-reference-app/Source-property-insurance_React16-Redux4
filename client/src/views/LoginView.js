'use strict';

import React from 'react';
import { connect } from 'react-redux';
import ViewBase from '../lib/ViewBase';
import Field from '../components/Field';
import { signIn } from '../store/actions';

class LoginView extends ViewBase {
  constructor(props) {
    super(props);
    this.state = { username: '', password: '', busy: false, error: '' };
  }

  render() {
    const { username, password, busy, error } = this.state;
    return (
      <section className="card login-card" aria-labelledby="login-title">
        <h1 id="login-title">Sign in</h1>
        <p className="hint">Synthetic demo accounts only. Credentials are in the git-ignored demo-credentials.txt file.</p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            this.run(() => this.props.dispatch(signIn(username, password)));
          }}
        >
          <Field label="Username">
            <input value={username} onChange={this.change('username')} autoComplete="username" required autoFocus />
          </Field>
          <Field label="Password">
            <input type="password" value={password} onChange={this.change('password')} autoComplete="current-password" required />
          </Field>
          {error && <p className="error" role="alert">{error}</p>}
          <button type="submit" className="primary" disabled={busy}>{busy ? 'Signing in...' : 'Sign in'}</button>
        </form>
      </section>
    );
  }
}

export default connect()(LoginView);
