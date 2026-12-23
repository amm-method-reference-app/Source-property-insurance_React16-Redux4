'use strict';

import React from 'react';
import { connect } from 'react-redux';
import ViewBase from '../lib/ViewBase';
import { apiRequest } from '../lib/api';
import { can, money } from '../lib/format';
import DataTable from '../components/DataTable';
import Field, { Select } from '../components/Field';
import ApproverFields, { withApprover } from '../components/ApproverFields';
import { notify } from '../store/ui';

const STATUSES = [['', 'Any status'], ['OPEN', 'Open'], ['ASSIGNED', 'Assigned'], ['RESERVED', 'Reserved'], ['FRAUD_REVIEW', 'Fraud review'], ['SETTLED', 'Settled'], ['CLOSED', 'Closed'], ['DENIED', 'Denied']];
const CAUSES = ['FIRE', 'WATER', 'THEFT', 'STORM', 'SUBSIDENCE', 'FLOOD', 'OTHER'].map((c) => [c, c]);
const SOURCES = ['SUBROGATION', 'SALVAGE', 'THIRD_PARTY'].map((c) => [c, c]);
const BLANK_FNOL = { policyId: '', lossDate: '', cause: 'WATER', description: '' };
const BLANK_ACTION = { adjusterUserId: '', reserve: '', payAmount: '', payee: '', recoveryAmount: '', recoverySource: 'SUBROGATION', note: '', approverUsername: '', approverPassword: '' };

class ClaimsView extends ViewBase {
  constructor(props) {
    super(props);
    this.state = {
      query: '', status: '', results: null, selectedId: null, detail: null, adjusters: [],
      fnol: { ...BLANK_FNOL }, action: { ...BLANK_ACTION }, busy: false, error: '', message: '',
    };
  }

  api(method, path, body, options) {
    return this.props.dispatch(apiRequest(method, path, body, options));
  }

  componentDidMount() {
    super.componentDidMount();
    if (can(this.props.user, 'claim.write')) {
      this.api('GET', '/claims/adjusters').then((adjusters) => {
        if (this.mounted) this.setState({ adjusters });
      }, () => {});
    }
  }

  search(event) {
    if (event) event.preventDefault();
    const { query, status } = this.state;
    const qs = `query=${encodeURIComponent(query)}${status ? `&status=${status}` : ''}`;
    this.run(() => this.api('GET', `/claims?${qs}`), (results) => this.setState({ results }));
  }

  open(claimId) {
    this.run(() => this.api('GET', `/claims/${claimId}`), (detail) => this.setState({ detail, selectedId: claimId, action: { ...BLANK_ACTION } }));
  }

  act(label, request) {
    const claimId = this.state.selectedId;
    this.run(request, () => {
      this.props.dispatch(notify('info', label));
      this.open(claimId);
      if (this.state.results) this.search();
    });
  }

  fileClaim(event) {
    event.preventDefault();
    const { fnol } = this.state;
    this.run(() => this.api('POST', '/claims', fnol), (result) => {
      this.props.dispatch(notify('info', `Claim ${result.claimNo} opened.`));
      this.setState({ fnol: { ...BLANK_FNOL } });
      this.open(result.claimId);
    });
  }

