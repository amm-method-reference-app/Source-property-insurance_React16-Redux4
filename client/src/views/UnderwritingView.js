'use strict';

import React from 'react';
import { connect } from 'react-redux';
import ViewBase from '../lib/ViewBase';
import { apiRequest } from '../lib/api';
import { can, money, text } from '../lib/format';
import DataTable from '../components/DataTable';
import Field, { Select } from '../components/Field';
import { notify } from '../store/ui';

const FLOOD_OPTIONS = [['', 'Any flood zone'], ['LOW', 'Low'], ['MEDIUM', 'Medium'], ['HIGH', 'High']];
const BLANK_MORATORIUM = { postcodePrefix: '', floodZone: '', fromDate: '', toDate: '', reason: '' };
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Returns a message when the moratorium form is not complete, otherwise null. */
export function moratoriumProblem(form) {
  if (!DATE.test(form.fromDate || '') || !DATE.test(form.toDate || '')) return 'Dates must be in YYYY-MM-DD format';
  if (form.toDate < form.fromDate) return 'The end date cannot be before the start date';
  if (!form.reason || !form.reason.trim()) return 'Give a reason for the moratorium';
  if (!form.postcodePrefix && !form.floodZone) return 'Choose a postcode prefix, a flood zone, or both';
  return null;
}

class UnderwritingView extends ViewBase {
  constructor(props) {
    super(props);
    this.state = {
      moratoriums: null, referrals: null, rating: null,
      form: { ...BLANK_MORATORIUM }, editing: null, editValue: '',
      busy: false, error: '', message: '',
    };
  }

  componentDidMount() {
    super.componentDidMount();
    this.loadAll();
  }

  api(method, path, body) {
    return this.props.dispatch(apiRequest(method, path, body));
  }

  loadAll() {
    const user = this.props.user;
    if (can(user, 'underwriting.read')) {
      this.run(() => Promise.all([
        this.api('GET', '/underwriting/moratoriums'),
        this.api('GET', '/underwriting/referrals'),
        this.api('GET', '/underwriting/rating'),
      ]), ([moratoriums, referrals, rating]) => this.setState({ moratoriums, referrals, rating }));
    }
  }

  createMoratorium(event) {
    event.preventDefault();
    const { form } = this.state;
    const problem = moratoriumProblem(form);
    if (problem) {
      this.setState({ error: problem });
      return;
    }
    const body = {
      postcodePrefix: form.postcodePrefix.trim().toUpperCase() || undefined,
      floodZone: form.floodZone || undefined,
      fromDate: form.fromDate,
      toDate: form.toDate,
      reason: form.reason.trim(),
    };
    this.run(() => this.api('POST', '/underwriting/moratoriums', body), () => {
      this.props.dispatch(notify('info', 'Moratorium created. New quotes in that area will be referred.'));
      this.setState({ form: { ...BLANK_MORATORIUM } });
      this.loadAll();
    });
  }

  liftMoratorium(row) {
    this.run(() => this.api('POST', `/underwriting/moratoriums/${row.moratorium_id}/lift`), () => {
      this.props.dispatch(notify('info', 'Moratorium lifted.'));
      this.loadAll();
    });
  }

  decide(row, decision) {
    const note = window.prompt(`Underwriting note for ${decision === 'APPROVE' ? 'approving' : 'declining'} ${row.policy_no}`, '');
    if (note === null) return;
    if (!note.trim()) {
      this.setState({ error: 'An underwriting note is required' });
      return;
    }
    this.run(() => this.api('POST', `/policies/${row.policy_id}/referral`, { version: row.version, decision, note: note.trim() }), () => {
      this.props.dispatch(notify('info', `${row.policy_no} ${decision === 'APPROVE' ? 'approved' : 'declined'}.`));
      this.loadAll();
    });
  }

  startEdit(row) {
    this.setState({ editing: `${row.factor_type}/${row.factor_key}`, editValue: String(row.basis_points) });
  }

  saveRating(row) {
    const basisPoints = Number(this.state.editValue);
    if (!Number.isInteger(basisPoints) || basisPoints < 1 || basisPoints > 20000) {
      this.setState({ error: 'Basis points must be a whole number from 1 to 20000' });
      return;
    }
    this.run(() => this.api('PUT', `/underwriting/rating/${encodeURIComponent(row.factor_type)}/${encodeURIComponent(row.factor_key)}`, { basisPoints }), () => {
      this.setState({ editing: null, editValue: '' });
      this.props.dispatch(notify('info', 'Rating factor saved. Existing quotes keep their price.'));
      this.loadAll();
    });
  }

