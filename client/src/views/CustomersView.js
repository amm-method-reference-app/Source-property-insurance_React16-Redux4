'use strict';

import React from 'react';
import { connect } from 'react-redux';
import ViewBase from '../lib/ViewBase';
import { apiRequest } from '../lib/api';
import { can, money, text } from '../lib/format';
import DataTable from '../components/DataTable';
import Field, { Select } from '../components/Field';
import { notify } from '../store/ui';

const CONSTRUCTION = [['BRICK', 'Brick'], ['STEEL', 'Steel'], ['MIXED', 'Mixed'], ['TIMBER', 'Timber']];
const FLOOD = [['LOW', 'Low'], ['MEDIUM', 'Medium'], ['HIGH', 'High']];
const BLANK_CUSTOMER = { fullName: '', email: '', phone: '', dateOfBirth: '' };
const BLANK_PROPERTY = { addressLine: '', city: '', postcode: '', constructionType: 'BRICK', yearBuilt: '', floodZone: 'LOW' };

class CustomersView extends ViewBase {
  constructor(props) {
    super(props);
    this.state = {
      query: '', results: null, selectedId: null, detail: null,
      newCustomer: { ...BLANK_CUSTOMER }, newProperty: { ...BLANK_PROPERTY },
      busy: false, error: '', message: '',
    };
  }

  search(event) {
    if (event) event.preventDefault();
    const q = this.state.query;
    this.run(() => this.props.dispatch(apiRequest('GET', `/customers?q=${encodeURIComponent(q)}`)), (results) => this.setState({ results }));
  }

  open(row) {
    this.run(() => this.props.dispatch(apiRequest('GET', `/customers/${row.customer_id}`)), (detail) => this.setState({ detail, selectedId: row.customer_id }));
  }

  reloadDetail() {
    if (this.state.selectedId) this.open({ customer_id: this.state.selectedId });
  }

  createCustomer(event) {
    event.preventDefault();
    const body = this.state.newCustomer;
    this.run(() => this.props.dispatch(apiRequest('POST', '/customers', body)), (result) => {
      this.props.dispatch(notify('info', `Created customer ${result.customerNo}.`));
      this.setState({ newCustomer: { ...BLANK_CUSTOMER } });
      this.open({ customer_id: result.customerId });
    });
  }

  addProperty(event) {
    event.preventDefault();
    const { selectedId, newProperty } = this.state;
    const body = { ...newProperty, yearBuilt: Number(newProperty.yearBuilt) };
    this.run(() => this.props.dispatch(apiRequest('POST', `/customers/${selectedId}/properties`, body)), () => {
      this.props.dispatch(notify('info', 'Property added.'));
      this.setState({ newProperty: { ...BLANK_PROPERTY } });
      this.reloadDetail();
    });
  }

  render() {
    const { user } = this.props;
    const { query, results, selectedId, detail, newCustomer, newProperty, busy, error } = this.state;
    return (
      <section>
        <h1>Customers and properties</h1>
        <form className="toolbar" onSubmit={(event) => this.search(event)} role="search">
          <Field label="Search by name or customer number">
            <input value={query} onChange={this.change('query')} maxLength={80} />
          </Field>
          <button type="submit" className="primary" disabled={busy}>Search</button>
        </form>
        {error && <p className="error" role="alert">{error}</p>}
        <DataTable
          columns={[
            { key: 'customer_no', label: 'Number' },
            { key: 'full_name', label: 'Name' },
            { key: 'email', label: 'Email' },
            { key: 'phone', label: 'Phone' },
          ]}
          rows={results || []}
          rowKey={(row) => row.customer_id}
          selectedKey={selectedId}
          onSelect={(row) => this.open(row)}
          emptyText={results ? 'No customers match that search.' : 'Enter a search to list customers.'}
        />

        {detail && (
          <div className="detail">
            <h2>{detail.customer.full_name} <small>{detail.customer.customer_no}</small></h2>
            <p>{text(detail.customer.email)} | {text(detail.customer.phone)} | DOB {text(detail.customer.date_of_birth)}</p>
            <h3>Properties</h3>
            <DataTable
              columns={[
                { key: 'property_id', label: 'ID' },
                { key: 'address_line', label: 'Address' },
                { key: 'postcode', label: 'Postcode' },
                { key: 'construction_type', label: 'Construction' },
                { key: 'year_built', label: 'Built' },
                { key: 'flood_zone', label: 'Flood zone' },
              ]}
              rows={detail.properties}
              rowKey={(row) => row.property_id}
            />
            <h3>Policies</h3>
            <DataTable
              columns={[
                { key: 'policy_no', label: 'Policy' },
                { key: 'status', label: 'Status' },
                { key: 'term_start', label: 'From' },
                { key: 'term_end', label: 'To' },
                { key: 'premium_cents', label: 'Premium', numeric: true, render: (row) => money(row.premium_cents) },
              ]}
              rows={detail.policies}
              rowKey={(row) => row.policy_id}
            />
            {can(user, 'customer.write') && (
              <form className="inline-form" onSubmit={(event) => this.addProperty(event)}>
                <h3>Add property</h3>
                <Field label="Address"><input value={newProperty.addressLine} onChange={this.changeIn('newProperty', 'addressLine')} required maxLength={120} /></Field>
                <Field label="City"><input value={newProperty.city} onChange={this.changeIn('newProperty', 'city')} required maxLength={60} /></Field>
                <Field label="Postcode"><input value={newProperty.postcode} onChange={this.changeIn('newProperty', 'postcode')} required maxLength={10} /></Field>
                <Field label="Construction">
                  <Select value={newProperty.constructionType} onChange={this.changeIn('newProperty', 'constructionType')} options={CONSTRUCTION} />
                </Field>
                <Field label="Year built" hint="1800 to 2026"><input type="number" min={1800} max={2026} value={newProperty.yearBuilt} onChange={this.changeIn('newProperty', 'yearBuilt')} required /></Field>
                <Field label="Flood zone"><Select value={newProperty.floodZone} onChange={this.changeIn('newProperty', 'floodZone')} options={FLOOD} /></Field>
                <button type="submit" disabled={busy}>Add property</button>
              </form>
            )}
          </div>
        )}

        {can(user, 'customer.write') && (
          <form className="inline-form" onSubmit={(event) => this.createCustomer(event)}>
            <h2>New customer</h2>
            <Field label="Full name"><input value={newCustomer.fullName} onChange={this.changeIn('newCustomer', 'fullName')} required maxLength={120} /></Field>
            <Field label="Email"><input type="email" value={newCustomer.email} onChange={this.changeIn('newCustomer', 'email')} required maxLength={120} /></Field>
            <Field label="Phone"><input value={newCustomer.phone} onChange={this.changeIn('newCustomer', 'phone')} maxLength={30} /></Field>
            <Field label="Date of birth" hint="YYYY-MM-DD"><input value={newCustomer.dateOfBirth} onChange={this.changeIn('newCustomer', 'dateOfBirth')} placeholder="1980-01-31" /></Field>
            <button type="submit" disabled={busy}>Create customer</button>
          </form>
        )}
      </section>
    );
  }
}

export default connect((state) => ({ user: state.session.user }))(CustomersView);
