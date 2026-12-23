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

const INVOICE_STATUSES = [['', 'Any status'], ['OPEN', 'Open'], ['OVERDUE', 'Overdue'], ['PAID', 'Paid']];
const METHODS = [['CARD', 'Card'], ['BANK', 'Bank transfer'], ['CHEQUE', 'Cheque'], ['CASH', 'Cash']];
const BLANK_PAYMENT = { amount: '', method: 'BANK' };
const BLANK_REFUND = { policyId: '', amount: '', reason: '', approverUsername: '', approverPassword: '' };

class BillingView extends ViewBase {
  constructor(props) {
    super(props);
    this.state = {
      status: '', invoices: null, selectedId: null, payment: { ...BLANK_PAYMENT },
      refund: { ...BLANK_REFUND }, month: '', commission: null,
      busy: false, error: '', message: '',
    };
  }

  api(method, path, body, options) {
    return this.props.dispatch(apiRequest(method, path, body, options));
  }

  search(event) {
    if (event) event.preventDefault();
    const { status } = this.state;
    this.run(() => this.api('GET', `/invoices?limit=100${status ? `&status=${status}` : ''}`), (invoices) => this.setState({ invoices }));
  }

  recordPayment(event) {
    event.preventDefault();
    const { selectedId, payment } = this.state;
    this.run(() => this.api('POST', `/invoices/${selectedId}/payments`, payment), (result) => {
      this.props.dispatch(notify('info', `Payment recorded. Invoice is now ${result.status}.`));
      this.setState({ payment: { ...BLANK_PAYMENT } });
      this.search();
    });
  }

  issueRefund(event) {
    event.preventDefault();
    const { refund } = this.state;
    const body = withApprover({ amount: refund.amount, reason: refund.reason }, refund.approverUsername, refund.approverPassword);
    this.run(() => this.api('POST', `/policies/${refund.policyId}/refunds`, body, { approverCredentials: Boolean(refund.approverUsername) }), (result) => {
      this.props.dispatch(notify('info', `Refund of ${money(result.refundedCents)} recorded (approval: ${result.approvedBy}).`));
      this.setState({ refund: { ...BLANK_REFUND } });
    });
  }

  loadCommission(event) {
    event.preventDefault();
    const { month } = this.state;
    this.run(() => this.api('GET', `/billing/commission?month=${encodeURIComponent(month)}`), (commission) => this.setState({ commission }));
  }

  render() {
    const { user } = this.props;
    const { status, invoices, selectedId, payment, refund, month, commission, busy, error } = this.state;
    const selected = (invoices || []).find((inv) => inv.invoice_id === selectedId);
    return (
      <section>
        <h1>Billing</h1>
        <form className="toolbar" onSubmit={(event) => this.search(event)} role="search">
          <Field label="Invoice status"><Select value={status} onChange={this.change('status')} options={INVOICE_STATUSES} /></Field>
          <button type="submit" className="primary" disabled={busy}>List invoices</button>
        </form>
        {error && <p className="error" role="alert">{error}</p>}
        <DataTable
          columns={[
            { key: 'invoice_no', label: 'Invoice' },
            { key: 'policy_no', label: 'Policy' },
            { key: 'due_date', label: 'Due' },
            { key: 'status', label: 'Status' },
            { key: 'amount_cents', label: 'Amount', numeric: true, render: (row) => money(row.amount_cents) },
            { key: 'paid_cents', label: 'Paid', numeric: true, render: (row) => money(row.paid_cents) },
            { key: 'balance', label: 'Balance', numeric: true, render: (row) => money(row.amount_cents - row.paid_cents) },
          ]}
          rows={invoices || []}
          rowKey={(row) => row.invoice_id}
          selectedKey={selectedId}
          onSelect={(row) => this.setState({ selectedId: row.invoice_id, payment: { ...BLANK_PAYMENT }, error: '' })}
          emptyText={invoices ? 'No invoices match.' : 'Choose a filter and list invoices.'}
        />

        {selected && can(user, 'billing.write') && (
          <form className="inline-form" onSubmit={(event) => this.recordPayment(event)}>
            <h2>Record payment for {selected.invoice_no}</h2>
            <p>Outstanding {money(selected.amount_cents - selected.paid_cents)}</p>
            <Field label="Amount"><input value={payment.amount} onChange={this.changeIn('payment', 'amount')} required /></Field>
            <Field label="Method"><Select value={payment.method} onChange={this.changeIn('payment', 'method')} options={METHODS} /></Field>
            <button type="submit" className="primary" disabled={busy}>Record payment</button>
          </form>
        )}

        {can(user, 'billing.write') && (
          <form className="inline-form" onSubmit={(event) => this.issueRefund(event)}>
            <h2>Refund</h2>
            <p className="hint">Refunds of 500.00 or more need a different supervisor to approve.</p>
            <Field label="Policy id"><input type="number" min={1} value={refund.policyId} onChange={this.changeIn('refund', 'policyId')} required /></Field>
            <Field label="Amount"><input value={refund.amount} onChange={this.changeIn('refund', 'amount')} required /></Field>
            <Field label="Reason"><input value={refund.reason} onChange={this.changeIn('refund', 'reason')} required maxLength={200} /></Field>
            <ApproverFields username={refund.approverUsername} password={refund.approverPassword} onUsername={this.changeIn('refund', 'approverUsername')} onPassword={this.changeIn('refund', 'approverPassword')} />
            <button type="submit" disabled={busy}>Issue refund</button>
          </form>
        )}

        <form className="inline-form" onSubmit={(event) => this.loadCommission(event)}>
          <h2>Commission by underwriter</h2>
          <Field label="Month" hint="YYYY-MM"><input value={month} onChange={this.change('month')} placeholder="2026-12" required /></Field>
          <button type="submit" disabled={busy}>Show commission</button>
          {commission && (
            <DataTable
              columns={[
                { key: 'underwriter', label: 'Underwriter' },
                { key: 'policies', label: 'Policies', numeric: true },
                { key: 'premiumCents', label: 'Premium', numeric: true, render: (row) => money(row.premiumCents) },
                { key: 'commissionCents', label: 'Commission (10%)', numeric: true, render: (row) => money(row.commissionCents) },
              ]}
              rows={commission}
              rowKey={(row) => row.underwriter}
              emptyText="No policies were bound in that month."
            />
          )}
        </form>
      </section>
    );
  }
}

export default connect((state) => ({ user: state.session.user }))(BillingView);