  renderActions(claim) {
    const { user } = this.props;
    const { action, adjusters, busy } = this.state;
    const id = claim.claim_id;
    const version = claim.version;
    const set = (field) => this.changeIn('action', field);
    const live = !['CLOSED', 'DENIED'].includes(claim.status);
    if (!live) return <p className="hint">This claim is {claim.status.toLowerCase()} and cannot be changed.</p>;
    const groups = [];

    if (can(user, 'claim.write')) {
      groups.push(
        <div key="assign" className="action-group">
          <h4>Assignment</h4>
          <Field label="Adjuster">
            <Select value={action.adjusterUserId} onChange={set('adjusterUserId')} options={[['', 'Choose adjuster'], ...adjusters.map((a) => [String(a.user_id), `${a.full_name} (${a.username})`])]} />
          </Field>
          <button type="button" disabled={busy || !action.adjusterUserId} onClick={() => this.act('Claim assigned.', () => this.api('POST', `/claims/${id}/assign`, { version, adjusterUserId: Number(action.adjusterUserId) }))}>Assign</button>
        </div>,
      );
    }
    if (can(user, 'claim.reserve')) {
      groups.push(
        <div key="reserve" className="action-group">
          <h4>Reserve</h4>
          <Field label="Reserve amount"><input value={action.reserve} onChange={set('reserve')} /></Field>
          <button type="button" disabled={busy} onClick={() => this.act('Reserve set.', () => this.api('POST', `/claims/${id}/reserve`, { version, amount: action.reserve }))}>Set reserve</button>
        </div>,
      );
    }
    if (can(user, 'claim.pay')) {
      groups.push(
        <div key="pay" className="action-group">
          <h4>Payment</h4>
          <Field label="Amount"><input value={action.payAmount} onChange={set('payAmount')} /></Field>
          <Field label="Payee"><input value={action.payee} onChange={set('payee')} maxLength={80} /></Field>
          <ApproverFields username={action.approverUsername} password={action.approverPassword} onUsername={set('approverUsername')} onPassword={set('approverPassword')} />
          <button type="button" disabled={busy} onClick={() => this.act('Payment recorded.', () => this.api('POST', `/claims/${id}/payments`, withApprover({ version, amount: action.payAmount, payee: action.payee }, action.approverUsername, action.approverPassword), { approverCredentials: Boolean(action.approverUsername) }))}>Pay</button>
        </div>,
      );
    }
    if (can(user, 'claim.write')) {
      groups.push(
        <div key="recover" className="action-group">
          <h4>Recovery</h4>
          <Field label="Amount"><input value={action.recoveryAmount} onChange={set('recoveryAmount')} /></Field>
          <Field label="Source"><Select value={action.recoverySource} onChange={set('recoverySource')} options={SOURCES} /></Field>
          <button type="button" disabled={busy} onClick={() => this.act('Recovery recorded.', () => this.api('POST', `/claims/${id}/recoveries`, { amount: action.recoveryAmount, source: action.recoverySource }))}>Record recovery</button>
        </div>,
        <div key="status" className="action-group">
          <h4>Status</h4>
          <Field label="Note"><input value={action.note} onChange={set('note')} maxLength={300} /></Field>
          <button type="button" disabled={busy} onClick={() => this.act(claim.fraud_flag ? 'Fraud flag cleared.' : 'Sent to fraud review.', () => this.api('POST', `/claims/${id}/fraud`, { version, flag: !claim.fraud_flag, note: action.note }))}>{claim.fraud_flag ? 'Clear fraud flag' : 'Send to fraud review'}</button>
          <button type="button" disabled={busy} onClick={() => this.act('Claim closed.', () => this.api('POST', `/claims/${id}/close`, { version, note: action.note }))}>Close claim</button>
          {can(user, 'claim.approve') && (
            <button type="button" disabled={busy} onClick={() => this.act('Claim denied.', () => this.api('POST', `/claims/${id}/deny`, { version, reason: action.note }))}>Deny claim</button>
          )}
        </div>,
      );
    }
    return groups.length ? <div className="actions">{groups}</div> : null;
  }

