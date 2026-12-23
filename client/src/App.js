'use strict';

import React from 'react';
import { connect } from 'react-redux';
import Notice from './components/Notice';
import LoginView from './views/LoginView';
import AccountView from './views/AccountView';
import DashboardView from './views/DashboardView';
import CustomersView from './views/CustomersView';
import PoliciesView from './views/PoliciesView';
import ClaimsView from './views/ClaimsView';
import BillingView from './views/BillingView';
import ReportsView from './views/ReportsView';
import AdminView from './views/AdminView';
import UnderwritingView from './views/UnderwritingView';
import ReinsuranceView from './views/ReinsuranceView';
import DocumentsView from './views/DocumentsView';
import WorkflowView from './views/WorkflowView';
import { visibleNavItems } from './lib/permissions';
import { signOut } from './store/actions';
import { dismissNotice } from './store/ui';

const VIEWS = {
  dashboard: DashboardView,
  customers: CustomersView,
  policies: PoliciesView,
  claims: ClaimsView,
  billing: BillingView,
  underwriting: UnderwritingView,
  reinsurance: ReinsuranceView,
  documents: DocumentsView,
  workflow: WorkflowView,
  reports: ReportsView,
  admin: AdminView,
  account: AccountView,
};

/** Application shell: shows the login screen until a session exists, then the navigation and the active view. */
class App extends React.Component {
  constructor(props) {
    super(props);
    this.state = { view: 'dashboard' };
  }

  render() {
    const { session, notice, dispatch } = this.props;
    const dismiss = () => dispatch(dismissNotice());
    if (!session.token || !session.user) {
      return (
        <div className="login-page">
          <Notice kind={notice && notice.kind} text={notice && notice.text} onDismiss={dismiss} />
          <LoginView />
        </div>
      );
    }
    const user = session.user;
    const forced = user.mustChangePassword;
    const View = forced ? AccountView : VIEWS[this.state.view] || DashboardView;
    return (
      <div className="app">
        <header className="app-header">
          <strong>PropertyInsurance Demo</strong>
          <span className="badge">Synthetic data - not production</span>
          <span className="spacer" />
          <span>{user.fullName} ({user.roleName})</span>
          <button type="button" onClick={() => dispatch(signOut())}>Sign out</button>
        </header>
        <div className="app-body">
          <nav className="nav" aria-label="Main">
            {forced ? (
              <p className="hint">Change your temporary password to continue.</p>
            ) : (
              <ul>
                {visibleNavItems(user).map((item) => (
                  <li key={item.key}>
                    <button
                      type="button"
                      className={item.key === this.state.view ? 'nav-item active' : 'nav-item'}
                      aria-current={item.key === this.state.view ? 'page' : undefined}
                      onClick={() => this.setState({ view: item.key })}
                    >
                      {item.label}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </nav>
          <main className="main">
            <Notice kind={notice && notice.kind} text={notice && notice.text} onDismiss={dismiss} />
            <View />
          </main>
        </div>
      </div>
    );
  }
}

export default connect((state) => ({ session: state.session, notice: state.ui.notice }))(App);
