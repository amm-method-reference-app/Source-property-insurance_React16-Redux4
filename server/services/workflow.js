'use strict';

const { assertPermission } = require('../security/permissions');
const { notFound, conflict, unprocessable } = require('../errors');
const { requireId, requireIsoDate, requireOneOf, requireText, optionalText } = require('../domain/validation');
const { nowIso, todayIso, daysBetween } = require('../domain/dates');
const { recordAudit } = require('./audit');

const ENTITY_TYPES = ['CUSTOMER', 'POLICY', 'CLAIM'];

/**
 * Tasks, diary entries and notifications. A task is assigned to a user and is overdue when it is
 * still OPEN after its due date. Notifications are created by the batch jobs and by task
 * assignment, and each belongs to one user.
 */
function createWorkflowService({ db, config, clock }) {
  const now = () => nowIso(clock);
  const today = () => todayIso(clock);

  /** Writes a notification for a user. Runs inside the caller's transaction when given one. */
  async function notify(runner, userId, message, source) {
    await runner.run(
      'INSERT INTO notifications (user_id, message, source, created_at) VALUES (?, ?, ?, ?)',
      [userId, message.slice(0, 300), source, now()],
    );
  }

  return {
    notify,

    /** Active users who can be given a task. */
    async listAssignees(actor) {
      assertPermission(actor, 'workflow.use');
      return db.all('SELECT user_id, username, full_name FROM users WHERE is_active = 1 ORDER BY username');
    },

    async listTasks(actor, status = 'OPEN') {
      assertPermission(actor, 'workflow.use');
      const wanted = requireOneOf(status, 'Status', ['OPEN', 'DONE']);
      const rows = await db.all(
        `SELECT t.task_id, t.title, t.detail, t.due_date, t.status, t.entity_type, t.entity_ref,
                u.username AS assignee_username, u.full_name AS assignee_name, t.created_by, t.created_at, t.completed_at,
                CASE WHEN t.status = 'OPEN' AND t.due_date < ? THEN 1 ELSE 0 END AS overdue
           FROM tasks t JOIN users u ON u.user_id = t.assignee_id
          WHERE t.status = ? AND (t.assignee_id = ? OR ? = 1)
          ORDER BY t.due_date, t.task_id
          LIMIT 200`,
        [today(), wanted, actor.userId, actor.permissions.includes('jobs.run') ? 1 : 0],
      );
      return rows;
    },

    async createTask(actor, input = {}) {
      assertPermission(actor, 'workflow.use');
      const title = requireText(input.title, 'Task title', 120);
      const detail = optionalText(input.detail, 'Task detail', 500) || '';
      const assigneeId = requireId(input.assigneeUserId, 'Assignee');
      const dueDate = requireIsoDate(input.dueDate, 'Due date');
      const entityType = input.entityType ? requireOneOf(input.entityType, 'Entity type', ENTITY_TYPES) : null;
      const entityRef = input.entityRef ? requireText(String(input.entityRef), 'Entity reference', 20) : null;
      let taskId;
      await db.transaction(async (tx) => {
        const assignee = await tx.get('SELECT user_id, username FROM users WHERE user_id = ? AND is_active = 1', [assigneeId]);
        if (!assignee) throw notFound('Assignee');
        const result = await tx.run(
          `INSERT INTO tasks (title, detail, assignee_id, due_date, status, entity_type, entity_ref, created_by, created_at)
           VALUES (?, ?, ?, ?, 'OPEN', ?, ?, ?, ?)`,
          [title, detail, assigneeId, dueDate, entityType, entityRef, actor.username, now()],
        );
        taskId = result.lastID;
        await notify(tx, assigneeId, `New task: ${title} (due ${dueDate})`, 'TASK');
        await recordAudit(tx, { actor: actor.username, action: 'TASK_CREATE', entityType: 'TASK', entityId: taskId, outcome: 'SUCCESS' }, clock);
      });
      return { taskId };
    },

    /** Only the assignee (or a job-running supervisor) can complete a task. A DONE task stays DONE. */
    async completeTask(actor, taskId) {
      assertPermission(actor, 'workflow.use');
      const id = requireId(taskId, 'Task');
      await db.transaction(async (tx) => {
        const task = await tx.get('SELECT task_id, status, assignee_id FROM tasks WHERE task_id = ?', [id]);
        if (!task) throw notFound('Task');
        const mayComplete = task.assignee_id === actor.userId || actor.permissions.includes('jobs.run');
        if (!mayComplete) throw unprocessable('Only the assignee can complete this task');
        if (task.status !== 'OPEN') throw conflict('This task is already done', 'INVALID_TRANSITION');
        await tx.run("UPDATE tasks SET status = 'DONE', completed_at = ? WHERE task_id = ?", [now(), id]);
        await recordAudit(tx, { actor: actor.username, action: 'TASK_COMPLETE', entityType: 'TASK', entityId: id, outcome: 'SUCCESS' }, clock);
      });
      return { taskId: id, status: 'DONE' };
    },

    async listDiary(actor, entityType, entityRef) {
      assertPermission(actor, 'workflow.use');
      const type = requireOneOf(entityType, 'Entity type', ENTITY_TYPES);
      const ref = requireText(String(entityRef || ''), 'Entity reference', 20);
      return db.all(
        `SELECT diary_id, entity_type, entity_ref, note, follow_up_date, author, created_at
           FROM diary_entries WHERE entity_type = ? AND entity_ref = ? ORDER BY diary_id DESC LIMIT 200`,
        [type, ref],
      );
    },

    async addDiary(actor, input = {}) {
      assertPermission(actor, 'workflow.use');
      const type = requireOneOf(input.entityType, 'Entity type', ENTITY_TYPES);
      const ref = requireText(String(input.entityRef || ''), 'Entity reference', 20);
      const note = requireText(input.note, 'Diary note', 500);
      const followUp = input.followUpDate ? requireIsoDate(input.followUpDate, 'Follow-up date') : null;
      if (followUp && daysBetween(today(), followUp) < 0) throw unprocessable('Follow-up date cannot be in the past');
      const result = await db.run(
        'INSERT INTO diary_entries (entity_type, entity_ref, note, follow_up_date, author, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        [type, ref, note, followUp, actor.username, now()],
      );
      return { diaryId: result.lastID };
    },

    async listNotifications(actor) {
      assertPermission(actor, 'workflow.use');
      return db.all(
        `SELECT notification_id, message, source, created_at, read_at FROM notifications
          WHERE user_id = ? ORDER BY notification_id DESC LIMIT 100`,
        [actor.userId],
      );
    },

    async markRead(actor, notificationId) {
      assertPermission(actor, 'workflow.use');
      const id = requireId(notificationId, 'Notification');
      const row = await db.get('SELECT user_id, read_at FROM notifications WHERE notification_id = ?', [id]);
      if (!row || row.user_id !== actor.userId) throw notFound('Notification');
      const readAt = row.read_at || now();
      await db.run('UPDATE notifications SET read_at = ? WHERE notification_id = ?', [readAt, id]);
      return { notificationId: id, readAt };
    },
  };
}

module.exports = { createWorkflowService, ENTITY_TYPES };
