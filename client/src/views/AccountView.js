'use strict';

import React from 'react';
import { connect } from 'react-redux';
import ViewBase from '../lib/ViewBase';
import Field from '../components/Field';
import { changePassword } from '../store/actions';

class AccountView extends ViewBase {
  constructor(props) {
    super(props);
    this.state = { currentPassword: '', newPassword: '', confirm: '', busy: false, error: '', message: '' };
  }

  submit(event) {
    event.preventDefault();
    const { currentPassword, newPassword, confirm } = this.state;
    if (newPassword !== confirm) {
      this.setState({ error: 'The new passwords do not match.' });
      return;
    }
    this.run(() => this.props.dispatch(changePassword(currentPassword, newPassword)));
  }

  render() {
    const { currentPassword, newPassword, confirm, busy, error } = this.state;
    const forced = this.props.user && this.props.user.mustChangePassword;
    return (
      <section className="card">
        <h1>{forced ? 'Set a new password' : 'Change password'}</h1>
        {forced && <p className="hint">Your account uses a temporary password. Choose a new one to continue.</p>}
        <form onSubmit={(event) => this.submit(event)}>
          <Field label="Current password">
            <input type="password" value={currentPassword} onChange={this.change('currentPassword')} autoComplete="current-password" required />
          </Field>
          <Field label="New password" hint="At least 10 characters.">
            <input type="password" value={newPassword} onChange={this.change('newPassword')} autoComplete="new-password" minLength={10} required />
          </Field>
          <Field label="Confirm new password">
            <input type="password" value={confirm} onChange={this.change('confirm')} autoComplete="new-password" minLength={10} required />
          </Field>
          {error && <p className="error" role="alert">{error}</p>}
          <button type="submit" className="primary" disabled={busy}>Change password</button>
        </form>
      </section>
    );
  }
}

export default connect((state) => ({ user: state.session.user }))(AccountView);
