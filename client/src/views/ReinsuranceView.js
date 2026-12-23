'use strict';

import React from 'react';
import { connect } from 'react-redux';
import ViewBase from '../lib/ViewBase';
import { apiRequest } from '../lib/api';
import { can, money } from '../lib/format';
import { downloadCsv } from '../lib/download';
import DataTable from '../components/DataTable';
import Field from '../components/Field';
import { notify } from '../store/ui';

const BLANK_TREATY = { treatyCode: '', name: '', reinsurer: '', cessionPercent: '', limit: '', termStart: '', termEnd: '' };
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONEY = /^\d{1,9}(\.\d{1,2})?$/;

/** Returns a message when the treaty form is not valid, otherwise null. Mirrors the server rules. */
export function treatyProblem(form) {
  if (!/^[A-Z0-9-]{3,20}$/.test(form.treatyCode || '')) return 'Treaty code: 3-20 capitals, digits or dashes';
  if (!form.name || !form.name.trim()) return 'Enter a treaty name';
  if (!form.reinsurer || !form.reinsurer.trim()) return 'Enter the reinsurer';
  const percent = Number(form.cessionPercent);
  if (!Number.isInteger(percent) || percent < 1 || percent > 100) return 'Cession must be a whole percentage from 1 to 100';
  if (!MONEY.test(form.limit || '')) return 'Limit must be an amount such as 5000000.00';
  if (!DATE.test(form.termStart || '') || !DATE.test(form.termEnd || '')) return 'Dates must be in YYYY-MM-DD format';
  if (form.termEnd <= form.termStart) return 'The treaty end must be after its start';
  return null;
}

class ReinsuranceView extends ViewBase {
  constructor(props) {
    super(props);
    this.state = {
      treaties: null, cessions: null, form: { ...BLANK_TREATY },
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
    this.run(() => Promise.all([
      this.api('GET', '/reinsurance/treaties'),
      this.api('GET', '/reinsurance/cessions'),
    ]), ([treaties, cessions]) => this.setState({ treaties, cessions }));
  }

  createTreaty(event) {
    event.preventDefault();
    const { form } = this.state;
    const problem = treatyProblem(form);
    if (problem) {
      this.setState({ error: problem });
      return;
    }
    const body = {
      treatyCode: form.treatyCode,
      name: form.name.trim(),
      reinsurer: form.reinsurer.trim(),
      cessionPercent: Number(form.cessionPercent),
      limit: form.limit,
      termStart: form.termStart,
      termEnd: form.termEnd,
    };
    this.run(() => this.api('POST', '/reinsurance/treaties', body), () => {
      this.props.dispatch(notify('info', `Treaty ${body.treatyCode} created.`));
      this.setState({ form: { ...BLANK_TREATY } });
      this.loadAll();
    });
  }

  exportCsv() {
    const { cessions } = this.state;
    if (!cessions) return;
    downloadCsv('reinsurance-cessions.csv', cessions.csv);
    this.props.dispatch(notify('info', 'Cessions CSV downloaded. It contains synthetic data.'));
  }

  render() {
    const { user } = this.props;
    const { treaties, cessions, form, busy, error } = this.state;
    const canManage = can(user, 'treaty.manage');
    const set = (field) => this.changeIn('form', field);
    return (
      <section>
        <div className="toolbar">
          <h1>Reinsurance</h1>
          <span className="spacer" />
          <button type="button" onClick={() => this.loadAll()} disabled={busy}>Refresh</button>
          <button type="button" disabled={!cessions} onClick={() => this.exportCsv()}>Export cessions CSV</button>
        </div>
        {error && <p className="error" role="alert">{error}</p>}

        <h2>Treaties</h2>
        <DataTable
          columns={[
            { key: 'treaty_code', label: 'Code' },
            { key: 'name', label: 'Name' },
            { key: 'reinsurer', label: 'Reinsurer' },
            { key: 'cession_bp', label: 'Cession', numeric: true, render: (r) => `${(r.cession_bp / 100).toFixed(2)}%` },
            { key: 'limit_cents', label: 'Limit', numeric: true, render: (r) => money(r.limit_cents) },
            { key: 'term_start', label: 'From' },
            { key: 'term_end', label: 'To' },
            { key: 'is_active', label: 'Status', render: (r) => (r.is_active ? 'Active' : 'Inactive') },
          ]}
          rows={treaties || []}
          rowKey={(r) => r.treaty_id}
          emptyText={treaties ? 'No treaties recorded.' : 'Loading treaties...'}
        />

        {canManage && (
          <form className="inline-form" onSubmit={(event) => this.createTreaty(event)}>
            <h3>New treaty</h3>
            <Field label="Code" hint="e.g. QS-2027"><input value={form.treatyCode} onChange={set('treatyCode')} maxLength={20} required /></Field>
            <Field label="Name"><input value={form.name} onChange={set('name')} maxLength={80} required /></Field>
            <Field label="Reinsurer"><input value={form.reinsurer} onChange={set('reinsurer')} maxLength={80} required /></Field>
            <Field label="Cession %" hint="1 to 100"><input type="number" min={1} max={100} value={form.cessionPercent} onChange={set('cessionPercent')} required /></Field>
            <Field label="Limit" hint="Amount"><input value={form.limit} onChange={set('limit')} required /></Field>
            <Field label="Start" hint="YYYY-MM-DD"><input value={form.termStart} onChange={set('termStart')} required /></Field>
            <Field label="End" hint="YYYY-MM-DD"><input value={form.termEnd} onChange={set('termEnd')} required /></Field>
            <button type="submit" className="primary" disabled={busy}>Create treaty</button>
          </form>
        )}

        <h2>Cessions by treaty</h2>
        <p className="hint">{cessions ? `Generated ${cessions.generatedAt} from synthetic demo data.` : ''}</p>
        <DataTable
          columns={[
            { key: 'treaty_code', label: 'Treaty' },
            { key: 'name', label: 'Name' },
            { key: 'policies', label: 'Policies', numeric: true },
            { key: 'ceded_premium_cents', label: 'Ceded premium', numeric: true, render: (r) => money(r.ceded_premium_cents) },
            { key: 'ceded_sum_cents', label: 'Ceded sum insured', numeric: true, render: (r) => money(r.ceded_sum_cents) },
          ]}
          rows={cessions ? cessions.rows : []}
          rowKey={(r) => r.treaty_code}
          emptyText={cessions ? 'No policies are ceded to a treaty yet.' : 'Loading cessions...'}
        />
      </section>
    );
  }
}

export default connect((state) => ({ user: state.session.user }))(ReinsuranceView);
