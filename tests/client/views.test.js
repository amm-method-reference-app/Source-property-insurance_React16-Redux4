'use strict';

import React from 'react';
import ReactDOM from 'react-dom';
import { Provider } from 'react-redux';
import { act, Simulate } from 'react-dom/test-utils';
import { createAppStore } from '../../client/src/store';
import { signedIn } from '../../client/src/store/session';
import UnderwritingView, { moratoriumProblem } from '../../client/src/views/UnderwritingView';
import ReinsuranceView, { treatyProblem } from '../../client/src/views/ReinsuranceView';
import DocumentsView, { scopeQuery } from '../../client/src/views/DocumentsView';
import WorkflowView, { taskProblem } from '../../client/src/views/WorkflowView';
import { checkUploadFile, MAX_UPLOAD_BYTES } from '../../client/src/lib/files';
import { NAV_ITEMS } from '../../client/src/lib/permissions';

const FULL = [
  'underwriting.read', 'moratorium.manage', 'rating.manage', 'policy.refer',
  'reinsurance.read', 'treaty.manage', 'document.read', 'document.write',
  'correspondence.write', 'workflow.use',
];
const READ_ONLY = ['underwriting.read', 'reinsurance.read', 'document.read'];

let container;
let store;
let calls;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  calls = [];
});
afterEach(() => {
  ReactDOM.unmountComponentAtNode(container);
  container.remove();
  delete global.fetch;
});

