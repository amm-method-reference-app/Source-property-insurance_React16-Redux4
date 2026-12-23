'use strict';

import React from 'react';
import { connect } from 'react-redux';
import ViewBase from '../lib/ViewBase';
import { apiRequest } from '../lib/api';
import { can, text } from '../lib/format';
import DataTable from '../components/DataTable';
import Field, { Select } from '../components/Field';
import { notify } from '../store/ui';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const BLANK_TASK = { title: '', detail: '', assigneeUserId: '', dueDate: '' };
const BLANK_DIARY = { entityType: '', entityRef: '', note: '', followUpDate: '' };

/** Returns a message when a task form is incomplete, otherwise null. */
export function taskProblem(form) {
  if (!form.title || !form.title.trim()) return 'Enter a task title';
  if (!/^\d+$/.test(String(form.assigneeUserId || ''))) return 'Choose who the task is for';
  if (!DATE.test(form.dueDate || '')) return 'The due date must be in YYYY-MM-DD format';
  return null;
}

class WorkflowView extends ViewBase {
  constructor(props) {
    super(props);
    this.state = {
      status: 'OPEN', tasks: null, assignees: null,
      task: { ...BLANK_TASK }, diary: { ...BLANK_DIARY },
      diaryEntries: null, diaryScope: { entityType: '', entityRef: '' },
      notifications: null,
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

  /** One request batch for the first paint. ViewBase.run allows only one action at a time. */
  loadAll(status = this.state.status) {
    if (!can(this.props.user, 'workflow.use')) return;
    this.run(() => Promise.all([
      this.api('GET', `/workflow/tasks?status=${status}`),
      this.api('GET', '/workflow/assignees'),
      this.api('GET', '/workflow/notifications'),
    ]), ([tasks, assignees, notifications]) => {
      this.setState({
        tasks, status, assignees, notifications,
        task: { ...this.state.task, assigneeUserId: assignees.length ? String(assignees[0].user_id) : '' },
      });
    });
  }

  loadTasks(status = this.state.status) {
    this.run(() => this.api('GET', `/workflow/tasks?status=${status}`), (tasks) => this.setState({ tasks, status }));
  }

  loadNotifications() {
    this.run(() => this.api('GET', '/workflow/notifications'), (notifications) => this.setState({ notifications }));
  }

  createTask(event) {
    event.preventDefault();
    const { task } = this.state;
    const problem = taskProblem(task);
    if (problem) {
      this.setState({ error: problem });
      return;
    }
    const body = {
      title: task.title.trim(),
      detail: task.detail.trim() || undefined,
      assigneeUserId: Number(task.assigneeUserId),
      dueDate: task.dueDate,
    };
    this.run(() => this.api('POST', '/workflow/tasks', body), () => {
      this.props.dispatch(notify('info', 'Task created.'));
      this.setState({ task: { ...BLANK_TASK, assigneeUserId: task.assigneeUserId } });
      this.loadTasks();
    });
  }

  completeTask(row) {
    this.run(() => this.api('POST', `/workflow/tasks/${row.task_id}/complete`), () => {
      this.props.dispatch(notify('info', 'Task completed.'));
      this.loadTasks();
    });
  }

  loadDiary() {
    const { entityType, entityRef } = this.state.diary;
    if (!entityType || !entityRef.trim()) {
      this.setState({ error: 'Choose a record type and enter its reference to view the diary' });
      return;
    }
    const query = `entityType=${encodeURIComponent(entityType)}&entityRef=${encodeURIComponent(entityRef.trim())}`;
    this.run(() => this.api('GET', `/workflow/diary?${query}`), (diaryEntries) => {
      this.setState({ diaryEntries, diaryScope: { entityType, entityRef: entityRef.trim() } });
    });
  }

  addDiary(event) {
    event.preventDefault();
    const { diary, diaryScope } = this.state;
    if (!diary.entityType || !diary.entityRef.trim() || !diary.note.trim()) {
      this.setState({ error: 'Choose a record type, enter its reference and write a note' });
      return;
    }
    if (diary.followUpDate && !DATE.test(diary.followUpDate)) {
      this.setState({ error: 'The follow-up date must be in YYYY-MM-DD format' });
      return;
    }
    const body = {
      entityType: diary.entityType,
      entityRef: diary.entityRef.trim(),
      note: diary.note.trim(),
      followUpDate: diary.followUpDate || undefined,
    };
    this.run(() => this.api('POST', '/workflow/diary', body), () => {
      this.props.dispatch(notify('info', 'Diary note added.'));
      this.setState({ diary: { ...BLANK_DIARY, entityType: diary.entityType, entityRef: diary.entityRef } });
      if (diaryScope.entityRef === body.entityRef && diaryScope.entityType === body.entityType) this.loadDiary();
    });
  }

  markRead(row) {
    this.run(() => this.api('POST', `/workflow/notifications/${row.notification_id}/read`), () => this.loadNotifications());
  }

  renderTasks() {
    const { tasks, status, task, assignees, busy } = this.state;
    const canUse = can(this.props.user, 'workflow.use');
    const assigneeOptions = (assignees || []).map((a) => [String(a.user_id), a.full_name || a.username]);
    return (
      <section>
        <h2>Tasks</h2>
        <div className="toolbar">
          <button type="button" aria-pressed={status === 'OPEN'} disabled={busy} onClick={() => this.loadTasks('OPEN')}>Open</button>
          <button type="button" aria-pressed={status === 'DONE'} disabled={busy} onClick={() => this.loadTasks('DONE')}>Done</button>
        </div>
        <DataTable
          columns={[
            { key: 'title', label: 'Task', render: (r) => r.title },
            { key: 'assignee', label: 'Assigned to', render: (r) => text(r.assignee_name || r.assignee_username) },
            { key: 'due_date', label: 'Due' },
            {
              key: 'overdue', label: 'Flag',
              render: (r) => (r.overdue === 1 ? <strong>Overdue</strong> : null),
            },
            { key: 'entity_ref', label: 'Record', render: (r) => (r.entity_type ? `${r.entity_type} ${r.entity_ref}` : '-') },
            ...(canUse && status === 'OPEN' ? [{
              key: 'complete', label: '',
              render: (r) => <button type="button" disabled={busy} onClick={() => this.completeTask(r)}>Complete</button>,
            }] : []),
          ]}
          rows={tasks || []}
          rowKey={(r) => r.task_id}
          emptyText={tasks ? `No ${status === 'OPEN' ? 'open' : 'completed'} tasks.` : 'Loading tasks...'}
        />
        {canUse && (
          <form className="inline-form" onSubmit={(event) => this.createTask(event)}>
            <h3>New task</h3>
            <Field label="Title"><input value={task.title} onChange={this.changeIn('task', 'title')} maxLength={120} required /></Field>
            <Field label="Detail"><input value={task.detail} onChange={this.changeIn('task', 'detail')} maxLength={500} /></Field>
            <Field label="Assign to"><Select value={task.assigneeUserId} onChange={this.changeIn('task', 'assigneeUserId')} options={assigneeOptions} /></Field>
            <Field label="Due" hint="YYYY-MM-DD"><input value={task.dueDate} onChange={this.changeIn('task', 'dueDate')} required /></Field>
            <button type="submit" className="primary" disabled={busy || !assignees || assignees.length === 0}>Create task</button>
          </form>
        )}
      </section>
    );
  }

  renderDiary() {
    const { diary, diaryEntries, busy } = this.state;
    const canUse = can(this.props.user, 'workflow.use');
    const typeOptions = [['', 'Choose a record type'], ['CUSTOMER', 'Customer'], ['POLICY', 'Policy'], ['CLAIM', 'Claim']];
    return (
      <section>
        <h2>Diary</h2>
        <div className="inline-form">
          <Field label="Record type"><Select value={diary.entityType} onChange={this.changeIn('diary', 'entityType')} options={typeOptions} /></Field>
          <Field label="Reference" hint="Customer, policy or claim number"><input value={diary.entityRef} onChange={this.changeIn('diary', 'entityRef')} /></Field>
          <button type="button" disabled={busy} onClick={() => this.loadDiary()}>Show diary</button>
        </div>
        <DataTable
          columns={[
            { key: 'created_at', label: 'Recorded' },
            { key: 'author', label: 'Author', render: (r) => text(r.author) },
            { key: 'note', label: 'Note' },
            { key: 'follow_up_date', label: 'Follow up', render: (r) => text(r.follow_up_date) },
          ]}
          rows={diaryEntries || []}
          rowKey={(r) => r.diary_id}
          emptyText={diaryEntries ? 'No diary notes for this record.' : 'Choose a record and show its diary.'}
        />
        {canUse && (
          <form className="inline-form" onSubmit={(event) => this.addDiary(event)}>
            <h3>Add a diary note</h3>
            <Field label="Note"><input value={diary.note} onChange={this.changeIn('diary', 'note')} maxLength={500} required /></Field>
            <Field label="Follow up" hint="Optional, YYYY-MM-DD"><input value={diary.followUpDate} onChange={this.changeIn('diary', 'followUpDate')} /></Field>
            <button type="submit" className="primary" disabled={busy}>Add note</button>
          </form>
        )}
      </section>
    );
  }

  renderNotifications() {
    const { notifications, busy } = this.state;
    return (
      <section>
        <h2>Notifications</h2>
        <DataTable
          columns={[
            { key: 'created_at', label: 'Received' },
            { key: 'source', label: 'Source' },
            { key: 'message', label: 'Message' },
            { key: 'read_at', label: 'Status', render: (r) => (r.read_at ? 'Read' : 'Unread') },
            {
              key: 'read', label: '',
              render: (r) => (r.read_at ? null : <button type="button" disabled={busy} onClick={() => this.markRead(r)}>Mark read</button>),
            },
          ]}
          rows={notifications || []}
          rowKey={(r) => r.notification_id}
          emptyText={notifications ? 'No notifications.' : 'Loading notifications...'}
        />
      </section>
    );
  }

  render() {
    const { error } = this.state;
    return (
      <section>
        <h1>Tasks and diary</h1>
        {error && <p className="error" role="alert">{error}</p>}
        {this.renderTasks()}
        {this.renderDiary()}
        {this.renderNotifications()}
      </section>
    );
  }
}

export default connect((state) => ({ user: state.session.user }))(WorkflowView);
