'use strict';

import React from 'react';
import { connect } from 'react-redux';
import ViewBase from '../lib/ViewBase';
import { apiRequest } from '../lib/api';
import { can, text } from '../lib/format';
import { checkUploadFile, readFileAsBase64, fetchDocumentBlob, saveBlob } from '../lib/files';
import DataTable from '../components/DataTable';
import Field, { Select } from '../components/Field';
import { notify } from '../store/ui';

const SCOPES = [['customerId', 'Customer'], ['policyId', 'Policy'], ['claimId', 'Claim']];

/** Returns the query string for the chosen scope, or null when no id is given. */
export function scopeQuery(scope, id) {
  const value = String(id || '').trim();
  if (!/^\d+$/.test(value)) return null;
  return `${scope}=${value}`;
}

class DocumentsView extends ViewBase {
  constructor(props) {
    super(props);
    this.state = {
      scope: 'policyId', scopeId: '', documents: null,
      title: '', file: null, uploadKey: 0,
      templates: null, letters: null, letterPolicyId: '', draftTemplate: '',
      busy: false, error: '', message: '',
    };
  }

  componentDidMount() {
    super.componentDidMount();
    if (can(this.props.user, 'correspondence.write')) this.loadTemplates();
  }

  api(method, path, body) {
    return this.props.dispatch(apiRequest(method, path, body));
  }

  loadDocuments() {
    const query = scopeQuery(this.state.scope, this.state.scopeId);
    if (!query) {
      this.setState({ error: 'Enter a numeric customer, policy or claim id to list documents' });
      return;
    }
    this.run(() => this.api('GET', `/documents?${query}`), (documents) => this.setState({ documents }));
  }

  chooseFile(event) {
    const file = event.target.files && event.target.files[0];
    this.setState({ file: file || null, error: '' });
  }

  upload(event) {
    event.preventDefault();
    const { scope, scopeId, title, file } = this.state;
    const query = scopeQuery(scope, scopeId);
    if (!query) {
      this.setState({ error: 'Choose a customer, policy or claim id before uploading' });
      return;
    }
    if (!title.trim()) {
      this.setState({ error: 'Enter a title for the document' });
      return;
    }
    const problem = checkUploadFile(file);
    if (problem) {
      this.setState({ error: problem });
      return;
    }
    const [owner, id] = query.split('=');
    this.run(async () => {
      const contentBase64 = await readFileAsBase64(file);
      const body = { title: title.trim(), fileName: file.name, contentType: file.type, contentBase64 };
      body[owner] = Number(id);
      return this.api('POST', '/documents', body);
    }, (result) => {
      this.props.dispatch(notify('info', `Stored ${result.documentNo}.`));
      this.setState({ title: '', file: null, uploadKey: this.state.uploadKey + 1 });
      this.loadDocuments();
    });
  }

  download(row) {
    const { token } = this.props;
    this.run(() => fetchDocumentBlob(token, row.document_id), (blob) => {
      saveBlob(row.file_name, blob);
      this.props.dispatch(notify('info', `Downloaded ${row.document_no}.`));
    });
  }

  loadTemplates() {
    this.run(() => this.api('GET', '/correspondence/templates'), (templates) => {
      this.setState({ templates, draftTemplate: templates.length ? templates[0].template_code : '' });
    });
  }

  loadLetters() {
    const query = scopeQuery('policyId', this.state.letterPolicyId);
    if (!query) {
      this.setState({ error: 'Enter a numeric policy id to list its letters' });
      return;
    }
    this.run(() => this.api('GET', `/correspondence?${query}`), (letters) => this.setState({ letters }));
  }

  draftLetter() {
    const { letterPolicyId, draftTemplate } = this.state;
    const policyId = Number(letterPolicyId);
    if (!/^\d+$/.test(String(letterPolicyId).trim()) || !draftTemplate) {
      this.setState({ error: 'Enter a numeric policy id and choose a template' });
      return;
    }
    this.run(() => this.api('POST', '/correspondence', { templateCode: draftTemplate, policyId }), (result) => {
      this.props.dispatch(notify('info', `Draft letter ${result.correspondenceId} created.`));
      this.loadLetters();
    });
  }

  sendLetter(row) {
    this.run(() => this.api('POST', `/correspondence/${row.correspondence_id}/send`), () => {
      this.props.dispatch(notify('info', 'Letter marked as sent. This is a local simulation; no e-mail was sent.'));
      this.loadLetters();
    });
  }

