'use strict';

import React from 'react';
import { connect } from 'react-redux';
import ViewBase from '../lib/ViewBase';
import { apiRequest } from '../lib/api';
import { money } from '../lib/format';
import { downloadCsv } from '../lib/download';
import DataTable from '../components/DataTable';
import Field, { Select } from '../components/Field';
import { notify } from '../store/ui';

const REPORTS = [
  { key: 'policies', label: 'Policy register', path: '/reports/policies', hasRange: true, statuses: ['', 'QUOTED', 'REFERRED', 'DECLINED', 'BOUND', 'CANCELLED', 'EXPIRED'] },
  { key: 'claims', label: 'Claims register', path: '/reports/claims', hasRange: true, statuses: ['', 'OPEN', 'ASSIGNED', 'RESERVED', 'FRAUD_REVIEW', 'SETTLED', 'CLOSED', 'DENIED'] },
  { key: 'aging', label: 'Receivables ageing', path: '/reports/aging', hasRange: false, statuses: [] },
];

class ReportsView extends ViewBase {
  constructor(props) {
    super(props);
    this.state = { report: 'policies', from: '', to: '', status: '', result: null, busy: false, error: '', message: '' };
  }

  runReport() {
    const { report, from, to, status } = this.state;
    const def = REPORTS.find((r) => r.key === report);
    const params = [];
    if (def.hasRange && from) params.push(`from=${encodeURIComponent(from)}`);
    if (def.hasRange && to) params.push(`to=${encodeURIComponent(to)}`);
    if (status) params.push(`status=${status}`);
    const qs = params.length ? `?${params.join('&')}` : '';
    this.run(() => this.props.dispatch(apiRequest('GET', `${def.path}${qs}`)), (result) => this.setState({ result }));
  }

  exportCsv() {
    const { result, report } = this.state;
    if (!result) return;
    downloadCsv(`${report}-report.csv`, result.csv);
    this.props.dispatch(notify('info', 'CSV downloaded. It contains a generated-at header line and synthetic data.'));
  }

  printResult() {
    if (!this.state.result) return;
    window.print();
  }

  columnsFor(report) {
    if (report === 'policies') {
      return [
        { key: 'policy_no', label: 'Policy' }, { key: 'customer', label: 'Customer', render: (r) => r.customer_name },
        { key: 'status', label: 'Status' }, { key: 'term_start', label: 'From' }, { key: 'term_end', label: 'To' },
        { key: 'premium_cents', label: 'Premium', numeric: true, render: (r) => money(r.premium_cents) },
      ];
    }
    if (report === 'claims') {
      return [
        { key: 'claim_no', label: 'Claim' }, { key: 'policy_no', label: 'Policy' }, { key: 'status', label: 'Status' },
        { key: 'loss_date', label: 'Loss' }, { key: 'reserve_cents', label: 'Reserve', numeric: true, render: (r) => money(r.reserve_cents) },
        { key: 'paid_cents', label: 'Paid', numeric: true, render: (r) => money(r.paid_cents) },
      ];
    }
    return [
      { key: 'invoice_no', label: 'Invoice' }, { key: 'policy_no', label: 'Policy' }, { key: 'due_date', label: 'Due' },
      { key: 'daysPast', label: 'Days past due', numeric: true }, { key: 'bucket', label: 'Bucket' },
      { key: 'balanceCents', label: 'Balance', numeric: true, render: (r) => money(r.balanceCents) },
    ];
  }

  render() {
    const { report, from, to, status, result, busy, error } = this.state;
    const def = REPORTS.find((r) => r.key === report);
    return (
      <section>
        <h1>Reports</h1>
        <form className="toolbar" onSubmit={(event) => { event.preventDefault(); this.runReport(); }} role="search">
          <Field label="Report"><Select value={report} onChange={(e) => this.setState({ report: e.target.value, result: null, status: '' })} options={REPORTS.map((r) => [r.key, r.label])} /></Field>
          {def.hasRange && <Field label="From" hint="YYYY-MM-DD"><input value={from} onChange={this.change('from')} /></Field>}
          {def.hasRange && <Field label="To" hint="YYYY-MM-DD"><input value={to} onChange={this.change('to')} /></Field>}
          {def.statuses.length > 0 && <Field label="Status"><Select value={status} onChange={this.change('status')} options={def.statuses.map((s) => [s, s || 'Any status'])} /></Field>}
          <button type="submit" className="primary" disabled={busy}>Run report</button>
          <button type="button" disabled={!result} onClick={() => this.exportCsv()}>Export CSV</button>
          <button type="button" disabled={!result} onClick={() => this.printResult()}>Print / preview</button>
        </form>
        {error && <p className="error" role="alert">{error}</p>}
        {result && (
          <>
            <p className="hint">Generated {result.generatedAt} from synthetic demo data. {result.rows.length} row(s).</p>
            <DataTable columns={this.columnsFor(report)} rows={result.rows} rowKey={(row, i) => i} emptyText="No rows match these criteria." />
          </>
        )}
      </section>
    );
  }
}

export default connect()(ReportsView);