  renderMoratoriums() {
    const { moratoriums, form, busy } = this.state;
    const canManage = can(this.props.user, 'moratorium.manage');
    const set = (field) => this.changeIn('form', field);
    return (
      <section>
        <h2>Moratoriums</h2>
        <p className="hint">A moratorium refers new quotes that match its postcode prefix or flood zone to underwriting.</p>
        <DataTable
          columns={[
            { key: 'postcode_prefix', label: 'Postcode prefix', render: (r) => text(r.postcode_prefix) },
            { key: 'flood_zone', label: 'Flood zone', render: (r) => text(r.flood_zone) },
            { key: 'from_date', label: 'From' },
            { key: 'to_date', label: 'To' },
            { key: 'reason', label: 'Reason' },
            { key: 'is_active', label: 'Status', render: (r) => (r.is_active ? 'Active' : 'Lifted') },
            ...(canManage ? [{
              key: 'actions', label: '',
              render: (r) => (r.is_active ? <button type="button" disabled={busy} onClick={() => this.liftMoratorium(r)}>Lift</button> : null),
            }] : []),
          ]}
          rows={moratoriums || []}
          rowKey={(r) => r.moratorium_id}
          emptyText={moratoriums ? 'No moratoriums recorded.' : 'Loading moratoriums...'}
        />
        {canManage && (
          <form className="inline-form" onSubmit={(event) => this.createMoratorium(event)}>
            <h3>New moratorium</h3>
            <Field label="Postcode prefix" hint="Optional, e.g. NX3"><input value={form.postcodePrefix} onChange={set('postcodePrefix')} maxLength={8} /></Field>
            <Field label="Flood zone"><Select value={form.floodZone} onChange={set('floodZone')} options={FLOOD_OPTIONS} /></Field>
            <Field label="From" hint="YYYY-MM-DD"><input value={form.fromDate} onChange={set('fromDate')} required /></Field>
            <Field label="To" hint="YYYY-MM-DD"><input value={form.toDate} onChange={set('toDate')} required /></Field>
            <Field label="Reason"><input value={form.reason} onChange={set('reason')} maxLength={200} required /></Field>
            <button type="submit" className="primary" disabled={busy}>Create moratorium</button>
          </form>
        )}
      </section>
    );
  }

  renderReferrals() {
    const { referrals, busy } = this.state;
    const canRefer = can(this.props.user, 'policy.refer');
    return (
      <section>
        <h2>Referral queue</h2>
        <DataTable
          columns={[
            { key: 'policy_no', label: 'Policy' },
            { key: 'customer_name', label: 'Customer' },
            { key: 'term_start', label: 'Term start' },
            { key: 'sum_insured_cents', label: 'Sum insured', numeric: true, render: (r) => money(r.sum_insured_cents) },
            { key: 'premium_cents', label: 'Premium', numeric: true, render: (r) => money(r.premium_cents) },
            ...(canRefer ? [{
              key: 'decide', label: 'Decision',
              render: (r) => (
                <span>
                  <button type="button" disabled={busy} onClick={() => this.decide(r, 'APPROVE')}>Approve</button>{' '}
                  <button type="button" disabled={busy} onClick={() => this.decide(r, 'DECLINE')}>Decline</button>
                </span>
              ),
            }] : []),
          ]}
          rows={referrals || []}
          rowKey={(r) => r.policy_id}
          emptyText={referrals ? 'No quotes are waiting for referral.' : 'Loading referrals...'}
        />
      </section>
    );
  }

  renderRating() {
    const { rating, editing, editValue, busy } = this.state;
    const canManage = can(this.props.user, 'rating.manage');
    return (
      <section>
        <h2>Rating factors</h2>
        <p className="hint">Factors are in basis points: 10000 is a multiplier of 1.00. Changing a factor does not reprice existing quotes.</p>
        <DataTable
          columns={[
            { key: 'factor_type', label: 'Factor' },
            { key: 'factor_key', label: 'Key' },
            {
              key: 'basis_points', label: 'Basis points', numeric: true,
              render: (r) => {
                const key = `${r.factor_type}/${r.factor_key}`;
                if (canManage && editing === key) {
                  return (
                    <span>
                      <label>
                        <span className="field-label">New value</span>{' '}
                        <input type="number" min={1} max={20000} value={editValue} onChange={this.change('editValue')} />
                      </label>{' '}
                      <button type="button" disabled={busy} onClick={() => this.saveRating(r)}>Save</button>{' '}
                      <button type="button" onClick={() => this.setState({ editing: null, editValue: '' })}>Cancel</button>
                    </span>
                  );
                }
                return r.basis_points;
              },
            },
            { key: 'updated_by', label: 'Updated by', render: (r) => text(r.updated_by) },
            ...(canManage ? [{
              key: 'edit', label: '',
              render: (r) => <button type="button" disabled={busy || Boolean(editing)} onClick={() => this.startEdit(r)}>Edit</button>,
            }] : []),
          ]}
          rows={rating || []}
          rowKey={(r) => `${r.factor_type}/${r.factor_key}`}
          emptyText={rating ? 'No rating factors are configured.' : 'Loading rating factors...'}
        />
      </section>
    );
  }

  render() {
    const { user } = this.props;
    const { error } = this.state;
    return (
      <section>
        <div className="toolbar">
          <h1>Underwriting</h1>
          <span className="spacer" />
          <button type="button" onClick={() => this.loadAll()} disabled={this.state.busy}>Refresh</button>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        {this.renderReferrals()}
        {this.renderMoratoriums()}
        {can(user, 'rating.manage') || can(user, 'underwriting.read') ? this.renderRating() : null}
      </section>
    );
  }
}

export default connect((state) => ({ user: state.session.user }))(UnderwritingView);
