'use strict';

import React from 'react';
import { connect } from 'react-redux';
import ViewBase from '../lib/ViewBase';
import { apiRequest } from '../lib/api';
import { can, text } from '../lib/format';
import DataTable from '../components/DataTable';
import Field, { Select } from '../components/Field';
import { notify } from '../store/ui';

const ROLES = [
  ['ADMIN', 'System administrator'], ['UNDERWRITER', 'Underwriter'], ['CLAIMS_ADJUSTER', 'Claims adjuster'],
  ['BILLING_CLERK', 'Billing clerk'], ['SUPERVISOR', 'Supervisor'], ['VIEWER', 'Viewer'],
];
const BLANK_USER = { username: '', fullName: '', role: 'VIEWER' };

class AdminView extends ViewBase {
  constructor(props) {
    super(props);
    this.state = {
      tab: 'users', users: null, audit: null, auditFilters: { actor: '', action: '', outcome: '' },
      jobs: null, config: null, newUser: { ...BLANK_USER }, issued: null,
      busy: false, error: '', message: '',
    };
  }

  componentDidMount() {
    super.componentDidMount();
    this.switchTab(this.defaultTab());
  }

  defaultTab() {
    const user = this.props.user;
    if (can(user, 'admin.users')) return 'users';
    if (can(user, 'audit.read')) return 'audit';
    if (can(user, 'jobs.run')) return 'jobs';
    return 'config';
  }

  api(method, path, body) {
    return this.props.dispatch(apiRequest(method, path, body));
  }

  switchTab(tab) {
    this.setState({ tab, error: '', issued: null });
    if (tab === 'users') this.loadUsers();
    if (tab === 'audit') this.searchAudit();
    if (tab === 'jobs') this.loadJobs();
    if (tab === 'config') this.loadConfig();
  }

  loadUsers() {
    this.run(() => this.api('GET', '/admin/users'), (users) => this.setState({ users }));
  }

  searchAudit(event) {
    if (event) event.preventDefault();
    const f = this.state.auditFilters;
    const qs = Object.keys(f).filter((k) => f[k]).map((k) => `${k}=${encodeURIComponent(f[k])}`).join('&');
    this.run(() => this.api('GET', `/admin/audit${qs ? `?${qs}` : ''}`), (audit) => this.setState({ audit }));
  }

  loadJobs() {
    this.run(() => this.api('GET', '/admin/jobs'), (jobs) => this.setState({ jobs }));
  }

  runJob(name) {
    this.run(() => this.api('POST', `/admin/jobs/${name}/run`), (run) => {
      this.props.dispatch(notify(run.status === 'SUCCEEDED' ? 'info' : 'error', `${name}: ${run.status}. ${run.message}`));
      this.loadJobs();
    });
  }

  loadConfig() {
    this.run(() => this.api('GET', '/admin/config'), (config) => this.setState({ config }));
  }

  createUser(event) {
    event.preventDefault();
    const body = this.state.newUser;
    this.run(() => this.api('POST', '/admin/users', body), (issued) => {
      this.setState({ newUser: { ...BLANK_USER }, issued });
      this.loadUsers();
    });
  }

  resetPassword(user) {
    this.run(() => this.api('POST', `/admin/users/${user.user_id}/reset-password`), (issued) => {
      this.setState({ issued: { username: issued.username, temporaryPassword: issued.temporaryPassword } });
      this.loadUsers();
    });
  }

  setActive(user, active) {
    this.run(() => this.api('POST', `/admin/users/${user.user_id}/active`, { active }), () => {
      this.props.dispatch(notify('info', `${user.username} ${active ? 'enabled' : 'disabled'}.`));
      this.loadUsers();
    });
  }

