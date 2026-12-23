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

const STATUSES = [['', 'Any status'], ['QUOTED', 'Quoted'], ['REFERRED', 'Referred'], ['BOUND', 'Bound'], ['CANCELLED', 'Cancelled'], ['EXPIRED', 'Expired'], ['DECLINED', 'Declined']];
const DEDUCTIBLES = [['250', '250.00'], ['500', '500.00'], ['1000', '1,000.00']];
const FACTOR_LABELS = {
  baseBp: 'Construction base rate',
  floodBp: 'Flood zone factor',
  ageBp: 'Building age factor',
  claimBp: 'Claims history factor',
  deductibleBp: 'Deductible factor',
};
const BLANK_QUOTE ={ customerId: '', propertyId: '', sumInsured: '', deductible: '500', termStart: '' };
const BLANK_ACTION = { reason: '', cancelDate: '', sumInsured: '', deductible: '', note: '', approverUsername: '', approverPassword: '' };

class PoliciesView extends ViewBase {
  constructor(props) {
    super(props);
    this.state = {
      query: '', status: '', results: null, selectedId: null, detail: null,
      quote: { ...BLANK_QUOTE }, rated: null, action: { ...BLANK_ACTION },
      busy: false, error: '', message: '',
    };
  }

  api(method, path, body, options) {
    return this.props.dispatch(apiRequest(method, path, body, options));
  }

  search(event) {
    if (event) event.preventDefault();
    const { query, status } = this.state;
    const qs = `query=${encodeURIComponent(query)}${status ? `&status=${status}` : ''}`;
    this.run(() => this.api('GET', `/policies?${qs}`), (results) => this.setState({ results }));
  }

  open(policyId) {
    this.run(() => this.api('GET', `/policies/${policyId}`), (detail) => this.setState({ detail, selectedId: policyId, action: { ...BLANK_ACTION } }));
  }

  /** Runs a policy action that returns to the detail view on success. */
  act(label, request) {
    const policyId = this.state.selectedId;
    this.run(request, () => {
      this.props.dispatch(notify('info', label));
      this.open(policyId);
      if (this.state.results) this.search();
    });
  }

  rateQuote(event) {
    event.preventDefault();
    const { quote } = this.state;
    this.run(() => this.api('POST', '/policies/rate', quote), (rated) => this.setState({ rated }));
  }

  saveQuote() {
    const { quote } = this.state;
    this.run(() => this.api('POST', '/policies/quote', quote), (result) => {
      this.props.dispatch(notify('info', `Quote ${result.policyNo} saved as ${result.status}.`));
      this.setState({ quote: { ...BLANK_QUOTE }, rated: null });
      this.open(result.policyId);
    });
  }

  renderActions(policy) {
    const { user } = this.props;
    const { action, busy } = this.state;
    const version = policy.version;
    const id = policy.policy_id;
    const set = (field) => this.changeIn('action', field);
    const controls = [];

    if (policy.status === 'REFERRED' && can(user, 'policy.refer')) {
      controls.push(
        <div key="referral" className="action-group">
          <h4>Underwriting referral</h4>
          <Field label="Underwriting note"><input value={action.note} onChange={set('note')} maxLength={300} /></Field>
          <button type="button" disabled={busy} onClick={() => this.act('Referral approved.', () => this.api('POST', `/policies/${id}/referral`, { version, decision: 'APPROVE', note: action.note }))}>Approve</button>
          <button type="button" disabled={busy} onClick={() => this.act('Referral declined.', () => this.api('POST', `/policies/${id}/referral`, { version, decision: 'DECLINE', note: action.note }))}>Decline</button>
        </div>,
      );
    }
    if (policy.status === 'QUOTED' && can(user, 'policy.bind')) {
      controls.push(
        <div key="bind" className="action-group">
          <button type="button" className="primary" disabled={busy} onClick={() => this.act('Policy bound.', () => this.api('POST', `/policies/${id}/bind`, { version }))}>Bind policy</button>
        </div>,
      );
    }
    if (policy.status === 'BOUND' && can(user, 'policy.write')) {
      controls.push(
        <div key="endorse" className="action-group">
          <h4>Endorsement</h4>
          <Field label="New sum insured" hint="Leave blank to keep"><input value={action.sumInsured} onChange={set('sumInsured')} /></Field>
          <Field label="New deductible" hint="250, 500 or 1000"><input value={action.deductible} onChange={set('deductible')} /></Field>
          <Field label="Reason"><input value={action.reason} onChange={set('reason')} maxLength={200} /></Field>
          <button type="button" disabled={busy} onClick={() => {
            const changes = {};
            if (action.sumInsured) changes.sumInsured = action.sumInsured;
            if (action.deductible) changes.deductible = action.deductible;
            this.act('Endorsement applied; an adjustment invoice was raised.', () => this.api('POST', `/policies/${id}/endorse`, { version, changes, reason: action.reason }));
          }}>Apply endorsement</button>
          <h4>Cancellation</h4>
          <Field label="Cancellation date" hint="YYYY-MM-DD"><input value={action.cancelDate} onChange={set('cancelDate')} /></Field>
          <ApproverFields username={action.approverUsername} password={action.approverPassword} onUsername={set('approverUsername')} onPassword={set('approverPassword')} />
          <button type="button" disabled={busy} onClick={() => this.act('Policy cancelled.', () => this.api('POST', `/policies/${id}/cancel`, withApprover({ version, cancelDate: action.cancelDate, reason: action.reason }, action.approverUsername, action.approverPassword), { approverCredentials: Boolean(action.approverUsername) }))}>Cancel policy</button>
          <h4>Renewal</h4>
          <button type="button" disabled={busy} onClick={() => this.act('Renewal quote created.', () => this.api('POST', `/policies/${id}/renew`))}>Create renewal quote</button>
        </div>,
      );
    }
    if (policy.status === 'CANCELLED' && can(user, 'policy.write')) {
      controls.push(
        <div key="reinstate" className="action-group">
          <button type="button" disabled={busy} onClick={() => this.act('Policy reinstated.', () => this.api('POST', `/policies/${id}/reinstate`, { version }))}>Reinstate (within 30 days)</button>
        </div>,
      );
    }
    return controls.length ? <div className="actions">{controls}</div> : null;
  }

