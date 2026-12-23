'use strict';

import React from 'react';
import ReactDOM from 'react-dom';
import { act, Simulate } from 'react-dom/test-utils';
import ViewBase from '../../client/src/lib/ViewBase';
import Notice from '../../client/src/components/Notice';
import DataTable from '../../client/src/components/DataTable';
import ApproverFields, { withApprover } from '../../client/src/components/ApproverFields';
import { downloadCsv } from '../../client/src/lib/download';

let container;
beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
});
afterEach(() => {
  ReactDOM.unmountComponentAtNode(container);
  container.remove();
});

describe('Notice', () => {
  test('renders nothing without text', () => {
    act(() => { ReactDOM.render(<Notice kind="info" text="" />, container); });
    expect(container.innerHTML).toBe('');
  });

  test('errors are announced as alerts and other kinds as status messages', () => {
    act(() => { ReactDOM.render(<Notice kind="error" text="Failed" />, container); });
    expect(container.querySelector('[role="alert"]').textContent).toContain('Failed');
    act(() => { ReactDOM.render(<Notice kind="info" text="Saved" />, container); });
    expect(container.querySelector('[role="status"]').textContent).toContain('Saved');
  });

  test('the dismiss button calls the handler', () => {
    const onDismiss = jest.fn();
    act(() => { ReactDOM.render(<Notice kind="warn" text="Careful" onDismiss={onDismiss} />, container); });
    act(() => { container.querySelector('button').click(); });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe('DataTable', () => {
  const columns = [
    { key: 'name', label: 'Name' },
    { key: 'premium', label: 'Premium', numeric: true, render: (row) => `${row.premium}.00` },
  ];

  test('shows the empty message when there are no rows', () => {
    act(() => { ReactDOM.render(<DataTable columns={columns} rows={[]} rowKey={(r) => r.id} emptyText="Nothing here" />, container); });
    expect(container.querySelector('p.empty').textContent).toBe('Nothing here');
  });

  test('renders headers, cells and custom renderers', () => {
    const rows = [{ id: 1, name: 'Ada', premium: 120 }];
    act(() => { ReactDOM.render(<DataTable columns={columns} rows={rows} rowKey={(r) => r.id} />, container); });
    const headers = Array.from(container.querySelectorAll('th')).map((th) => th.textContent);
    expect(headers).toEqual(['Name', 'Premium']);
    const cells = Array.from(container.querySelectorAll('tbody td')).map((td) => td.textContent);
    expect(cells).toEqual(['Ada', '120.00']);
  });

  test('selectable rows open on click and on Enter or Space', () => {
    const onSelect = jest.fn();
    const rows = [{ id: 7, name: 'Grace', premium: 50 }];
    act(() => { ReactDOM.render(<DataTable columns={columns} rows={rows} rowKey={(r) => r.id} onSelect={onSelect} />, container); });
    const row = container.querySelector('tbody tr');
    expect(row.getAttribute('tabindex')).toBe('0');
    act(() => { row.click(); });
    act(() => { Simulate.keyDown(row, { key: 'Enter' }); });
    act(() => { Simulate.keyDown(row, { key: ' ' }); });
    act(() => { Simulate.keyDown(row, { key: 'a' }); });
    expect(onSelect).toHaveBeenCalledTimes(3);
    expect(onSelect).toHaveBeenCalledWith(rows[0]);
  });

  test('rows are not focusable when no selection handler is given', () => {
    act(() => { ReactDOM.render(<DataTable columns={columns} rows={[{ id: 1, name: 'A', premium: 1 }]} rowKey={(r) => r.id} />, container); });
    expect(container.querySelector('tbody tr').hasAttribute('tabindex')).toBe(false);
  });

  test('marks the selected row', () => {
    const rows = [{ id: 1, name: 'A', premium: 1 }, { id: 2, name: 'B', premium: 2 }];
    act(() => { ReactDOM.render(<DataTable columns={columns} rows={rows} rowKey={(r) => r.id} selectedKey={2} />, container); });
    const selected = container.querySelectorAll('tr.selected');
    expect(selected).toHaveLength(1);
    expect(selected[0].textContent).toContain('B');
  });
});

describe('ApproverFields', () => {
  test('adds approver credentials only when a username was typed', () => {
    expect(withApprover({ amount: '1.00' }, '', 'pw')).toEqual({ amount: '1.00' });
    expect(withApprover({ amount: '1.00' }, '  sup.novak ', 'pw')).toEqual({
      amount: '1.00', approverUsername: 'sup.novak', approverPassword: 'pw',
    });
  });

  test('the password input is masked and the legend reflects whether approval is required', () => {
    act(() => {
      ReactDOM.render(<ApproverFields username="" password="" onUsername={() => {}} onPassword={() => {}} required />, container);
    });
    expect(container.querySelector('legend').textContent).toContain('(required)');
    expect(container.querySelector('input[type="password"]')).not.toBeNull();
  });
});

describe('ViewBase.run', () => {
  class Probe extends ViewBase {
    constructor(props) {
      super(props);
      this.state = { busy: false, error: '', message: '' };
    }

    render() {
      return <span data-testid="error">{this.state.error}</span>;
    }
  }

  function mountProbe() {
    const ref = { current: null };
    act(() => { ReactDOM.render(<Probe ref={(instance) => { ref.current = instance; }} />, container); });
    return ref.current;
  }

  test('ignores a second submission while the first is still in flight', async () => {
    const probe = mountProbe();
    let resolveFirst;
    const first = jest.fn(() => new Promise((resolve) => { resolveFirst = resolve; }));
    const second = jest.fn(() => Promise.resolve('x'));
    let firstPromise;
    act(() => { firstPromise = probe.run(first); });
    await act(async () => { await probe.run(second); });
    expect(second).not.toHaveBeenCalled();
    await act(async () => {
      resolveFirst('done');
      await firstPromise;
    });
    expect(first).toHaveBeenCalledTimes(1);
  });

  test('a success passes the result to the callback and clears busy', async () => {
    const probe = mountProbe();
    const onSuccess = jest.fn();
    await act(async () => { await probe.run(() => Promise.resolve({ id: 9 }), onSuccess); });
    expect(onSuccess).toHaveBeenCalledWith({ id: 9 });
    expect(probe.state.busy).toBe(false);
    expect(probe.inFlight).toBe(false);
  });

  test('a failure shows its message inline and does not call the callback', async () => {
    const probe = mountProbe();
    const onSuccess = jest.fn();
    await act(async () => {
      await probe.run(() => Promise.reject(new Error('Payment exceeds the reserve')), onSuccess);
    });
    expect(onSuccess).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="error"]').textContent).toBe('Payment exceeds the reserve');
    expect(probe.inFlight).toBe(false);
  });

  test('after a failure the next submission is allowed again', async () => {
    const probe = mountProbe();
    await act(async () => { await probe.run(() => Promise.reject(new Error('x'))); });
    const retry = jest.fn(() => Promise.resolve('ok'));
    await act(async () => { await probe.run(retry); });
    expect(retry).toHaveBeenCalledTimes(1);
  });
});

describe('downloadCsv', () => {
  test('saves the CSV as a named blob download and removes the temporary link', () => {
    const createObjectURL = jest.fn(() => 'blob:test');
    const revokeObjectURL = jest.fn();
    global.URL.createObjectURL = createObjectURL;
    global.URL.revokeObjectURL = revokeObjectURL;
    const clicked = [];
    const original = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function click() { clicked.push(this.download); };
    try {
      downloadCsv('policies.csv', 'a,b\r\n1,2\r\n');
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(clicked).toEqual(['policies.csv']);
      expect(document.querySelectorAll('a[download]')).toHaveLength(0);
    } finally {
      HTMLAnchorElement.prototype.click = original;
      delete global.URL.createObjectURL;
      delete global.URL.revokeObjectURL;
    }
  });
});