/** Mocks fetch with a map of "METHOD /path" to JSON bodies; records every call. */
function mockApi(routes) {
  global.fetch = jest.fn((url, init = {}) => {
    const method = init.method || 'GET';
    const path = String(url).replace(/^\/api/, '');
    calls.push({ method, path, body: init.body ? JSON.parse(init.body) : undefined });
    const key = `${method} ${path}`;
    const hit = routes[key] !== undefined ? routes[key] : routes[`${method} ${path.split('?')[0]}`];
    if (hit === undefined) {
      return Promise.resolve({ ok: false, status: 404, text: () => Promise.resolve(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Not found' } })) });
    }
    return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(JSON.stringify(hit)) });
  });
}

function mount(View, permissions) {
  store = createAppStore();
  store.dispatch(signedIn('token-1', { username: 'tester', fullName: 'Test User', role: 'TEST', permissions }));
  act(() => {
    ReactDOM.render(<Provider store={store}><View /></Provider>, container);
  });
}

async function settle() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

const buttonLabels = () => Array.from(container.querySelectorAll('button')).map((b) => b.textContent);

describe('navigation', () => {
  test('the new areas are listed and gated by permission', () => {
    const byKey = (key) => NAV_ITEMS.find((item) => item.key === key);
    expect(byKey('underwriting').anyOf).toEqual(['underwriting.read']);
    expect(byKey('reinsurance').anyOf).toEqual(['reinsurance.read']);
    expect(byKey('documents').anyOf).toEqual(['document.read']);
    expect(byKey('workflow').anyOf).toEqual(['workflow.use']);
  });
});

describe('file upload checks', () => {
  test('accepts a small allowed file', () => {
    expect(checkUploadFile({ type: 'application/pdf', size: 1000 })).toBeNull();
  });

  test('rejects a missing, disallowed, oversized or empty file', () => {
    expect(checkUploadFile(null)).toMatch(/Choose a file/);
    expect(checkUploadFile({ type: 'application/x-msdownload', size: 10 })).toMatch(/not allowed/);
    expect(checkUploadFile({ type: 'image/png', size: MAX_UPLOAD_BYTES + 1 })).toMatch(/larger than 2 MB/);
    expect(checkUploadFile({ type: 'text/plain', size: 0 })).toMatch(/empty/);
  });
});

describe('form checks', () => {
  test('moratorium form needs dates, an ordered range, a reason and a target area', () => {
    const ok = { postcodePrefix: 'NX3', floodZone: '', fromDate: '2027-01-01', toDate: '2027-03-01', reason: 'Storm' };
    expect(moratoriumProblem(ok)).toBeNull();
    expect(moratoriumProblem({ ...ok, fromDate: '1/1/2027' })).toMatch(/YYYY-MM-DD/);
    expect(moratoriumProblem({ ...ok, toDate: '2026-12-01' })).toMatch(/before/);
    expect(moratoriumProblem({ ...ok, reason: ' ' })).toMatch(/reason/);
    expect(moratoriumProblem({ ...ok, postcodePrefix: '' })).toMatch(/postcode prefix, a flood zone/);
  });

  test('treaty form mirrors the server rules', () => {
    const ok = { treatyCode: 'QS-2027', name: 'Quota share', reinsurer: 'Synthetic Re', cessionPercent: '30', limit: '5000000.00', termStart: '2027-01-01', termEnd: '2027-12-31' };
    expect(treatyProblem(ok)).toBeNull();
    expect(treatyProblem({ ...ok, treatyCode: 'x' })).toMatch(/Treaty code/);
    expect(treatyProblem({ ...ok, cessionPercent: '150' })).toMatch(/1 to 100/);
    expect(treatyProblem({ ...ok, limit: '12.345' })).toMatch(/Limit/);
    expect(treatyProblem({ ...ok, termEnd: '2027-01-01' })).toMatch(/after its start/);
  });

  test('task form needs a title, an assignee and a dated due day', () => {
    const ok = { title: 'Call back', assigneeUserId: '3', dueDate: '2027-01-15' };
    expect(taskProblem(ok)).toBeNull();
    expect(taskProblem({ ...ok, title: '' })).toMatch(/title/);
    expect(taskProblem({ ...ok, assigneeUserId: '' })).toMatch(/who/);
    expect(taskProblem({ ...ok, dueDate: 'soon' })).toMatch(/YYYY-MM-DD/);
  });

  test('scope query accepts only numeric ids', () => {
    expect(scopeQuery('policyId', '42')).toBe('policyId=42');
    expect(scopeQuery('policyId', '4 2')).toBeNull();
    expect(scopeQuery('claimId', '')).toBeNull();
    expect(scopeQuery('customerId', '1; DROP')).toBeNull();
  });
});

describe('UnderwritingView', () => {
  const routes = {
    'GET /underwriting/moratoriums': [
      { moratorium_id: 1, postcode_prefix: 'NX3', flood_zone: null, from_date: '2027-01-01', to_date: '2027-03-01', reason: 'Storm', is_active: 1, created_by: 'sup' },
      { moratorium_id: 2, postcode_prefix: null, flood_zone: 'HIGH', from_date: '2026-01-01', to_date: '2026-02-01', reason: 'Old', is_active: 0, created_by: 'sup' },
    ],
    'GET /underwriting/referrals': [
      { policy_id: 9, policy_no: 'PI-000009', customer_name: 'Ada Example', sum_insured_cents: 90000000, premium_cents: 123400, term_start: '2027-01-01', version: 2 },
    ],
    'GET /underwriting/rating': [
      { factor_type: 'CONSTRUCTION', factor_key: 'BRICK', basis_points: 12, updated_by: null, updated_at: null },
    ],
  };

  test('shows referrals, moratoriums and rating factors with management controls', async () => {
    mockApi(routes);
    mount(UnderwritingView, FULL);
    await settle();
    expect(container.textContent).toContain('PI-000009');
    expect(container.textContent).toContain('900,000.00');
    expect(container.textContent).toContain('NX3');
    expect(container.textContent).toContain('BRICK');
    const labels = buttonLabels();
    expect(labels).toContain('Approve');
    expect(labels).toContain('Decline');
    expect(labels).toContain('Create moratorium');
    expect(labels.filter((l) => l === 'Lift')).toHaveLength(1);
    expect(labels).toContain('Edit');
  });

  test('a read-only user sees the data but none of the change controls', async () => {
    mockApi(routes);
    mount(UnderwritingView, READ_ONLY);
    await settle();
    expect(container.textContent).toContain('PI-000009');
    const labels = buttonLabels();
    ['Approve', 'Decline', 'Create moratorium', 'Lift', 'Edit'].forEach((label) => expect(labels).not.toContain(label));
  });

  test('lifting a moratorium posts to the lift endpoint and reloads', async () => {
    mockApi({ ...routes, 'POST /underwriting/moratoriums/1/lift': { moratoriumId: 1, active: false } });
    mount(UnderwritingView, FULL);
    await settle();
    const lift = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Lift');
    await act(async () => { Simulate.click(lift); });
    await settle();
    expect(calls.some((c) => c.method === 'POST' && c.path === '/underwriting/moratoriums/1/lift')).toBe(true);
  });

  test('an invalid moratorium is rejected in the browser without calling the API', async () => {
    mockApi(routes);
    mount(UnderwritingView, FULL);
    await settle();
    const before = calls.length;
    const form = container.querySelector('form');
    await act(async () => { Simulate.submit(form); });
    expect(container.querySelector('[role="alert"]').textContent).toMatch(/YYYY-MM-DD/);
    expect(calls.length).toBe(before);
  });

  test('saving a rating factor sends the new basis points', async () => {
    mockApi({ ...routes, 'PUT /underwriting/rating/CONSTRUCTION/BRICK': { factorType: 'CONSTRUCTION', factorKey: 'BRICK', basisPoints: 15 } });
    mount(UnderwritingView, FULL);
    await settle();
    await act(async () => { Simulate.click(Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Edit')); });
    const input = container.querySelector('input[type="number"]');
    await act(async () => { Simulate.change(input, { target: { value: '15' } }); });
    await act(async () => { Simulate.click(Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Save')); });
    await settle();
    const put = calls.find((c) => c.method === 'PUT');
    expect(put.path).toBe('/underwriting/rating/CONSTRUCTION/BRICK');
    expect(put.body).toEqual({ basisPoints: 15 });
  });
});

describe('ReinsuranceView', () => {
  const routes = {
    'GET /reinsurance/treaties': [
      { treaty_id: 1, treaty_code: 'QS-2027', name: 'Quota share', reinsurer: 'Synthetic Re', cession_bp: 3000, limit_cents: 500000000, term_start: '2027-01-01', term_end: '2027-12-31', is_active: 1 },
    ],
    'GET /reinsurance/cessions': {
      generatedAt: '2026-12-22T10:00:00.000Z',
      rows: [{ treaty_code: 'QS-2027', name: 'Quota share', policies: 12, ceded_premium_cents: 250000, ceded_sum_cents: 80000000 }],
      csv: 'treaty_code\r\nQS-2027\r\n',
    },
  };

  test('lists treaties and cessions; the create form needs treaty.manage', async () => {
    mockApi(routes);
    mount(ReinsuranceView, ['reinsurance.read', 'treaty.manage']);
    await settle();
    expect(container.textContent).toContain('Synthetic Re');
    expect(container.textContent).toContain('30.00%');
    expect(container.textContent).toContain('2,500.00');
    expect(buttonLabels()).toContain('Create treaty');
  });

  test('a read-only user cannot see the create form', async () => {
    mockApi(routes);
    mount(ReinsuranceView, READ_ONLY);
    await settle();
    expect(buttonLabels()).not.toContain('Create treaty');
    expect(container.querySelector('form')).toBeNull();
  });

  test('an invalid treaty is stopped before any request is made', async () => {
    mockApi(routes);
    mount(ReinsuranceView, FULL);
    await settle();
    const before = calls.length;
    await act(async () => { Simulate.submit(container.querySelector('form')); });
    expect(container.querySelector('[role="alert"]').textContent).toMatch(/Treaty code/);
    expect(calls.length).toBe(before);
  });

  test('the export button is enabled once cessions are loaded', async () => {
    mockApi(routes);
    mount(ReinsuranceView, READ_ONLY);
    await settle();
    const exportButton = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Export cessions CSV');
    expect(exportButton.disabled).toBe(false);
  });

  test('shows empty states when nothing is recorded', async () => {
    mockApi({ 'GET /reinsurance/treaties': [], 'GET /reinsurance/cessions': { generatedAt: 'x', rows: [], csv: '' } });
    mount(ReinsuranceView, READ_ONLY);
    await settle();
    expect(container.textContent).toContain('No treaties recorded.');
    expect(container.textContent).toContain('No policies are ceded');
  });
});

describe('DocumentsView', () => {
  const templates = [{ template_code: 'RENEWAL', title: 'Renewal notice', body: 'Dear {{name}}' }];

  test('upload and draft controls are hidden for a read-only user', async () => {
    mockApi({ 'GET /correspondence/templates': templates });
    mount(DocumentsView, READ_ONLY);
    await settle();
    expect(buttonLabels()).not.toContain('Upload');
    expect(buttonLabels()).not.toContain('Create draft');
    expect(container.querySelector('input[type="file"]')).toBeNull();
    expect(calls.some((c) => c.path === '/correspondence/templates')).toBe(false);
  });

  test('a writer sees the upload form and the template list', async () => {
    mockApi({ 'GET /correspondence/templates': templates });
    mount(DocumentsView, FULL);
    await settle();
    expect(container.querySelector('input[type="file"]')).not.toBeNull();
    expect(buttonLabels()).toContain('Create draft');
    expect(container.textContent).toContain('Renewal notice');
  });

  test('listing without a numeric id is refused locally', async () => {
    mockApi({ 'GET /correspondence/templates': templates });
    mount(DocumentsView, FULL);
    await settle();
    const before = calls.length;
    const list = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'List documents');
    await act(async () => { Simulate.click(list); });
    expect(container.querySelector('[role="alert"]').textContent).toMatch(/numeric/);
    expect(calls.length).toBe(before);
  });

  test('lists documents for a policy and offers a download for each', async () => {
    mockApi({
      'GET /correspondence/templates': templates,
      'GET /documents': [{ document_id: 5, document_no: 'DOC-000005', title: 'Survey', file_name: 'survey.pdf', content_type: 'application/pdf', size_bytes: 2048, sha256: 'abc', uploaded_by: 'under.ellis', uploaded_at: '2026-12-01T10:00:00.000Z' }],
    });
    mount(DocumentsView, READ_ONLY);
    await settle();
    const idInput = container.querySelector('input[inputmode="numeric"]');
    await act(async () => { Simulate.change(idInput, { target: { value: '7' } }); });
    await act(async () => { Simulate.click(Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'List documents')); });
    await settle();
    expect(calls.some((c) => c.path === '/documents?policyId=7')).toBe(true);
    expect(container.textContent).toContain('DOC-000005');
    expect(buttonLabels()).toContain('Download');
  });

  test('an upload with no file chosen is rejected before any request', async () => {
    mockApi({ 'GET /correspondence/templates': templates });
    mount(DocumentsView, FULL);
    await settle();
    const idInput = container.querySelector('input[inputmode="numeric"]');
    await act(async () => { Simulate.change(idInput, { target: { value: '7' } }); });
    const titleInput = container.querySelector('form input[maxlength="120"]');
    await act(async () => { Simulate.change(titleInput, { target: { value: 'Survey' } }); });
    const before = calls.length;
    await act(async () => { Simulate.submit(container.querySelector('form')); });
    expect(container.querySelector('[role="alert"]').textContent).toMatch(/Choose a file/);
    expect(calls.length).toBe(before);
  });

  test('a disallowed file type is rejected before it is read or sent', async () => {
    mockApi({ 'GET /correspondence/templates': templates });
    mount(DocumentsView, FULL);
    await settle();
    await act(async () => { Simulate.change(container.querySelector('input[inputmode="numeric"]'), { target: { value: '7' } }); });
    await act(async () => { Simulate.change(container.querySelector('form input[maxlength="120"]'), { target: { value: 'Tool' } }); });
    const fileInput = container.querySelector('input[type="file"]');
    await act(async () => { Simulate.change(fileInput, { target: { files: [{ name: 'a.exe', type: 'application/x-msdownload', size: 100 }] } }); });
    const before = calls.length;
    await act(async () => { Simulate.submit(container.querySelector('form')); });
    expect(container.querySelector('[role="alert"]').textContent).toMatch(/not allowed/);
    expect(calls.length).toBe(before);
  });

  test('draft letters can be marked as sent and say it is a simulation', async () => {
    mockApi({
      'GET /correspondence/templates': templates,
      'GET /correspondence': [{ correspondence_id: 3, template_code: 'RENEWAL', status: 'DRAFT', created_by: 'under.ellis', created_at: '2026-12-01T10:00:00.000Z', sent_at: null, body: 'x' }],
      'POST /correspondence/3/send': { correspondenceId: 3, status: 'SENT', sentAt: '2026-12-22T10:00:00.000Z' },
    });
    mount(DocumentsView, FULL);
    await settle();
    const inputs = container.querySelectorAll('input[inputmode="numeric"]');
    await act(async () => { Simulate.change(inputs[1], { target: { value: '7' } }); });
    await act(async () => { Simulate.click(Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'List letters')); });
    await settle();
    const send = Array.from(container.querySelectorAll('button')).find((b) => /Mark as sent/.test(b.textContent));
    expect(send.textContent).toContain('simulated');
    await act(async () => { Simulate.click(send); });
    await settle();
    expect(calls.some((c) => c.method === 'POST' && c.path === '/correspondence/3/send')).toBe(true);
  });
});

describe('WorkflowView', () => {
  const tasks = [
    { task_id: 1, title: 'Chase survey', detail: null, due_date: '2026-12-01', status: 'OPEN', entity_type: 'POLICY', entity_ref: 'PI-000009', assignee_username: 'under.ellis', assignee_name: 'Ellis', created_by: 'sup', created_at: 'x', completed_at: null, overdue: 1 },
    { task_id: 2, title: 'Call customer', detail: null, due_date: '2027-02-01', status: 'OPEN', entity_type: null, entity_ref: null, assignee_username: 'under.ellis', assignee_name: 'Ellis', created_by: 'sup', created_at: 'x', completed_at: null, overdue: 0 },
  ];
  const routes = {
    'GET /workflow/tasks': tasks,
    'GET /workflow/assignees': [{ user_id: 3, username: 'under.ellis', full_name: 'Ellis' }],
    'GET /workflow/notifications': [
      { notification_id: 11, message: 'Task overdue', source: 'JOB', created_at: '2026-12-22T01:00:00.000Z', read_at: null },
      { notification_id: 12, message: 'Old news', source: 'JOB', created_at: '2026-12-01T01:00:00.000Z', read_at: '2026-12-02T01:00:00.000Z' },
    ],
  };

  test('overdue tasks carry a text label, not only a colour', async () => {
    mockApi(routes);
    mount(WorkflowView, ['workflow.use']);
    await settle();
    const rows = container.querySelectorAll('tbody tr');
    const overdueRow = Array.from(rows).find((r) => r.textContent.includes('Chase survey'));
    const onTimeRow = Array.from(rows).find((r) => r.textContent.includes('Call customer'));
    expect(overdueRow.textContent).toContain('Overdue');
    expect(onTimeRow.textContent).not.toContain('Overdue');
  });

  test('a user without workflow.use cannot complete or create tasks', async () => {
    mockApi(routes);
    mount(WorkflowView, ['document.read']);
    await settle();
    expect(buttonLabels()).not.toContain('Complete');
    expect(buttonLabels()).not.toContain('Create task');
    expect(buttonLabels()).not.toContain('Add note');
    expect(calls).toHaveLength(0);
  });

  test('completing a task posts to the complete endpoint', async () => {
    mockApi({ ...routes, 'POST /workflow/tasks/1/complete': { taskId: 1, status: 'DONE' } });
    mount(WorkflowView, ['workflow.use']);
    await settle();
    const complete = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Complete');
    await act(async () => { Simulate.click(complete); });
    await settle();
    expect(calls.some((c) => c.method === 'POST' && c.path === '/workflow/tasks/1/complete')).toBe(true);
  });

  test('only unread notifications offer a mark-read button', async () => {
    mockApi({ ...routes, 'POST /workflow/notifications/11/read': { notificationId: 11, readAt: 'now' } });
    mount(WorkflowView, ['workflow.use']);
    await settle();
    expect(buttonLabels().filter((l) => l === 'Mark read')).toHaveLength(1);
    await act(async () => { Simulate.click(Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Mark read')); });
    await settle();
    expect(calls.some((c) => c.method === 'POST' && c.path === '/workflow/notifications/11/read')).toBe(true);
  });

  test('an incomplete task is stopped in the browser', async () => {
    mockApi(routes);
    mount(WorkflowView, ['workflow.use']);
    await settle();
    const before = calls.length;
    const form = Array.from(container.querySelectorAll('form'))[0];
    await act(async () => { Simulate.submit(form); });
    expect(container.querySelector('[role="alert"]').textContent).toMatch(/title/);
    expect(calls.length).toBe(before);
  });

  test('the diary needs a record before it can be shown', async () => {
    mockApi(routes);
    mount(WorkflowView, ['workflow.use']);
    await settle();
    const before = calls.length;
    await act(async () => { Simulate.click(Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Show diary')); });
    expect(container.querySelector('[role="alert"]').textContent).toMatch(/record type/);
    expect(calls.length).toBe(before);
  });

  test('empty states are shown when there is nothing to list', async () => {
    mockApi({ 'GET /workflow/tasks': [], 'GET /workflow/assignees': [], 'GET /workflow/notifications': [] });
    mount(WorkflowView, ['workflow.use']);
    await settle();
    expect(container.textContent).toContain('No open tasks.');
    expect(container.textContent).toContain('No notifications.');
  });
});