  render() {
    const { user } = this.props;
    const { query, status, results, selectedId, detail, quote, rated, busy, error } = this.state;
    return (
      <section>
        <h1>Policies</h1>
        <form className="toolbar" onSubmit={(event) => this.search(event)} role="search">
          <Field label="Policy number or customer"><input value={query} onChange={this.change('query')} maxLength={80} /></Field>
          <Field label="Status"><Select value={status} onChange={this.change('status')} options={STATUSES} /></Field>
          <button type="submit" className="primary" disabled={busy}>Search</button>
        </form>
        {error && <p className="error" role="alert">{error}</p>}
        <DataTable
          columns={[
            { key: 'policy_no', label: 'Policy' },
            { key: 'customer_name', label: 'Customer' },
            { key: 'status', label: 'Status' },
            { key: 'term_start', label: 'From' },
            { key: 'term_end', label: 'To' },
            { key: 'premium_cents', label: 'Premium', numeric: true, render: (row) => money(row.premium_cents) },
          ]}
          rows={results || []}
          rowKey={(row) => row.policy_id}
          selectedKey={selectedId}
          onSelect={(row) => this.open(row.policy_id)}
          emptyText={results ? 'No policies match.' : 'Search to list policies.'}
        />

        {detail && (
          <div className="detail">
            <h2>{detail.policy.policy_no} <small>{detail.policy.status}</small></h2>
            <p>{detail.policy.customer_name} | {detail.policy.address_line}, {detail.policy.postcode} | {detail.policy.construction_type}, built {detail.policy.year_built}, flood zone {detail.policy.flood_zone}</p>
            <p>Term {detail.policy.term_start} to {detail.policy.term_end} | Sum insured {money(detail.policy.sum_insured_cents)} | Deductible {money(detail.policy.deductible_cents)} | Premium {money(detail.policy.premium_cents)} | Version {detail.policy.version}</p>
            {this.renderActions(detail.policy)}
            <h3>History</h3>
            <DataTable
              columns={[{ key: 'created_at', label: 'When' }, { key: 'event_type', label: 'Event' }, { key: 'actor', label: 'By' }, { key: 'detail', label: 'Detail' }]}
              rows={detail.events}
              rowKey={(row) => `${row.created_at}-${row.event_type}-${row.detail}`}
            />
            <h3>Invoices</h3>
            <DataTable
              columns={[
                { key: 'invoice_no', label: 'Invoice' }, { key: 'due_date', label: 'Due' }, { key: 'status', label: 'Status' },
                { key: 'amount_cents', label: 'Amount', numeric: true, render: (row) => money(row.amount_cents) },
                { key: 'paid_cents', label: 'Paid', numeric: true, render: (row) => money(row.paid_cents) },
              ]}
              rows={detail.invoices}
              rowKey={(row) => row.invoice_id}
            />
          </div>
        )}

        {can(user, 'policy.write') && (
          <form className="inline-form" onSubmit={(event) => this.rateQuote(event)}>
            <h2>New quote</h2>
            <Field label="Customer id"><input type="number" min={1} value={quote.customerId} onChange={this.changeIn('quote', 'customerId')} required /></Field>
            <Field label="Property id"><input type="number" min={1} value={quote.propertyId} onChange={this.changeIn('quote', 'propertyId')} required /></Field>
            <Field label="Sum insured" hint="Up to 5,000,000.00"><input value={quote.sumInsured} onChange={this.changeIn('quote', 'sumInsured')} required /></Field>
            <Field label="Deductible"><Select value={quote.deductible} onChange={this.changeIn('quote', 'deductible')} options={DEDUCTIBLES} /></Field>
            <Field label="Term start" hint="YYYY-MM-DD"><input value={quote.termStart} onChange={this.changeIn('quote', 'termStart')} required placeholder="2026-12-22" /></Field>
            <button type="submit" disabled={busy}>Rate quote</button>
            {rated && (
              <div className="worksheet" aria-live="polite">
                <h3>Quote worksheet</h3>
                <p>Premium {money(rated.premiumCents)} for {rated.termStart} to {rated.termEnd}. Prior claims counted: {rated.priorClaimCount}.</p>
                <table className="data">
                  <thead><tr><th scope="col">Factor</th><th scope="col" className="num">Value</th></tr></thead>
                  <tbody>
                    {Object.keys(FACTOR_LABELS).map((name) => (
                      <tr key={name}><td>{FACTOR_LABELS[name]}</td><td className="num">{rated.factors[name]} bp ({(rated.factors[name] / 100).toFixed(2)}%)</td></tr>
                    ))}
                  </tbody>
                </table>
                {rated.referred && <p className="warn">Referral required: {rated.referralReasons.join('; ')}</p>}
                <button type="button" className="primary" disabled={busy} onClick={() => this.saveQuote()}>Save quote</button>
              </div>
            )}
          </form>
        )}
      </section>
    );
  }
}

export default connect((state) => ({ user: state.session.user }))(PoliciesView);