  renderUsers() {
    const { users, newUser, issued, busy } = this.state;
    return (
      <>
        <DataTable
          columns={[
            { key: 'username', label: 'Username' }, { key: 'full_name', label: 'Name' }, { key: 'role_code', label: 'Role' },
            { key: 'is_active', label: 'Active', render: (u) => (u.is_active ? 'Yes' : 'No') },
            { key: 'locked_until', label: 'Locked until', render: (u) => text(u.locked_until) },
            {
              key: 'actions', label: '',
              render: (u) => (
                <span>
                  <button type="button" disabled={busy} onClick={() => this.resetPassword(u)}>Reset password</button>{' '}
                  <button type="button" disabled={busy} onClick={() => this.setActive(u, !u.is_active)}>{u.is_active ? 'Disable' : 'Enable'}</button>
                </span>
              ),
            },
          ]}
          rows={users || []}
          rowKey={(u) => u.user_id}
        />
        {issued && (
          <div className="notice notice-warn" role="status">
            Temporary password for <strong>{issued.username}</strong>: <code>{issued.temporaryPassword}</code>. Shown once; the user must change it at first sign-in.
          </div>
        )}
        <form className="inline-form" onSubmit={(event) => this.createUser(event)}>
          <h2>New user</h2>
          <Field label="Username"><input value={newUser.username} onChange={this.changeIn('newUser', 'username')} required maxLength={30} pattern="[a-z][a-z0-9._\-]{2,29}" /></Field>
          <Field label="Full name"><input value={newUser.fullName} onChange={this.changeIn('newUser', 'fullName')} required maxLength={80} /></Field>
          <Field label="Role"><Select value={newUser.role} onChange={this.changeIn('newUser', 'role')} options={ROLES} /></Field>
          <button type="submit" disabled={busy}>Create user</button>
        </form>
      </>
    );
  }

  renderAudit() {
    const { audit, auditFilters, busy } = this.state;
    const set = (field) => this.changeIn('auditFilters', field);
    return (
      <>
        <form className="toolbar" onSubmit={(event) => this.searchAudit(event)} role="search">
          <Field label="Actor"><input value={auditFilters.actor} onChange={set('actor')} maxLength={40} /></Field>
          <Field label="Action"><input value={auditFilters.action} onChange={set('action')} maxLength={40} /></Field>
          <Field label="Outcome"><Select value={auditFilters.outcome} onChange={set('outcome')} options={[['', 'Any'], ['SUCCESS', 'Success'], ['FAILURE', 'Failure'], ['DENIED', 'Denied']]} /></Field>
          <button type="submit" disabled={busy}>Search audit log</button>
        </form>
        <DataTable
          columns={[
            { key: 'occurred_at', label: 'When' }, { key: 'actor', label: 'Actor' }, { key: 'action', label: 'Action' },
            { key: 'entity_type', label: 'Entity' }, { key: 'entity_id', label: 'Id' }, { key: 'outcome', label: 'Outcome' },
            { key: 'detail', label: 'Detail' },
          ]}
          rows={audit || []}
          rowKey={(r) => r.audit_id}
          emptyText={audit ? 'No audit entries match.' : 'Search the audit log.'}
        />
      </>
    );
  }

  renderJobs() {
    const { jobs, busy } = this.state;
    if (!jobs) return <p className="empty">Loading jobs...</p>;
    return (
      <>
        <div className="toolbar">
          {jobs.jobs.map((job) => (
            <button key={job.name} type="button" disabled={busy} onClick={() => this.runJob(job.name)}>Run: {job.title}</button>
          ))}
        </div>
        <DataTable
          columns={[
            { key: 'run_id', label: 'Run' }, { key: 'job_name', label: 'Job' }, { key: 'requested_by', label: 'By' },
            { key: 'started_at', label: 'Started' }, { key: 'status', label: 'Status' },
            { key: 'records_processed', label: 'Records', numeric: true }, { key: 'message', label: 'Message' },
          ]}
          rows={jobs.history}
          rowKey={(r) => r.run_id}
          emptyText="No batch runs yet."
        />
      </>
    );
  }

  renderConfig() {
    const { config } = this.state;
    if (!config) return <p className="empty">Loading configuration...</p>;
    return (
      <DataTable
        columns={[{ key: 'name', label: 'Setting' }, { key: 'value', label: 'Value' }]}
        rows={Object.keys(config).map((name) => ({ name, value: String(config[name]) }))}
        rowKey={(r) => r.name}
      />
    );
  }

  render() {
    const { user } = this.props;
    const { tab, error } = this.state;
    const tabs = [];
    if (can(user, 'admin.users')) tabs.push(['users', 'Users']);
    if (can(user, 'audit.read')) tabs.push(['audit', 'Audit log']);
    if (can(user, 'jobs.run')) tabs.push(['jobs', 'Batch jobs']);
    tabs.push(['config', 'Configuration']);
    return (
      <section>
        <h1>Administration</h1>
        <div className="tabs" role="tablist">
          {tabs.map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key} className={tab === key ? 'tab active' : 'tab'} onClick={() => this.switchTab(key)}>{label}</button>
          ))}
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        {tab === 'users' && this.renderUsers()}
        {tab === 'audit' && this.renderAudit()}
        {tab === 'jobs' && this.renderJobs()}
        {tab === 'config' && this.renderConfig()}
      </section>
    );
  }
}

export default connect((state) => ({ user: state.session.user }))(AdminView);