  renderDocuments() {
    const { scope, scopeId, documents, title, file, uploadKey, busy } = this.state;
    const canWrite = can(this.props.user, 'document.write');
    return (
      <section>
        <h2>Documents</h2>
        <div className="inline-form">
          <Field label="Scope"><Select value={scope} onChange={this.change('scope')} options={SCOPES} /></Field>
          <Field label="Id"><input value={scopeId} onChange={this.change('scopeId')} inputMode="numeric" /></Field>
          <button type="button" disabled={busy} onClick={() => this.loadDocuments()}>List documents</button>
        </div>
        <DataTable
          columns={[
            { key: 'document_no', label: 'Number' },
            { key: 'title', label: 'Title' },
            { key: 'file_name', label: 'File' },
            { key: 'content_type', label: 'Type' },
            { key: 'size_bytes', label: 'Bytes', numeric: true },
            { key: 'uploaded_by', label: 'Uploaded by', render: (r) => text(r.uploaded_by) },
            { key: 'uploaded_at', label: 'Uploaded' },
            {
              key: 'download', label: '',
              render: (r) => <button type="button" disabled={busy} onClick={() => this.download(r)}>Download</button>,
            },
          ]}
          rows={documents || []}
          rowKey={(r) => r.document_id}
          emptyText={documents ? 'No documents for this record.' : 'Choose a scope and id, then list documents.'}
        />
        {canWrite && (
          <form className="inline-form" key={uploadKey} onSubmit={(event) => this.upload(event)}>
            <h3>Upload a document</h3>
            <Field label="Title"><input value={title} onChange={this.change('title')} maxLength={120} required /></Field>
            <Field label="File" hint="PDF, PNG, JPEG or plain text. Maximum 2 MB.">
              <input type="file" accept="application/pdf,image/png,image/jpeg,text/plain" onChange={(event) => this.chooseFile(event)} />
            </Field>
            {file && <p className="hint">Selected: {file.name} ({file.size.toLocaleString('en-GB')} bytes)</p>}
            <button type="submit" className="primary" disabled={busy}>Upload</button>
          </form>
        )}
      </section>
    );
  }

  renderCorrespondence() {
    const { templates, letters, letterPolicyId, draftTemplate, busy } = this.state;
    const canWrite = can(this.props.user, 'correspondence.write');
    const templateOptions = (templates || []).map((t) => [t.template_code, t.title]);
    return (
      <section>
        <h2>Correspondence</h2>
        <p className="hint">Letters are drafted from fixed templates. Sending is a local simulation: no e-mail or post leaves the system.</p>
        <div className="inline-form">
          <Field label="Policy id"><input value={letterPolicyId} onChange={this.change('letterPolicyId')} inputMode="numeric" /></Field>
          <button type="button" disabled={busy} onClick={() => this.loadLetters()}>List letters</button>
        </div>
        <DataTable
          columns={[
            { key: 'correspondence_id', label: 'Id', numeric: true },
            { key: 'template_code', label: 'Template' },
            { key: 'status', label: 'Status' },
            { key: 'created_at', label: 'Created' },
            { key: 'sent_at', label: 'Sent', render: (r) => text(r.sent_at) },
            ...(canWrite ? [{
              key: 'send', label: '',
              render: (r) => (r.status === 'DRAFT'
                ? <button type="button" disabled={busy} onClick={() => this.sendLetter(r)}>Mark as sent (simulated)</button>
                : null),
            }] : []),
          ]}
          rows={letters || []}
          rowKey={(r) => r.correspondence_id}
          emptyText={letters ? 'No letters for this policy.' : 'Enter a policy id, then list letters.'}
        />
        {canWrite && templates && templates.length > 0 && (
          <div className="inline-form">
            <h3>Draft a letter</h3>
            <Field label="Template"><Select value={draftTemplate} onChange={this.change('draftTemplate')} options={templateOptions} /></Field>
            <button type="button" className="primary" disabled={busy} onClick={() => this.draftLetter()}>Create draft</button>
          </div>
        )}
      </section>
    );
  }

  render() {
    const { error } = this.state;
    return (
      <section>
        <h1>Documents and correspondence</h1>
        {error && <p className="error" role="alert">{error}</p>}
        {this.renderDocuments()}
        {this.renderCorrespondence()}
      </section>
    );
  }
}

export default connect((state) => ({ user: state.session.user, token: state.session.token }))(DocumentsView);
