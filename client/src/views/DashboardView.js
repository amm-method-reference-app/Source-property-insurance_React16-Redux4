'use strict';

import React from 'react';
import { connect } from 'react-redux';
import ViewBase from '../lib/ViewBase';
import { apiRequest } from '../lib/api';
import { money, errorText } from '../lib/format';

class DashboardView extends ViewBase {
  constructor(props) {
    super(props);
    this.state = { summary: null, busy: false, error: '', message: '' };
  }

  componentDidMount() {
    super.componentDidMount();
    this.load();
  }

  load() {
    this.run(() => this.props.dispatch(apiRequest('GET', '/reports/summary')), (summary) => this.setState({ summary }));
  }

  render() {
    const { summary, busy, error } = this.state;
    const byStatus = (summary && summary.policiesByStatus) || [];
    return (
      <section>
        <div className="toolbar">
          <h1>Dashboard</h1>
          <span className="spacer" />
          <button type="button" onClick={() => this.load()} disabled={busy}>Refresh</button>
        </div>
        {error && <p className="error" role="alert">{errorText({ message: error })}</p>}
        {summary && (
          <>
            <div className="tiles">
              {byStatus.map((row) => (
                <div className="tile" key={row.status}>
                  <span className="tile-value">{row.n}</span>
                  <span className="tile-label">Policies {row.status.toLowerCase()}</span>
                </div>
              ))}
              <div className="tile">
                <span className="tile-value">{summary.openClaims}</span>
                <span className="tile-label">Open claims</span>
              </div>
              <div className="tile">
                <span className="tile-value">{money(summary.outstandingReserveCents)}</span>
                <span className="tile-label">Outstanding reserves</span>
              </div>
              <div className="tile">
                <span className="tile-value">{summary.overdueInvoices}</span>
                <span className="tile-label">Overdue invoices</span>
              </div>
            </div>
            <h2>Latest batch jobs</h2>
            {summary.latestJobs.length === 0 ? (
              <p className="empty">No batch jobs have run yet.</p>
            ) : (
              <table className="data">
                <thead>
                  <tr><th scope="col">Job</th><th scope="col">Status</th><th scope="col">Started</th><th scope="col" className="num">Records</th><th scope="col">Message</th></tr>
                </thead>
                <tbody>
                  {summary.latestJobs.map((job) => (
                    <tr key={`${job.job_name}-${job.started_at}`}>
                      <td>{job.job_name}</td><td>{job.status}</td><td>{job.started_at}</td>
                      <td className="num">{job.records_processed}</td><td>{job.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="hint">Generated {summary.generatedAt}</p>
          </>
        )}
      </section>
    );
  }
}

export default connect()(DashboardView);