  render() {
    const { user } = this.props;
    const { query, status, results, selectedId, detail, fnol, busy, error } = this.state;
    return (
      <section>
        <h1>Claims</h1>
        <form className="toolbar" onSubmit={(event) => this.search(event)} role="search">
          <Field label="Claim number or customer"><input value={query} onChange={this.change('query')} maxLength={80} /></Field>
          <Field label="Status"><Select value={status} onChange={this.change('status')} options={STATUSES} /></Field>
          <button type="submit" className="primary" disabled={busy}>Search</button>
        </form>
        {error && <p className="error" role="alert">{error}</p>}
        <DataTable
          columns={[
            { key: 'claim_no', label: 'Claim' },
            { key: 'customer_name', label: 'Customer' },
            { key: 'policy_no', label: 'Policy' },
            { key: 'status', label: 'Status' },
            { key: 'loss_date', label: 'Loss date' },
            { key: 'reserve_cents', label: 'Reserve', numeric: true, render: (row) => money(row.reserve_cents) },
            { key: 'paid_cents', label: 'Paid', numeric: true, render: (row) => money(row.paid_cents) },
            { key: 'fraud_flag', label: 'Fraud', render: (row) => (row.fraud_flag ? 'Yes' : '') },
          ]}
          rows={results || []}
          rowKey={(row) => row.claim_id}
          selectedKey={selectedId}
          onSelect={(row) => this.open(row.claim_id)}
          emptyText={results ? 'No claims match.' : 'Search to list claims.'}
        />

        {detail && (
          <div className="detail">
            <h2>{detail.claim.claim_no} <small>{detail.claim.status}</small></h2>
            <p>{detail.claim.customer_name} | Policy {detail.claim.policy_no} | {detail.claim.cause}: {detail.claim.description}</p>
            <p>Loss {detail.claim.loss_date}, reported {detail.claim.reported_date} | Reserve {money(detail.claim.reserve_cents)} | Paid {money(detail.claim.paid_cents)} | Outstanding {money(detail.outstandingCents)} | Version {detail.claim.version}</p>
            {this.renderActions(detail.claim)}
            <h3>Payments</h3>
            <DataTable
              columns={[
                { key: 'paid_at', label: 'When' }, { key: 'payee', label: 'Payee' },
                { key: 'amount_cents', label: 'Amount', numeric: true, render: (row) => money(row.amount_cents) },
                { key: 'requested_by', label: 'Requested by' }, { key: 'approved_by', label: 'Approved by' },
              ]}
              rows={detail.payments}
              rowKey={(row) => `${row.paid_at}-${row.amount_cents}-${row.payee}`}
              emptyText="No payments yet."
            />
            <h3>Recoveries</h3>
            <DataTable
              columns={[
                { key: 'recovered_at', label: 'When' }, { key: 'source', label: 'Source' },
                { key: 'amount_cents', label: 'Amount', numeric: true, render: (row) => money(row.amount_cents) },
                { key: 'recorded_by', label: 'By' },
              ]}
              rows={detail.recoveries}
              rowKey={(row) => `${row.recovered_at}-${row.amount_cents}-${row.source}`}
              emptyText="No recoveries recorded."
            />
            <h3>Activity</h3>
            <DataTable
              columns={[{ key: 'created_at', label: 'When' }, { key: 'activity_type', label: 'Type' }, { key: 'actor', label: 'By' }, { key: 'note', label: 'Note' }]}
              rows={detail.activities}
              rowKey={(row) => `${row.created_at}-${row.activity_type}-${row.note}`}
            />
          </div>
        )}

        {can(user, 'claim.write') && (
          <form className="inline-form" onSubmit={(event) => this.fileClaim(event)}>
            <h2>First notice of loss</h2>
            <Field label="Policy id"><input type="number" min={1} value={fnol.policyId} onChange={this.changeIn('fnol', 'policyId')} required /></Field>
            <Field label="Loss date" hint="YYYY-MM-DD"><input value={fnol.lossDate} onChange={this.changeIn('fnol', 'lossDate')} required /></Field>
            <Field label="Cause"><Select value={fnol.cause} onChange={this.changeIn('fnol', 'cause')} options={CAUSES} /></Field>
            <Field label="Description"><input value={fnol.description} onChange={this.changeIn('fnol', 'description')} required maxLength={500} /></Field>
            <button type="submit" disabled={busy}>Open claim</button>
          </form>
        )}
      </section>
    );
  }
}

export default connect((state) => ({ user: state.session.user }))(ClaimsView);
