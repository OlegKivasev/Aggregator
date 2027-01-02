import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { dirname } from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import type { AuthenticatedUser } from "../auth/user-auth-service.ts";
import { writeSseEvent } from "../http/responses.ts";
import {
  TASK_COMPLETION_MODES,
  TASK_INTERVAL_UNITS,
  TASK_LIMITS,
  TASK_LINK_KINDS,
  TASK_PRIORITIES,
  TASK_RECURRENCE_KINDS,
  TASK_SCOPES,
  TASK_STATUSES,
  TASK_TARGET_MODES,
  TaskError,
  type CreateTaskInput,
  type CreateTaskReminderInput,
  type TaskAssigneeDto,
  type TaskAssigneesCatalog,
  type TaskAssigneeUser,
  type TaskChecklistItemDto,
  type TaskCommentDto,
  type TaskCompletionMode,
  type TaskDetailDto,
  type TaskDuePayload,
  type TaskIntervalUnit,
  type TaskItemDto,
  type TaskLink,
  type TaskLinkKind,
  type TaskPriority,
  type TaskRecurrenceKind,
  type TaskRecurrenceRule,
  type TaskReminderConfig,
  type TaskScope,
  type TaskStatus,
  type TaskSummaryDto,
  type TaskTargetMode,
} from "./task-contract.ts";
import {
  computeNextNagAt,
  computeNextRecurrenceAt,
  computeTomorrowMorningMs,
  formatReminderSummary,
  samaraDayKey,
} from "./task-schedule.ts";

interface TaskRow {
  id: string;
  title: string;
  description: string;
  priority: string;
  created_by_user_id: string;
  created_by_fio: string;
  assigned_by_admin: number;
  target_mode: string;
  target_position_id: string | null;
  target_position_name: string | null;
  completion_mode: string;
  deadline_at: number | null;
  link_kind: string | null;
  link_label: string | null;
  link_query: string | null;
  reminder_enabled: number;
  reminder_start_at: number | null;
  reminder_show_on_login: number;
  reminder_allow_snooze: number;
  reminder_require_comment: number;
  reminder_notify_creator: number;
  reminder_nag_minutes: number | null;
  reminder_work_hours: number;
  recurrence_kind: string;
  recurrence_interval: number;
  recurrence_unit: string;
  recurrence_weekdays: string | null;
  recurrence_month_day: number | null;
  recurrence_time: string | null;
  recurrence_end_at: number | null;
  is_archived: number;
  created_at: number;
  updated_at: number;
}

interface AssigneeRow {
  id: string;
  task_id: string;
  user_id: string;
  user_fio: string;
  status: string;
  status_note: string;
  status_changed_at: number | null;
  status_changed_by_user_id: string | null;
  status_changed_by_fio: string | null;
  seen_at: number | null;
  next_remind_at: number | null;
  snoozed_until: number | null;
  last_shown_at: number | null;
  last_login_shown_day: string | null;
  completion_count: number;
  nag_count: number;
  updated_at: number;
}

interface ChecklistRow {
  id: string;
  task_id: string;
  title: string;
  position: number;
  done: number;
  done_by_user_id: string | null;
  done_by_fio: string | null;
  done_at: number | null;
}

interface CommentRow {
  id: number;
  task_id: string;
  task_title?: string;
  author_user_id: string;
  author_fio: string;
  kind: string;
  body: string;
  notify_user_id: string | null;
  notify_read: number;
  created_at: number;
}

interface SseClientEntry {
  response: ServerResponse;
  user: AuthenticatedUser;
}

export interface TaskListQuery {
  scope?: TaskScope;
  status?: TaskStatus | "overdue" | "";
  priority?: TaskPriority | "";
  assigneeId?: string;
  source?: "admin" | "personal" | "";
  withReminder?: "1" | "0" | "";
  q?: string;
}

const DEFAULT_RECURRENCE: TaskRecurrenceRule = {
  kind: "none",
  interval: 1,
  unit: "days",
  weekdays: [],
  monthDay: null,
  time: null,
  endAt: null,
};

const LINK_LABELS: Record<TaskLinkKind, string> = {
  markup: "Проценка",
  applicability: "Применимость",
  nomenclature: "Номенклатура",
  receipts: "Приходные накладные",
  inventory: "Инвентаризации запасов",
  purchasing: "Заказы поставщикам",
  repairs: "Заказ-наряды",
  customers: "Покупатели",
  "vehicle-parts": "Запчасти по авто",
  rmk: "РМК (Касса)",
  sales: "Подарочные сертификаты",
  money: "Банк и касса",
  employees: "Сотрудники",
  "daily-reports": "Ежедневные отчёты",
  salary: "Заработная плата",
  personnel: "Валовая прибыль",
};

const STATUS_LABELS_RU: Record<TaskStatus, string> = {
  todo: "К выполнению",
  in_progress: "В работе",
  done: "Выполнено",
  not_done: "Не выполнено",
};

function cleanText(raw: unknown, maxLen: number): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").trim().slice(0, maxLen);
}

function isOneOf<T extends string>(list: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (list as readonly string[]).includes(value);
}

function parseStoredWeekdays(raw: string | null): number[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.map((v) => Number(v)).filter((d) => Number.isInteger(d) && d >= 1 && d <= 7))].sort((a, b) => a - b);
  } catch {
    return [];
  }
}

function parseRecurrenceRule(raw: Partial<TaskRecurrenceRule> | null | undefined): TaskRecurrenceRule {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_RECURRENCE };
  const kind: TaskRecurrenceKind = isOneOf(TASK_RECURRENCE_KINDS, raw.kind) ? raw.kind : "none";
  if (kind === "none") return { ...DEFAULT_RECURRENCE };
  const rawInterval = Number(raw.interval ?? 1);
  if (!Number.isInteger(rawInterval) || rawInterval < TASK_LIMITS.minRecurrenceInterval || rawInterval > TASK_LIMITS.maxRecurrenceInterval) {
    throw new TaskError(400, `Интервал повторения должен быть от ${TASK_LIMITS.minRecurrenceInterval} до ${TASK_LIMITS.maxRecurrenceInterval}.`);
  }
  const unit: TaskIntervalUnit = isOneOf(TASK_INTERVAL_UNITS, raw.unit) ? raw.unit : "days";
  const weekdays = Array.isArray(raw.weekdays)
    ? [...new Set(raw.weekdays.map((v) => Number(v)).filter((d) => Number.isInteger(d) && d >= 1 && d <= 7))].sort((a, b) => a - b)
    : [];
  let monthDay: number | null = null;
  if (raw.monthDay !== null && raw.monthDay !== undefined && String(raw.monthDay).trim() !== "") {
    const md = Number(raw.monthDay);
    if (!Number.isInteger(md) || md < 1 || md > 31) {
      throw new TaskError(400, "День месяца должен быть числом от 1 до 31.");
    }
    monthDay = md;
  }
  let time: string | null = null;
  if (typeof raw.time === "string" && raw.time.trim() !== "") {
    if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(raw.time.trim())) {
      throw new TaskError(400, "Время повторения должно быть в формате ЧЧ:ММ.");
    }
    time = raw.time.trim();
  }
  let endAt: number | null = null;
  if (raw.endAt !== null && raw.endAt !== undefined) {
    const parsedEnd = Number(raw.endAt);
    if (!Number.isFinite(parsedEnd) || parsedEnd <= 0) {
      throw new TaskError(400, "Некорректная дата окончания повторения.");
    }
    endAt = Math.round(parsedEnd);
  }
  return { kind, interval: rawInterval, unit, weekdays, monthDay, time, endAt };
}

function parseLink(raw: CreateTaskInput["link"]): TaskLink | null {
  if (!raw || typeof raw !== "object" || !raw.kind) return null;
  if (!isOneOf(TASK_LINK_KINDS, raw.kind)) {
    throw new TaskError(400, "Неизвестный раздел для привязки задачи.");
  }
  const query = cleanText(raw.query, 200);
  const label = cleanText(raw.label, 120) || LINK_LABELS[raw.kind];
  return { kind: raw.kind, label, query };
}

function parseChecklist(raw: CreateTaskInput["checklist"]): { id: string | null; title: string; done: boolean }[] {
  if (!Array.isArray(raw)) return [];
  const items: { id: string | null; title: string; done: boolean }[] = [];
  for (const entry of raw) {
    if (items.length >= TASK_LIMITS.maxChecklistItems) break;
    if (typeof entry === "string") {
      const title = cleanText(entry, TASK_LIMITS.maxChecklistItemLength);
      if (title) items.push({ id: null, title, done: false });
    } else if (entry && typeof entry === "object") {
      const title = cleanText(entry.title, TASK_LIMITS.maxChecklistItemLength);
      if (title) {
        items.push({
          id: typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : null,
          title,
          done: entry.done === true,
        });
      }
    }
  }
  return items;
}

function rowToRecurrence(row: TaskRow): TaskRecurrenceRule {
  return {
    kind: isOneOf(TASK_RECURRENCE_KINDS, row.recurrence_kind) ? row.recurrence_kind : "none",
    interval: row.recurrence_interval || 1,
    unit: isOneOf(TASK_INTERVAL_UNITS, row.recurrence_unit) ? row.recurrence_unit : "days",
    weekdays: parseStoredWeekdays(row.recurrence_weekdays),
    monthDay: row.recurrence_month_day ?? null,
    time: row.recurrence_time ?? null,
    endAt: row.recurrence_end_at ?? null,
  };
}

function rowToReminderConfig(row: TaskRow): TaskReminderConfig {
  const enabled = row.reminder_enabled === 1;
  const recurrence = rowToRecurrence(row);
  return {
    enabled,
    startAt: enabled ? (row.reminder_start_at ?? row.created_at) : null,
    showOnLogin: row.reminder_show_on_login === 1,
    allowSnooze: row.reminder_allow_snooze === 1,
    requireComment: row.reminder_require_comment === 1,
    notifyCreatorOnStatus: row.reminder_notify_creator === 1,
    nagIntervalMinutes: row.reminder_nag_minutes ?? null,
    workHoursOnly: row.reminder_work_hours === 1,
    recurrence,
    summary: formatReminderSummary(
      enabled,
      recurrence,
      row.reminder_nag_minutes ?? null,
      row.reminder_work_hours === 1,
      row.reminder_show_on_login === 1,
    ),
  };
}

function isOpenStatus(status: string): boolean {
  return status === "todo" || status === "in_progress";
}

function isAssigneeOverdue(row: AssigneeRow, task: TaskRow, now: number): boolean {
  if (!isOpenStatus(row.status)) return false;
  if (task.deadline_at !== null && task.deadline_at <= now) return true;
  if (task.reminder_enabled === 1 && row.next_remind_at !== null) {
    if (row.snoozed_until !== null && row.snoozed_until > now) return false;
    const startAt = task.reminder_start_at ?? task.created_at;
    return startAt <= now && row.next_remind_at <= now;
  }
  return false;
}

function mapAssignee(row: AssigneeRow, task: TaskRow, now: number): TaskAssigneeDto {
  const status: TaskStatus = isOneOf(TASK_STATUSES, row.status) ? row.status : "todo";
  const snoozedActive = row.snoozed_until !== null && row.snoozed_until > now;
  const dueNow = isOpenStatus(status)
    && task.reminder_enabled === 1
    && !snoozedActive
    && row.next_remind_at !== null
    && row.next_remind_at <= now;
  return {
    id: row.id,
    userId: row.user_id,
    userFio: row.user_fio,
    status,
    statusNote: row.status_note || "",
    statusChangedAt: row.status_changed_at ?? null,
    statusChangedByUserId: row.status_changed_by_user_id ?? null,
    statusChangedByFio: row.status_changed_by_fio ?? null,
    seenAt: row.seen_at ?? null,
    nextRemindAt: row.next_remind_at ?? null,
    snoozedUntil: snoozedActive ? row.snoozed_until : null,
    lastShownAt: row.last_shown_at ?? null,
    lastLoginShownDay: row.last_login_shown_day ?? null,
    completionCount: row.completion_count || 0,
    nagCount: row.nag_count || 0,
    isOverdue: isAssigneeOverdue(row, task, now),
    isDueNow: dueNow,
  };
}

function mapChecklistItem(row: ChecklistRow): TaskChecklistItemDto {
  return {
    id: row.id,
    title: row.title,
    position: row.position,
    done: row.done === 1,
    doneByUserId: row.done_by_user_id ?? null,
    doneByFio: row.done_by_fio ?? null,
    doneAt: row.done_at ?? null,
  };
}

function mapComment(row: CommentRow): TaskCommentDto {
  const kind = (row.kind === "status" || row.kind === "created" || row.kind === "updated" || row.kind === "snoozed" || row.kind === "seen")
    ? row.kind
    : "comment";
  return {
    id: row.id,
    taskId: row.task_id,
    ...(row.task_title ? { taskTitle: row.task_title } : {}),
    authorUserId: row.author_user_id,
    authorFio: row.author_fio,
    kind,
    body: row.body,
    notifyRead: Boolean(row.notify_read),
    createdAt: row.created_at,
  };
}

export class TaskService {
  private readonly database: DatabaseSync;
  private readonly getAssigneesCatalog: () => TaskAssigneesCatalog;
  private readonly now: () => number;
  private readonly sseClients = new Map<string, Set<SseClientEntry>>();
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  private readonly insertTaskStmt: StatementSync;
  private readonly updateTaskStmt: StatementSync;
  private readonly deleteTaskStmt: StatementSync;
  private readonly getTaskByIdStmt: StatementSync;
  private readonly insertAssigneeStmt: StatementSync;
  private readonly getAssigneesByTaskStmt: StatementSync;
  private readonly getAssigneeForUserStmt: StatementSync;
  private readonly insertChecklistStmt: StatementSync;
  private readonly getChecklistByTaskStmt: StatementSync;
  private readonly insertCommentStmt: StatementSync;
  private readonly getCommentsByTaskStmt: StatementSync;
  private readonly listUnreadNotificationsStmt: StatementSync;
  private readonly markNotificationsReadStmt: StatementSync;

  constructor(
    databasePath: string,
    options: {
      getAssigneesCatalog?: () => TaskAssigneesCatalog;
      now?: () => number;
      tickIntervalMs?: number;
    } = {},
  ) {
    mkdirSync(dirname(databasePath), { recursive: true });
    this.database = new DatabaseSync(databasePath);
    this.getAssigneesCatalog = options.getAssigneesCatalog ?? (() => ({ users: [], positions: [] }));
    this.now = options.now ?? (() => Date.now());

    this.database.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        priority TEXT NOT NULL DEFAULT 'normal',
        created_by_user_id TEXT NOT NULL,
        created_by_fio TEXT NOT NULL,
        assigned_by_admin INTEGER NOT NULL DEFAULT 0,
        target_mode TEXT NOT NULL DEFAULT 'self',
        target_position_id TEXT,
        target_position_name TEXT,
        completion_mode TEXT NOT NULL DEFAULT 'individual',
        deadline_at INTEGER,
        link_kind TEXT,
        link_label TEXT,
        link_query TEXT,
        reminder_enabled INTEGER NOT NULL DEFAULT 0,
        reminder_start_at INTEGER,
        reminder_show_on_login INTEGER NOT NULL DEFAULT 1,
        reminder_allow_snooze INTEGER NOT NULL DEFAULT 1,
        reminder_require_comment INTEGER NOT NULL DEFAULT 0,
        reminder_notify_creator INTEGER NOT NULL DEFAULT 1,
        reminder_nag_minutes INTEGER,
        reminder_work_hours INTEGER NOT NULL DEFAULT 1,
        recurrence_kind TEXT NOT NULL DEFAULT 'none',
        recurrence_interval INTEGER NOT NULL DEFAULT 1,
        recurrence_unit TEXT NOT NULL DEFAULT 'days',
        recurrence_weekdays TEXT,
        recurrence_month_day INTEGER,
        recurrence_time TEXT,
        recurrence_end_at INTEGER,
        is_archived INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS task_assignees (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL,
        user_fio TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'todo',
        status_note TEXT NOT NULL DEFAULT '',
        status_changed_at INTEGER,
        status_changed_by_user_id TEXT,
        status_changed_by_fio TEXT,
        seen_at INTEGER,
        next_remind_at INTEGER,
        snoozed_until INTEGER,
        last_shown_at INTEGER,
        last_login_shown_day TEXT,
        completion_count INTEGER NOT NULL DEFAULT 0,
        nag_count INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        UNIQUE(task_id, user_id)
      );

      CREATE TABLE IF NOT EXISTS task_checklist_items (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        position INTEGER NOT NULL DEFAULT 0,
        done INTEGER NOT NULL DEFAULT 0,
        done_by_user_id TEXT,
        done_by_fio TEXT,
        done_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS task_comments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        author_user_id TEXT NOT NULL,
        author_fio TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'comment',
        body TEXT NOT NULL,
        notify_user_id TEXT,
        notify_read INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL
      );
    `);

    // Safe forward migrations for existing databases created before unification
    this.ensureColumn("tasks", "reminder_enabled", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("tasks", "reminder_start_at", "INTEGER");
    this.ensureColumn("tasks", "reminder_show_on_login", "INTEGER NOT NULL DEFAULT 1");
    this.ensureColumn("tasks", "reminder_allow_snooze", "INTEGER NOT NULL DEFAULT 1");
    this.ensureColumn("tasks", "reminder_require_comment", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("tasks", "reminder_notify_creator", "INTEGER NOT NULL DEFAULT 1");
    this.ensureColumn("tasks", "reminder_nag_minutes", "INTEGER");
    this.ensureColumn("tasks", "reminder_work_hours", "INTEGER NOT NULL DEFAULT 1");
    this.ensureColumn("tasks", "recurrence_kind", "TEXT NOT NULL DEFAULT 'none'");
    this.ensureColumn("tasks", "recurrence_interval", "INTEGER NOT NULL DEFAULT 1");
    this.ensureColumn("tasks", "recurrence_unit", "TEXT NOT NULL DEFAULT 'days'");
    this.ensureColumn("tasks", "recurrence_weekdays", "TEXT");
    this.ensureColumn("tasks", "recurrence_month_day", "INTEGER");
    this.ensureColumn("tasks", "recurrence_time", "TEXT");
    this.ensureColumn("tasks", "recurrence_end_at", "INTEGER");

    this.ensureColumn("task_assignees", "next_remind_at", "INTEGER");
    this.ensureColumn("task_assignees", "snoozed_until", "INTEGER");
    this.ensureColumn("task_assignees", "last_shown_at", "INTEGER");
    this.ensureColumn("task_assignees", "last_login_shown_day", "TEXT");
    this.ensureColumn("task_assignees", "completion_count", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("task_assignees", "nag_count", "INTEGER NOT NULL DEFAULT 0");

    this.ensureColumn("task_comments", "notify_user_id", "TEXT");
    this.ensureColumn("task_comments", "notify_read", "INTEGER NOT NULL DEFAULT 1");

    this.database.exec(`
      CREATE INDEX IF NOT EXISTS idx_task_assignees_user_status
        ON task_assignees(user_id, status, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_task_assignees_user_due
        ON task_assignees(user_id, status, next_remind_at);
      CREATE INDEX IF NOT EXISTS idx_task_assignees_task
        ON task_assignees(task_id);
      CREATE INDEX IF NOT EXISTS idx_task_checklist_task
        ON task_checklist_items(task_id, position);
      CREATE INDEX IF NOT EXISTS idx_task_comments_task
        ON task_comments(task_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_task_comments_notify
        ON task_comments(notify_user_id, notify_read, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_tasks_creator
        ON tasks(created_by_user_id, is_archived, updated_at DESC);
    `);

    this.insertTaskStmt = this.database.prepare(`
      INSERT INTO tasks (
        id, title, description, priority,
        created_by_user_id, created_by_fio, assigned_by_admin,
        target_mode, target_position_id, target_position_name, completion_mode,
        deadline_at, link_kind, link_label, link_query,
        reminder_enabled, reminder_start_at, reminder_show_on_login, reminder_allow_snooze,
        reminder_require_comment, reminder_notify_creator, reminder_nag_minutes, reminder_work_hours,
        recurrence_kind, recurrence_interval, recurrence_unit,
        recurrence_weekdays, recurrence_month_day, recurrence_time, recurrence_end_at,
        is_archived, created_at, updated_at
      ) VALUES (
        ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?,
        0, ?, ?
      )
    `);

    this.updateTaskStmt = this.database.prepare(`
      UPDATE tasks SET
        title = ?, description = ?, priority = ?,
        target_mode = ?, target_position_id = ?, target_position_name = ?, completion_mode = ?,
        deadline_at = ?, link_kind = ?, link_label = ?, link_query = ?,
        reminder_enabled = ?, reminder_start_at = ?, reminder_show_on_login = ?, reminder_allow_snooze = ?,
        reminder_require_comment = ?, reminder_notify_creator = ?, reminder_nag_minutes = ?, reminder_work_hours = ?,
        recurrence_kind = ?, recurrence_interval = ?, recurrence_unit = ?,
        recurrence_weekdays = ?, recurrence_month_day = ?, recurrence_time = ?, recurrence_end_at = ?,
        updated_at = ?
      WHERE id = ?
    `);

    this.deleteTaskStmt = this.database.prepare("DELETE FROM tasks WHERE id = ?");
    this.getTaskByIdStmt = this.database.prepare("SELECT * FROM tasks WHERE id = ?");
    this.insertAssigneeStmt = this.database.prepare(`
      INSERT INTO task_assignees (
        id, task_id, user_id, user_fio, status, status_note,
        status_changed_at, status_changed_by_user_id, status_changed_by_fio,
        seen_at, next_remind_at, snoozed_until, last_shown_at, last_login_shown_day,
        completion_count, nag_count, updated_at
      ) VALUES (?, ?, ?, ?, 'todo', '', NULL, NULL, NULL, NULL, ?, NULL, NULL, NULL, 0, 0, ?)
    `);
    this.getAssigneesByTaskStmt = this.database.prepare(
      "SELECT * FROM task_assignees WHERE task_id = ? ORDER BY user_fio COLLATE NOCASE ASC",
    );
    this.getAssigneeForUserStmt = this.database.prepare(
      "SELECT * FROM task_assignees WHERE task_id = ? AND user_id = ?",
    );
    this.insertChecklistStmt = this.database.prepare(`
      INSERT INTO task_checklist_items (id, task_id, title, position, done, done_by_user_id, done_by_fio, done_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    this.getChecklistByTaskStmt = this.database.prepare(
      "SELECT * FROM task_checklist_items WHERE task_id = ? ORDER BY position ASC, id ASC",
    );
    this.insertCommentStmt = this.database.prepare(`
      INSERT INTO task_comments (task_id, author_user_id, author_fio, kind, body, notify_user_id, notify_read, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    this.getCommentsByTaskStmt = this.database.prepare(
      "SELECT * FROM task_comments WHERE task_id = ? ORDER BY created_at DESC, id DESC LIMIT 100",
    );
    this.listUnreadNotificationsStmt = this.database.prepare(`
      SELECT c.*, t.title AS task_title
      FROM task_comments c
      INNER JOIN tasks t ON t.id = c.task_id
      WHERE c.notify_user_id = ? AND c.notify_read = 0
      ORDER BY c.created_at DESC, c.id DESC
      LIMIT 30
    `);
    this.markNotificationsReadStmt = this.database.prepare(
      "UPDATE task_comments SET notify_read = 1 WHERE notify_user_id = ? AND notify_read = 0",
    );

    const tickMs = options.tickIntervalMs ?? 15_000;
    if (tickMs > 0) {
      this.tickTimer = setInterval(() => {
        if (this.sseClients.size > 0) this.checkDueForConnectedUsers();
      }, tickMs);
      this.tickTimer.unref();

      this.heartbeatTimer = setInterval(() => {
        for (const clients of this.sseClients.values()) {
          for (const entry of clients) {
            if (!entry.response.destroyed && !entry.response.writableEnded) {
              try { entry.response.write(": ping\n\n"); } catch { /* ignore */ }
            }
          }
        }
      }, 25_000);
      this.heartbeatTimer.unref();
    }
  }

  private ensureColumn(table: string, column: string, definition: string): void {
    const cols = this.database.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!cols.some((c) => c.name === column)) {
      this.database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }

  close(): void {
    if (this.tickTimer) { clearInterval(this.tickTimer); this.tickTimer = null; }
    if (this.heartbeatTimer) { clearInterval(this.heartbeatTimer); this.heartbeatTimer = null; }
    for (const clients of this.sseClients.values()) {
      for (const entry of clients) {
        try { entry.response.end(); } catch { /* ignore */ }
      }
    }
    this.sseClients.clear();
    this.database.close();
  }

  // --- SSE Hub ---
  subscribeStream(user: AuthenticatedUser, response: ServerResponse): () => void {
    let bucket = this.sseClients.get(user.id);
    if (!bucket) {
      bucket = new Set();
      this.sseClients.set(user.id, bucket);
    }
    while (bucket.size >= TASK_LIMITS.maxSsePerUser) {
      const oldest = bucket.values().next().value;
      if (!oldest) break;
      bucket.delete(oldest);
      try { oldest.response.end(); } catch { /* ignore */ }
    }
    const entry: SseClientEntry = { response, user };
    bucket.add(entry);

    writeSseEvent(response, { type: "connected", summary: this.getSummary(user) });

    return () => {
      const cur = this.sseClients.get(user.id);
      if (!cur) return;
      cur.delete(entry);
      if (cur.size === 0) this.sseClients.delete(user.id);
    };
  }

  private pushToUser(userId: string, event: unknown): void {
    const clients = this.sseClients.get(userId);
    if (!clients || clients.size === 0) return;
    for (const entry of [...clients]) {
      if (entry.response.destroyed || entry.response.writableEnded) {
        clients.delete(entry);
        continue;
      }
      try { writeSseEvent(entry.response, event); } catch { clients.delete(entry); }
    }
    if (clients.size === 0) this.sseClients.delete(userId);
  }

  private notifyUsersChanged(userIds: Iterable<string>): void {
    const seen = new Set<string>();
    for (const userId of userIds) {
      if (!userId || seen.has(userId)) continue;
      seen.add(userId);
      const clients = this.sseClients.get(userId);
      if (!clients || clients.size === 0) continue;
      const sampleUser = clients.values().next().value?.user;
      if (!sampleUser) continue;
      this.pushToUser(userId, { type: "tasks_changed", summary: this.getSummary(sampleUser) });
    }
  }

  checkDueForConnectedUsers(): void {
    const userIds = [...this.sseClients.keys()];
    if (userIds.length === 0) return;
    const now = this.now();
    const ph = userIds.map(() => "?").join(", ");
    const rows = this.database.prepare(`
      SELECT DISTINCT ta.user_id
      FROM task_assignees ta
      INNER JOIN tasks t ON t.id = ta.task_id
      WHERE ta.user_id IN (${ph})
        AND t.is_archived = 0
        AND t.reminder_enabled = 1
        AND ta.status IN ('todo', 'in_progress')
        AND ta.next_remind_at IS NOT NULL
        AND ta.next_remind_at <= ?
        AND (ta.last_shown_at IS NULL OR ta.last_shown_at < ta.next_remind_at)
    `).all(...userIds, now) as { user_id: string }[];

    for (const row of rows) {
      const clients = this.sseClients.get(row.user_id);
      if (!clients || clients.size === 0) continue;
      const sampleUser = clients.values().next().value?.user;
      if (!sampleUser) continue;
      const duePayload = this.collectAndMarkDue(sampleUser, "push");
      if (duePayload.items.length > 0) {
        this.pushToUser(row.user_id, { type: "due", payload: duePayload });
      }
    }
  }

  // --- Assignees Catalog ---
  listAssigneesFor(user: AuthenticatedUser): TaskAssigneesCatalog {
    if (!user.isAdmin) {
      return {
        users: [{ id: user.id, fio: user.fio, isAdmin: false, positionId: user.positionId ?? null, online: true }],
        positions: [],
      };
    }
    const catalog = this.getAssigneesCatalog();
    if (catalog.users.length === 0) {
      return {
        users: [{ id: user.id, fio: user.fio, isAdmin: true, positionId: user.positionId ?? null, online: true }],
        positions: catalog.positions,
      };
    }
    return catalog;
  }

  private resolveTargetAssignees(actor: AuthenticatedUser, input: CreateTaskInput) {
    const requestedMode: TaskTargetMode = isOneOf(TASK_TARGET_MODES, input.targetMode) ? input.targetMode : "self";

    if (!actor.isAdmin) {
      if (requestedMode !== "self") {
        throw new TaskError(403, "Сотрудник может создавать задачи только для себя.");
      }
      if (Array.isArray(input.assigneeUserIds) && input.assigneeUserIds.some((id) => id !== actor.id)) {
        throw new TaskError(403, "Ставить задачи другим сотрудникам может только администратор.");
      }
      return {
        targetMode: "self" as TaskTargetMode,
        targetPositionId: null as string | null,
        targetPositionName: null as string | null,
        assignees: [{ id: actor.id, fio: actor.fio }],
        assignedByAdmin: false,
      };
    }

    const catalog = this.listAssigneesFor(actor);
    const byId = new Map<string, TaskAssigneeUser>(catalog.users.map((u) => [u.id, u]));

    if (requestedMode === "self") {
      return {
        targetMode: "self" as TaskTargetMode,
        targetPositionId: null,
        targetPositionName: null,
        assignees: [{ id: actor.id, fio: actor.fio }],
        assignedByAdmin: false,
      };
    }

    if (requestedMode === "all") {
      const nonAdmins = catalog.users.filter((u) => !u.isAdmin);
      const list = nonAdmins.length > 0 ? nonAdmins : catalog.users;
      if (list.length === 0) throw new TaskError(400, "В системе нет сотрудников для назначения задачи.");
      return {
        targetMode: "all" as TaskTargetMode,
        targetPositionId: null,
        targetPositionName: null,
        assignees: list.slice(0, TASK_LIMITS.maxAssigneesPerTask).map((u) => ({ id: u.id, fio: u.fio })),
        assignedByAdmin: true,
      };
    }

    if (requestedMode === "position") {
      const posId = cleanText(input.targetPositionId, 128);
      if (!posId) throw new TaskError(400, "Выберите должность для назначения задачи.");
      const pos = catalog.positions.find((p) => p.id === posId);
      if (!pos) throw new TaskError(400, "Выбранная должность не найдена.");
      const matched = catalog.users.filter((u) => u.positionId === posId);
      if (matched.length === 0) throw new TaskError(400, `Нет сотрудников с должностью «${pos.name}».`);
      return {
        targetMode: "position" as TaskTargetMode,
        targetPositionId: pos.id,
        targetPositionName: pos.name,
        assignees: matched.slice(0, TASK_LIMITS.maxAssigneesPerTask).map((u) => ({ id: u.id, fio: u.fio })),
        assignedByAdmin: true,
      };
    }

    const rawIds = Array.isArray(input.assigneeUserIds)
      ? [...new Set(input.assigneeUserIds.filter((id): id is string => typeof id === "string" && id.trim() !== ""))]
      : [];
    if (rawIds.length === 0) throw new TaskError(400, "Выберите хотя бы одного сотрудника.");
    if (rawIds.length > TASK_LIMITS.maxAssigneesPerTask) {
      throw new TaskError(400, `Можно выбрать не более ${TASK_LIMITS.maxAssigneesPerTask} сотрудников.`);
    }
    const assignees: { id: string; fio: string }[] = [];
    for (const id of rawIds) {
      const found = byId.get(id);
      if (!found) throw new TaskError(400, "Один из выбранных сотрудников не найден.");
      assignees.push({ id: found.id, fio: found.fio });
    }
    const onlySelf = assignees.length === 1 && assignees[0].id === actor.id;
    return {
      targetMode: (onlySelf ? "self" : assignees.length === 1 ? "user" : "users") as TaskTargetMode,
      targetPositionId: null,
      targetPositionName: null,
      assignees,
      assignedByAdmin: !onlySelf,
    };
  }

  private normalizeReminder(
    raw: CreateTaskReminderInput | null | undefined,
    assignedByAdmin: boolean,
    now: number,
  ) {
    const enabled = Boolean(raw?.enabled === true);
    if (!enabled) {
      return {
        enabled: false,
        startAt: null as number | null,
        showOnLogin: false,
        allowSnooze: true,
        requireComment: false,
        notifyCreatorOnStatus: assignedByAdmin,
        nagIntervalMinutes: null as number | null,
        workHoursOnly: true,
        recurrence: { ...DEFAULT_RECURRENCE },
      };
    }

    let startAt = now;
    if (raw?.startAt !== null && raw?.startAt !== undefined) {
      const parsed = Number(raw.startAt);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new TaskError(400, "Некорректная дата/время напоминания.");
      }
      startAt = Math.round(parsed);
    }

    let nagIntervalMinutes: number | null = null;
    if (raw?.nagIntervalMinutes !== null && raw?.nagIntervalMinutes !== undefined && String(raw.nagIntervalMinutes).trim() !== "") {
      const parsed = Number(raw.nagIntervalMinutes);
      if (!Number.isInteger(parsed) || parsed < TASK_LIMITS.minNagMinutes || parsed > TASK_LIMITS.maxNagMinutes) {
        throw new TaskError(400, `Интервал повтора напоминания должен быть от ${TASK_LIMITS.minNagMinutes} до ${TASK_LIMITS.maxNagMinutes} мин.`);
      }
      nagIntervalMinutes = parsed;
    }

    return {
      enabled: true,
      startAt,
      showOnLogin: raw?.showOnLogin !== false,
      allowSnooze: assignedByAdmin ? raw?.allowSnooze !== false : true,
      requireComment: assignedByAdmin ? raw?.requireComment === true : false,
      notifyCreatorOnStatus: assignedByAdmin ? raw?.notifyCreatorOnStatus !== false : false,
      nagIntervalMinutes,
      workHoursOnly: raw?.workHoursOnly !== false,
      recurrence: parseRecurrenceRule(raw?.recurrence),
    };
  }

  private validateInput(actor: AuthenticatedUser, input: CreateTaskInput, now: number) {
    const title = cleanText(input.title, TASK_LIMITS.maxTitleLength);
    if (!title) throw new TaskError(400, "Введите название задачи.");
    const description = cleanText(input.description, TASK_LIMITS.maxDescriptionLength);
    const priority: TaskPriority = isOneOf(TASK_PRIORITIES, input.priority) ? input.priority : "normal";
    const target = this.resolveTargetAssignees(actor, input);
    const completionMode: TaskCompletionMode = target.assignees.length > 1 && isOneOf(TASK_COMPLETION_MODES, input.completionMode)
      ? input.completionMode
      : "individual";

    let deadlineAt: number | null = null;
    if (input.deadlineAt !== null && input.deadlineAt !== undefined) {
      const parsed = Number(input.deadlineAt);
      if (!Number.isFinite(parsed) || parsed <= 0) throw new TaskError(400, "Некорректный срок задачи.");
      deadlineAt = Math.round(parsed);
    }

    const link = parseLink(input.link);
    const checklist = parseChecklist(input.checklist);
    const reminder = this.normalizeReminder(input.reminder, target.assignedByAdmin, now);

    return {
      title,
      description,
      priority,
      ...target,
      completionMode,
      deadlineAt,
      link,
      checklist,
      reminder,
    };
  }

  private batchLoadAssignees(taskIds: string[]): Map<string, AssigneeRow[]> {
    const map = new Map<string, AssigneeRow[]>();
    if (taskIds.length === 0) return map;
    const ph = taskIds.map(() => "?").join(", ");
    const rows = this.database.prepare(
      `SELECT * FROM task_assignees WHERE task_id IN (${ph}) ORDER BY user_fio COLLATE NOCASE ASC`,
    ).all(...taskIds) as unknown as AssigneeRow[];
    for (const r of rows) {
      let arr = map.get(r.task_id);
      if (!arr) { arr = []; map.set(r.task_id, arr); }
      arr.push(r);
    }
    return map;
  }

  private batchLoadChecklist(taskIds: string[]): Map<string, ChecklistRow[]> {
    const map = new Map<string, ChecklistRow[]>();
    if (taskIds.length === 0) return map;
    const ph = taskIds.map(() => "?").join(", ");
    const rows = this.database.prepare(
      `SELECT * FROM task_checklist_items WHERE task_id IN (${ph}) ORDER BY position ASC, id ASC`,
    ).all(...taskIds) as unknown as ChecklistRow[];
    for (const r of rows) {
      let arr = map.get(r.task_id);
      if (!arr) { arr = []; map.set(r.task_id, arr); }
      arr.push(r);
    }
    return map;
  }

  private buildItemDto(
    task: TaskRow,
    assignees: AssigneeRow[],
    checklistRows: ChecklistRow[],
    viewer: AuthenticatedUser,
    now: number,
  ): TaskItemDto {
    const isCreator = task.created_by_user_id === viewer.id;
    const canManageAll = viewer.isAdmin || (isCreator && task.assigned_by_admin === 0);
    const visibleAssignees = canManageAll ? assignees : assignees.filter((a) => a.user_id === viewer.id);
    const myRow = assignees.find((a) => a.user_id === viewer.id) ?? null;
    const myAssignee = myRow ? mapAssignee(myRow, task, now) : null;

    let doneCount = 0;
    let notDoneCount = 0;
    let inProgressCount = 0;
    let overdueCount = 0;
    for (const a of visibleAssignees) {
      if (a.status === "done") doneCount += 1;
      else if (a.status === "not_done") notDoneCount += 1;
      else if (a.status === "in_progress") inProgressCount += 1;
      if (isAssigneeOverdue(a, task, now)) overdueCount += 1;
    }

    const checklist = checklistRows.map(mapChecklistItem);
    const checklistDone = checklist.filter((c) => c.done).length;
    const link: TaskLink | null = task.link_kind && isOneOf(TASK_LINK_KINDS, task.link_kind)
      ? { kind: task.link_kind, label: task.link_label || LINK_LABELS[task.link_kind], query: task.link_query || "" }
      : null;

    const reminder = rowToReminderConfig(task);
    const canEdit = viewer.isAdmin || (isCreator && task.assigned_by_admin === 0);
    const canDelete = canEdit;
    const canChangeStatus = Boolean(myAssignee || viewer.isAdmin);
    const canSnooze = Boolean(
      reminder.enabled
      && myAssignee
      && isOpenStatus(myAssignee.status)
      && (reminder.allowSnooze || viewer.isAdmin),
    );
    const canToggleChecklist = Boolean(myAssignee || canEdit);

    return {
      id: task.id,
      title: task.title,
      description: task.description,
      priority: isOneOf(TASK_PRIORITIES, task.priority) ? task.priority : "normal",
      createdByUserId: task.created_by_user_id,
      createdByFio: task.created_by_fio,
      assignedByAdmin: task.assigned_by_admin === 1,
      targetMode: isOneOf(TASK_TARGET_MODES, task.target_mode) ? task.target_mode : "self",
      targetPositionId: task.target_position_id ?? null,
      targetPositionName: task.target_position_name ?? null,
      completionMode: isOneOf(TASK_COMPLETION_MODES, task.completion_mode) ? task.completion_mode : "individual",
      deadlineAt: task.deadline_at ?? null,
      link,
      reminder,
      isArchived: task.is_archived === 1,
      createdAt: task.created_at,
      updatedAt: task.updated_at,
      myAssignee,
      checklistTotal: checklist.length,
      checklistDone,
      checklist,
      assigneeCount: visibleAssignees.length,
      doneAssigneeCount: doneCount,
      notDoneAssigneeCount: notDoneCount,
      inProgressAssigneeCount: inProgressCount,
      overdueAssigneeCount: overdueCount,
      assigneesPreview: visibleAssignees.slice(0, 6).map((a) => ({
        userId: a.user_id,
        userFio: a.user_fio,
        status: isOneOf(TASK_STATUSES, a.status) ? a.status : "todo",
        statusNote: a.status_note || "",
        seenAt: a.seen_at ?? null,
        snoozedUntil: a.snoozed_until !== null && a.snoozed_until > now ? a.snoozed_until : null,
      })),
      canEdit,
      canDelete,
      canChangeStatus,
      canSnooze,
      canToggleChecklist,
    };
  }

  // --- CRUD ---
  createTask(actor: AuthenticatedUser, input: CreateTaskInput): TaskDetailDto {
    const now = this.now();
    const norm = this.validateInput(actor, input, now);
    const id = randomUUID();
    const nextRemindAt = norm.reminder.enabled ? (norm.reminder.startAt ?? now) : null;

    this.database.exec("BEGIN IMMEDIATE");
    try {
      this.insertTaskStmt.run(
        id,
        norm.title,
        norm.description,
        norm.priority,
        actor.id,
        actor.fio,
        norm.assignedByAdmin ? 1 : 0,
        norm.targetMode,
        norm.targetPositionId,
        norm.targetPositionName,
        norm.completionMode,
        norm.deadlineAt,
        norm.link?.kind ?? null,
        norm.link?.label ?? null,
        norm.link?.query ?? null,
        norm.reminder.enabled ? 1 : 0,
        norm.reminder.startAt,
        norm.reminder.showOnLogin ? 1 : 0,
        norm.reminder.allowSnooze ? 1 : 0,
        norm.reminder.requireComment ? 1 : 0,
        norm.reminder.notifyCreatorOnStatus ? 1 : 0,
        norm.reminder.nagIntervalMinutes,
        norm.reminder.workHoursOnly ? 1 : 0,
        norm.reminder.recurrence.kind,
        norm.reminder.recurrence.interval,
        norm.reminder.recurrence.unit,
        norm.reminder.recurrence.weekdays.length ? JSON.stringify(norm.reminder.recurrence.weekdays) : null,
        norm.reminder.recurrence.monthDay,
        norm.reminder.recurrence.time,
        norm.reminder.recurrence.endAt,
        now,
        now,
      );

      for (const a of norm.assignees) {
        this.insertAssigneeStmt.run(randomUUID(), id, a.id, a.fio, nextRemindAt, now);
      }

      norm.checklist.forEach((item, idx) => {
        this.insertChecklistStmt.run(
          randomUUID(),
          id,
          item.title,
          idx,
          item.done ? 1 : 0,
          item.done ? actor.id : null,
          item.done ? actor.fio : null,
          item.done ? now : null,
        );
      });

      const summary = norm.targetMode === "self"
        ? "Личная задача"
        : norm.targetMode === "all"
          ? `Поставлена всем сотрудникам (${norm.assignees.length})`
          : norm.targetMode === "position"
            ? `Должность «${norm.targetPositionName}» (${norm.assignees.length})`
            : `Исполнители: ${norm.assignees.map((a) => a.fio).slice(0, 4).join(", ")}${norm.assignees.length > 4 ? ` и ещё ${norm.assignees.length - 4}` : ""}`;

      this.insertCommentStmt.run(id, actor.id, actor.fio, "created", summary, null, 1, now);
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }

    this.notifyUsersChanged([actor.id, ...norm.assignees.map((a) => a.id)]);

    // If reminder is enabled and due right now, push immediately to online assignees (other than creator)
    if (norm.reminder.enabled && nextRemindAt !== null && nextRemindAt <= now + 1000) {
      for (const a of norm.assignees) {
        if (a.id === actor.id) continue;
        const clients = this.sseClients.get(a.id);
        if (!clients || clients.size === 0) continue;
        const targetUser = clients.values().next().value?.user;
        if (!targetUser) continue;
        const duePayload = this.collectAndMarkDue(targetUser, "push");
        if (duePayload.items.length > 0) {
          this.pushToUser(a.id, { type: "due", payload: duePayload });
        }
      }
    }

    return this.getTaskDetail(actor, id);
  }

  updateTask(actor: AuthenticatedUser, id: string, input: CreateTaskInput): TaskDetailDto {
    const existing = this.getTaskByIdStmt.get(id) as unknown as TaskRow | undefined;
    if (!existing) throw new TaskError(404, "Задача не найдена.");
    const canEdit = actor.isAdmin || (existing.created_by_user_id === actor.id && existing.assigned_by_admin === 0);
    if (!canEdit) throw new TaskError(403, "Нельзя редактировать задачу, поставленную администратором.");

    const now = this.now();
    const norm = this.validateInput(actor, input, now);
    const oldAssignees = this.getAssigneesByTaskStmt.all(id) as unknown as AssigneeRow[];
    const oldByUserId = new Map(oldAssignees.map((a) => [a.user_id, a]));
    const newUserIds = new Set(norm.assignees.map((a) => a.id));
    const oldChecklist = this.getChecklistByTaskStmt.all(id) as unknown as ChecklistRow[];
    const oldChecklistById = new Map(oldChecklist.map((c) => [c.id, c]));
    const nextRemindAt = norm.reminder.enabled ? (norm.reminder.startAt ?? now) : null;
    const reminderScheduleChanged = existing.reminder_enabled !== (norm.reminder.enabled ? 1 : 0)
      || existing.reminder_start_at !== norm.reminder.startAt;

    this.database.exec("BEGIN IMMEDIATE");
    try {
      this.updateTaskStmt.run(
        norm.title,
        norm.description,
        norm.priority,
        norm.targetMode,
        norm.targetPositionId,
        norm.targetPositionName,
        norm.completionMode,
        norm.deadlineAt,
        norm.link?.kind ?? null,
        norm.link?.label ?? null,
        norm.link?.query ?? null,
        norm.reminder.enabled ? 1 : 0,
        norm.reminder.startAt,
        norm.reminder.showOnLogin ? 1 : 0,
        norm.reminder.allowSnooze ? 1 : 0,
        norm.reminder.requireComment ? 1 : 0,
        norm.reminder.notifyCreatorOnStatus ? 1 : 0,
        norm.reminder.nagIntervalMinutes,
        norm.reminder.workHoursOnly ? 1 : 0,
        norm.reminder.recurrence.kind,
        norm.reminder.recurrence.interval,
        norm.reminder.recurrence.unit,
        norm.reminder.recurrence.weekdays.length ? JSON.stringify(norm.reminder.recurrence.weekdays) : null,
        norm.reminder.recurrence.monthDay,
        norm.reminder.recurrence.time,
        norm.reminder.recurrence.endAt,
        now,
        id,
      );

      for (const oldA of oldAssignees) {
        if (!newUserIds.has(oldA.user_id)) {
          this.database.prepare("DELETE FROM task_assignees WHERE id = ?").run(oldA.id);
        }
      }
      for (const a of norm.assignees) {
        const prev = oldByUserId.get(a.id);
        if (!prev) {
          this.insertAssigneeStmt.run(randomUUID(), id, a.id, a.fio, nextRemindAt, now);
        } else if (reminderScheduleChanged && isOpenStatus(prev.status)) {
          this.database.prepare(`
            UPDATE task_assignees
            SET next_remind_at = ?, snoozed_until = NULL, last_shown_at = NULL, updated_at = ?
            WHERE id = ?
          `).run(nextRemindAt, now, prev.id);
        }
      }

      if (input.checklist !== undefined) {
        this.database.prepare("DELETE FROM task_checklist_items WHERE task_id = ?").run(id);
        norm.checklist.forEach((item, idx) => {
          const prev = item.id ? oldChecklistById.get(item.id) : undefined;
          const isDone = item.done;
          this.insertChecklistStmt.run(
            prev ? prev.id : randomUUID(),
            id,
            item.title,
            idx,
            isDone ? 1 : 0,
            isDone ? (prev?.done_by_user_id ?? actor.id) : null,
            isDone ? (prev?.done_by_fio ?? actor.fio) : null,
            isDone ? (prev?.done_at ?? now) : null,
          );
        });
      }

      this.insertCommentStmt.run(id, actor.id, actor.fio, "updated", "Параметры задачи обновлены", null, 1, now);
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }

    this.notifyUsersChanged([actor.id, ...oldAssignees.map((a) => a.user_id), ...norm.assignees.map((a) => a.id)]);
    return this.getTaskDetail(actor, id);
  }

  deleteTask(actor: AuthenticatedUser, id: string): { deleted: boolean } {
    const existing = this.getTaskByIdStmt.get(id) as unknown as TaskRow | undefined;
    if (!existing) throw new TaskError(404, "Задача не найдена.");
    const canDelete = actor.isAdmin || (existing.created_by_user_id === actor.id && existing.assigned_by_admin === 0);
    if (!canDelete) throw new TaskError(403, "Нельзя удалить задачу, поставленную администратором.");
    const assignees = this.getAssigneesByTaskStmt.all(id) as unknown as AssigneeRow[];
    this.deleteTaskStmt.run(id);
    this.notifyUsersChanged([actor.id, existing.created_by_user_id, ...assignees.map((a) => a.user_id)]);
    return { deleted: true };
  }

  getTaskDetail(actor: AuthenticatedUser, id: string): TaskDetailDto {
    const task = this.getTaskByIdStmt.get(id) as unknown as TaskRow | undefined;
    if (!task) throw new TaskError(404, "Задача не найдена.");
    const assignees = this.getAssigneesByTaskStmt.all(id) as unknown as AssigneeRow[];
    const isAssignee = assignees.some((a) => a.user_id === actor.id);
    const isCreator = task.created_by_user_id === actor.id;
    if (!actor.isAdmin && !isAssignee && !isCreator) {
      throw new TaskError(403, "Нет доступа к этой задаче.");
    }
    const now = this.now();
    const myRow = assignees.find((a) => a.user_id === actor.id);
    if (myRow && myRow.seen_at === null) {
      this.database.prepare("UPDATE task_assignees SET seen_at = ?, updated_at = ? WHERE id = ?").run(now, now, myRow.id);
      myRow.seen_at = now;
      if (task.created_by_user_id !== actor.id) this.notifyUsersChanged([task.created_by_user_id]);
    }

    const checklist = this.getChecklistByTaskStmt.all(id) as unknown as ChecklistRow[];
    const comments = (this.getCommentsByTaskStmt.all(id) as unknown as CommentRow[]).map(mapComment);
    const item = this.buildItemDto(task, assignees, checklist, actor, now);
    const canSeeAll = actor.isAdmin || (isCreator && task.assigned_by_admin === 0);
    const visibleAssignees = canSeeAll ? assignees : assignees.filter((a) => a.user_id === actor.id);

    return {
      ...item,
      assignees: visibleAssignees.map((a) => mapAssignee(a, task, now)),
      comments,
    };
  }

  // --- Reminder Delivery: Login / Daily Digest / Live Due ---
  collectAndMarkDue(
    actor: AuthenticatedUser,
    trigger: "login" | "session" | "poll" | "push",
  ): TaskDuePayload {
    const now = this.now();
    const todayKey = samaraDayKey(now);

    const rows = this.database.prepare(`
      SELECT t.*
      FROM tasks t
      INNER JOIN task_assignees ta ON ta.task_id = t.id
      WHERE t.is_archived = 0
        AND t.reminder_enabled = 1
        AND ta.user_id = ?
        AND ta.status IN ('todo', 'in_progress')
      ORDER BY
        CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END ASC,
        COALESCE(ta.next_remind_at, t.reminder_start_at, t.created_at) ASC
    `).all(actor.id) as unknown as TaskRow[];

    if (rows.length === 0) {
      return { trigger, shouldOpenModal: false, items: [], summary: this.getSummary(actor) };
    }

    const ids = rows.map((r) => r.id);
    const assigneesByTask = this.batchLoadAssignees(ids);
    const checklistByTask = this.batchLoadChecklist(ids);
    const triggered: { task: TaskRow; rec: AssigneeRow; reason: "login" | "due" }[] = [];

    for (const task of rows) {
      const rec = (assigneesByTask.get(task.id) ?? []).find((a) => a.user_id === actor.id);
      if (!rec) continue;
      const startAt = task.reminder_start_at ?? task.created_at;
      const nextAt = rec.next_remind_at ?? startAt;
      const isMatured = startAt <= now;
      const isSnoozedFuture = rec.snoozed_until !== null && rec.snoozed_until > now;
      const isDueNow = !isSnoozedFuture && nextAt <= now && (rec.last_shown_at === null || rec.last_shown_at < nextAt);

      if (trigger === "login") {
        if ((task.reminder_show_on_login === 1 && isMatured && !isSnoozedFuture) || isDueNow) {
          triggered.push({ task, rec, reason: "login" });
        }
      } else if (trigger === "session") {
        const needsDailyDigest = task.reminder_show_on_login === 1
          && isMatured
          && !isSnoozedFuture
          && rec.last_login_shown_day !== todayKey;
        if (needsDailyDigest || isDueNow) {
          triggered.push({ task, rec, reason: needsDailyDigest ? "login" : "due" });
        }
      } else if (isDueNow) {
        triggered.push({ task, rec, reason: "due" });
      }
    }

    if (triggered.length === 0) {
      return { trigger, shouldOpenModal: false, items: [], summary: this.getSummary(actor) };
    }

    this.database.exec("BEGIN IMMEDIATE");
    try {
      for (const { task, rec, reason } of triggered) {
        const nextNag = task.reminder_nag_minutes && task.reminder_nag_minutes > 0
          ? computeNextNagAt(now, task.reminder_nag_minutes, task.reminder_work_hours === 1)
          : (rec.next_remind_at ?? task.reminder_start_at ?? now);
        const nextNagCount = reason === "due" && rec.last_shown_at !== null ? rec.nag_count + 1 : rec.nag_count;
        const loginDay = (trigger === "login" || trigger === "session") ? todayKey : rec.last_login_shown_day;
        const newSeenAt = rec.seen_at ?? now;

        this.database.prepare(`
          UPDATE task_assignees
          SET next_remind_at = ?,
              snoozed_until = NULL,
              last_shown_at = ?,
              last_login_shown_day = ?,
              seen_at = ?,
              nag_count = ?,
              updated_at = ?
          WHERE id = ?
        `).run(nextNag, now, loginDay, newSeenAt, nextNagCount, now, rec.id);

        if (rec.seen_at === null) {
          this.insertCommentStmt.run(task.id, actor.id, actor.fio, "seen", "Просмотрено сотрудником", null, 1, now);
        }

        rec.next_remind_at = nextNag;
        rec.snoozed_until = null;
        rec.last_shown_at = now;
        rec.last_login_shown_day = loginDay;
        rec.seen_at = newSeenAt;
        rec.nag_count = nextNagCount;
      }
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }

    const items = triggered.map(({ task }) =>
      this.buildItemDto(task, assigneesByTask.get(task.id) ?? [], checklistByTask.get(task.id) ?? [], actor, now),
    );
    const shouldOpenModal = trigger === "login"
      || triggered.some((t) => t.reason === "login")
      || items.some((i) => i.priority === "urgent" || i.priority === "high" || !i.reminder.allowSnooze);

    return {
      trigger,
      shouldOpenModal,
      items,
      summary: this.getSummary(actor),
    };
  }

  snoozeTask(
    actor: AuthenticatedUser,
    taskId: string,
    options: { minutes?: number; untilMs?: number; preset?: string },
  ): { item: TaskDetailDto; summary: TaskSummaryDto } {
    const task = this.getTaskByIdStmt.get(taskId) as unknown as TaskRow | undefined;
    if (!task) throw new TaskError(404, "Задача не найдена.");
    if (task.reminder_enabled !== 1) throw new TaskError(400, "У этой задачи не включено напоминание.");
    const rec = this.getAssigneeForUserStmt.get(taskId, actor.id) as unknown as AssigneeRow | undefined;
    if (!rec) throw new TaskError(403, "Вы не являетесь исполнителем этой задачи.");
    if (!isOpenStatus(rec.status)) throw new TaskError(409, "Задача уже закрыта.");
    if (task.reminder_allow_snooze !== 1 && !actor.isAdmin) {
      throw new TaskError(403, "Администратор запретил откладывать напоминание по этой задаче.");
    }

    const now = this.now();
    let untilMs: number;
    let label: string;
    if (options.preset === "tomorrow_morning") {
      untilMs = computeTomorrowMorningMs(now, 9, 0);
      label = "Напоминание отложено до завтра 09:00";
    } else if (typeof options.untilMs === "number" && Number.isFinite(options.untilMs) && options.untilMs > now) {
      untilMs = Math.round(options.untilMs);
      label = "Напоминание отложено";
    } else {
      const minutes = Number(options.minutes ?? 30);
      if (!Number.isFinite(minutes) || minutes < 1 || minutes > 43_200) {
        throw new TaskError(400, "Укажите корректное время отсрочки (от 1 мин до 30 дней).");
      }
      untilMs = now + Math.round(minutes) * 60_000;
      label = minutes >= 60 && minutes % 60 === 0
        ? `Напоминание отложено на ${minutes / 60} ч.`
        : `Напоминание отложено на ${Math.round(minutes)} мин.`;
    }

    this.database.exec("BEGIN IMMEDIATE");
    try {
      this.database.prepare(`
        UPDATE task_assignees
        SET snoozed_until = ?,
            next_remind_at = ?,
            last_shown_at = ?,
            seen_at = COALESCE(seen_at, ?),
            updated_at = ?
        WHERE id = ?
      `).run(untilMs, untilMs, now, now, now, rec.id);
      this.insertCommentStmt.run(taskId, actor.id, actor.fio, "snoozed", label, null, 1, now);
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }

    this.notifyUsersChanged([actor.id, task.created_by_user_id]);
    return { item: this.getTaskDetail(actor, taskId), summary: this.getSummary(actor) };
  }

  // --- Status Change (with Recurring Reschedule & Admin Notifications) ---
  setTaskStatus(
    actor: AuthenticatedUser,
    taskId: string,
    rawStatus: unknown,
    rawNote?: unknown,
    targetUserId?: string,
  ): { item: TaskDetailDto; summary: TaskSummaryDto; rescheduledTo: number | null } {
    if (!isOneOf(TASK_STATUSES, rawStatus)) {
      throw new TaskError(400, "Недопустимый статус задачи.");
    }
    const task = this.getTaskByIdStmt.get(taskId) as unknown as TaskRow | undefined;
    if (!task) throw new TaskError(404, "Задача не найдена.");

    const allAssignees = this.getAssigneesByTaskStmt.all(taskId) as unknown as AssigneeRow[];
    const effectiveUserId = (actor.isAdmin && targetUserId) ? targetUserId : actor.id;
    const myRow = allAssignees.find((a) => a.user_id === effectiveUserId) ?? null;

    if (!myRow && !actor.isAdmin) {
      throw new TaskError(403, "Вы не являетесь исполнителем этой задачи.");
    }

    const note = cleanText(rawNote, TASK_LIMITS.maxNoteLength);
    if (rawStatus === "done" && task.reminder_enabled === 1 && task.reminder_require_comment === 1 && !actor.isAdmin && !note) {
      throw new TaskError(400, "Для завершения этой задачи обязательно укажите комментарий.");
    }

    const now = this.now();
    const isShared = task.completion_mode === "shared";
    const targets = isShared || (!myRow && actor.isAdmin) ? allAssignees : (myRow ? [myRow] : []);
    if (targets.length === 0) throw new TaskError(404, "Исполнители задачи не найдены.");

    const recurrence = rowToRecurrence(task);
    const nextRecurrenceAt = rawStatus === "done" && task.reminder_enabled === 1
      ? computeNextRecurrenceAt(recurrence, task.reminder_start_at ?? task.created_at, now)
      : null;

    const notifyCreator = task.assigned_by_admin === 1
      && task.reminder_notify_creator === 1
      && task.created_by_user_id !== actor.id
      && (rawStatus === "done" || rawStatus === "not_done");

    this.database.exec("BEGIN IMMEDIATE");
    try {
      if (nextRecurrenceAt !== null) {
        // Recurring task completed -> record completion & schedule next occurrence!
        for (const t of targets) {
          this.database.prepare(`
            UPDATE task_assignees
            SET status = 'todo',
                status_note = ?,
                status_changed_at = ?,
                status_changed_by_user_id = ?,
                status_changed_by_fio = ?,
                next_remind_at = ?,
                snoozed_until = NULL,
                last_shown_at = NULL,
                last_login_shown_day = NULL,
                seen_at = NULL,
                completion_count = completion_count + 1,
                nag_count = 0,
                updated_at = ?
            WHERE id = ?
          `).run(note, now, actor.id, actor.fio, nextRecurrenceAt, now, t.id);
        }
        // Reset checklist items for next cycle when shared or single assignee
        if (isShared || allAssignees.length <= 1) {
          this.database.prepare("UPDATE tasks SET reminder_start_at = ?, updated_at = ? WHERE id = ?").run(nextRecurrenceAt, now, taskId);
          this.database.prepare("UPDATE task_checklist_items SET done = 0, done_by_user_id = NULL, done_by_fio = NULL, done_at = NULL WHERE task_id = ?").run(taskId);
        } else {
          this.database.prepare("UPDATE tasks SET updated_at = ? WHERE id = ?").run(now, taskId);
        }
        const commentText = note
          ? `Выполнено (${note}). Запланирован следующий повтор.`
          : "Выполнено. Запланирован следующий повтор.";
        this.insertCommentStmt.run(
          taskId,
          actor.id,
          actor.fio,
          "status",
          commentText,
          notifyCreator ? task.created_by_user_id : null,
          notifyCreator ? 0 : 1,
          now,
        );
      } else {
        for (const t of targets) {
          const nextRemind = isOpenStatus(rawStatus) && task.reminder_enabled === 1
            ? (t.next_remind_at ?? task.reminder_start_at ?? now)
            : t.next_remind_at;
          this.database.prepare(`
            UPDATE task_assignees
            SET status = ?,
                status_note = ?,
                status_changed_at = ?,
                status_changed_by_user_id = ?,
                status_changed_by_fio = ?,
                seen_at = COALESCE(seen_at, ?),
                next_remind_at = ?,
                snoozed_until = NULL,
                completion_count = completion_count + ?,
                updated_at = ?
            WHERE id = ?
          `).run(
            rawStatus,
            note,
            now,
            actor.id,
            actor.fio,
            now,
            nextRemind,
            rawStatus === "done" && t.status !== "done" ? 1 : 0,
            now,
            t.id,
          );
        }
        this.database.prepare("UPDATE tasks SET updated_at = ? WHERE id = ?").run(now, taskId);
        const commentText = note
          ? `Статус: ${STATUS_LABELS_RU[rawStatus]} (${note})`
          : `Статус: ${STATUS_LABELS_RU[rawStatus]}`;
        this.insertCommentStmt.run(
          taskId,
          actor.id,
          actor.fio,
          "status",
          commentText,
          notifyCreator ? task.created_by_user_id : null,
          notifyCreator ? 0 : 1,
          now,
        );
      }
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }

    const affected = new Set<string>([actor.id, task.created_by_user_id, ...targets.map((t) => t.user_id)]);
    this.notifyUsersChanged(affected);

    if (notifyCreator) {
      this.pushToUser(task.created_by_user_id, {
        type: "task_status_notification",
        taskId,
        taskTitle: task.title,
        actorFio: actor.fio,
        status: rawStatus,
        note,
        rescheduledTo: nextRecurrenceAt,
      });
    }

    return {
      item: this.getTaskDetail(actor, taskId),
      summary: this.getSummary(actor),
      rescheduledTo: nextRecurrenceAt,
    };
  }

  toggleChecklistItem(
    actor: AuthenticatedUser,
    taskId: string,
    itemId: string,
    explicitDone?: boolean,
  ): { item: TaskDetailDto; summary: TaskSummaryDto } {
    const task = this.getTaskByIdStmt.get(taskId) as unknown as TaskRow | undefined;
    if (!task) throw new TaskError(404, "Задача не найдена.");
    const myRow = this.getAssigneeForUserStmt.get(taskId, actor.id) as unknown as AssigneeRow | undefined;
    const canEdit = actor.isAdmin || (task.created_by_user_id === actor.id && task.assigned_by_admin === 0);
    if (!myRow && !canEdit) throw new TaskError(403, "Нет прав изменять чек-лист этой задачи.");

    const clRow = this.database.prepare(
      "SELECT * FROM task_checklist_items WHERE id = ? AND task_id = ?",
    ).get(itemId, taskId) as unknown as ChecklistRow | undefined;
    if (!clRow) throw new TaskError(404, "Пункт чек-листа не найден.");

    const nextDone = typeof explicitDone === "boolean" ? explicitDone : clRow.done !== 1;
    const now = this.now();
    this.database.exec("BEGIN IMMEDIATE");
    try {
      this.database.prepare(`
        UPDATE task_checklist_items
        SET done = ?, done_by_user_id = ?, done_by_fio = ?, done_at = ?
        WHERE id = ?
      `).run(nextDone ? 1 : 0, nextDone ? actor.id : null, nextDone ? actor.fio : null, nextDone ? now : null, itemId);
      this.database.prepare("UPDATE tasks SET updated_at = ? WHERE id = ?").run(now, taskId);
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }

    const assignees = this.getAssigneesByTaskStmt.all(taskId) as unknown as AssigneeRow[];
    this.notifyUsersChanged([actor.id, task.created_by_user_id, ...assignees.map((a) => a.user_id)]);
    return { item: this.getTaskDetail(actor, taskId), summary: this.getSummary(actor) };
  }

  addComment(actor: AuthenticatedUser, taskId: string, rawBody: unknown): { item: TaskDetailDto } {
    const task = this.getTaskByIdStmt.get(taskId) as unknown as TaskRow | undefined;
    if (!task) throw new TaskError(404, "Задача не найдена.");
    const assignees = this.getAssigneesByTaskStmt.all(taskId) as unknown as AssigneeRow[];
    const isAssignee = assignees.some((a) => a.user_id === actor.id);
    if (!actor.isAdmin && !isAssignee && task.created_by_user_id !== actor.id) {
      throw new TaskError(403, "Нет доступа к комментариям этой задачи.");
    }
    const body = cleanText(rawBody, TASK_LIMITS.maxCommentLength);
    if (!body) throw new TaskError(400, "Введите текст комментария.");
    const now = this.now();
    this.insertCommentStmt.run(taskId, actor.id, actor.fio, "comment", body, null, 1, now);
    this.database.prepare("UPDATE tasks SET updated_at = ? WHERE id = ?").run(now, taskId);
    this.notifyUsersChanged([actor.id, task.created_by_user_id, ...assignees.map((a) => a.user_id)]);
    return { item: this.getTaskDetail(actor, taskId) };
  }

  markNotificationsRead(actor: AuthenticatedUser): { summary: TaskSummaryDto } {
    this.markNotificationsReadStmt.run(actor.id);
    const summary = this.getSummary(actor);
    this.pushToUser(actor.id, { type: "tasks_changed", summary });
    return { summary };
  }

  // --- List & Summary ---
  listTasks(actor: AuthenticatedUser, query: TaskListQuery = {}): { items: TaskItemDto[]; summary: TaskSummaryDto } {
    const scope: TaskScope = query.scope && isOneOf(TASK_SCOPES, query.scope) ? query.scope : "mine";
    if ((scope === "assigned" || scope === "all") && !actor.isAdmin) {
      throw new TaskError(403, "Просмотр задач других сотрудников доступен только администратору.");
    }

    const now = this.now();
    let rows: TaskRow[];
    if (scope === "mine") {
      rows = this.database.prepare(`
        SELECT t.*
        FROM tasks t
        INNER JOIN task_assignees ta ON ta.task_id = t.id
        WHERE t.is_archived = 0 AND ta.user_id = ?
        ORDER BY
          CASE ta.status WHEN 'in_progress' THEN 0 WHEN 'todo' THEN 1 WHEN 'not_done' THEN 2 ELSE 3 END ASC,
          CASE WHEN t.reminder_enabled = 1 AND ta.next_remind_at <= ? AND ta.status IN ('todo','in_progress') THEN 0 ELSE 1 END ASC,
          COALESCE(t.deadline_at, ta.next_remind_at, 9999999999999) ASC,
          CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END ASC,
          t.created_at DESC
        LIMIT 400
      `).all(actor.id, now) as unknown as TaskRow[];
    } else if (scope === "done" || scope === "not_done") {
      if (actor.isAdmin) {
        rows = this.database.prepare(`
          SELECT DISTINCT t.*
          FROM tasks t
          INNER JOIN task_assignees ta ON ta.task_id = t.id
          WHERE t.is_archived = 0 AND ta.status = ?
          ORDER BY t.updated_at DESC
          LIMIT 400
        `).all(scope) as unknown as TaskRow[];
      } else {
        rows = this.database.prepare(`
          SELECT t.*
          FROM tasks t
          INNER JOIN task_assignees ta ON ta.task_id = t.id
          WHERE t.is_archived = 0 AND ta.user_id = ? AND ta.status = ?
          ORDER BY ta.updated_at DESC
          LIMIT 400
        `).all(actor.id, scope) as unknown as TaskRow[];
      }
    } else if (scope === "assigned") {
      rows = this.database.prepare(`
        SELECT t.*
        FROM tasks t
        WHERE t.is_archived = 0 AND t.assigned_by_admin = 1 AND t.created_by_user_id = ?
        ORDER BY t.updated_at DESC
        LIMIT 400
      `).all(actor.id) as unknown as TaskRow[];
    } else {
      rows = this.database.prepare(`
        SELECT t.*
        FROM tasks t
        WHERE t.is_archived = 0
        ORDER BY t.updated_at DESC
        LIMIT 500
      `).all() as unknown as TaskRow[];
    }

    const ids = rows.map((r) => r.id);
    const assigneesByTask = this.batchLoadAssignees(ids);
    const checklistByTask = this.batchLoadChecklist(ids);
    let items = rows.map((t) => this.buildItemDto(t, assigneesByTask.get(t.id) ?? [], checklistByTask.get(t.id) ?? [], actor, now));

    if (query.priority) items = items.filter((item) => item.priority === query.priority);
    if (query.source === "admin") items = items.filter((item) => item.assignedByAdmin);
    else if (query.source === "personal") items = items.filter((item) => !item.assignedByAdmin);
    if (query.withReminder === "1") items = items.filter((item) => item.reminder.enabled);
    else if (query.withReminder === "0") items = items.filter((item) => !item.reminder.enabled);
    if (query.assigneeId && actor.isAdmin) {
      items = items.filter((item) => (assigneesByTask.get(item.id) ?? []).some((a) => a.user_id === query.assigneeId));
    }
    if (query.status) {
      items = items.filter((item) => {
        const list = assigneesByTask.get(item.id) ?? [];
        if (query.status === "overdue") {
          return item.myAssignee ? item.myAssignee.isOverdue : item.overdueAssigneeCount > 0;
        }
        return item.myAssignee ? item.myAssignee.status === query.status : list.some((a) => a.status === query.status);
      });
    }
    if (query.q && query.q.trim()) {
      const needle = query.q.trim().toLocaleLowerCase("ru-RU");
      items = items.filter((item) => {
        const hay = [
          item.title,
          item.description,
          item.createdByFio,
          item.targetPositionName ?? "",
          item.reminder.summary,
          item.link?.label ?? "",
          item.link?.query ?? "",
          ...item.checklist.map((c) => c.title),
          ...item.assigneesPreview.map((a) => `${a.userFio} ${a.statusNote}`),
        ].join(" ").toLocaleLowerCase("ru-RU");
        return hay.includes(needle);
      });
    }

    return { items, summary: this.getSummary(actor) };
  }

  getSummary(actor: AuthenticatedUser): TaskSummaryDto {
    const now = this.now();
    const myRows = this.database.prepare(`
      SELECT ta.status, ta.next_remind_at, ta.snoozed_until, t.deadline_at, t.priority, t.reminder_enabled, t.reminder_start_at, t.created_at
      FROM task_assignees ta
      INNER JOIN tasks t ON t.id = ta.task_id
      WHERE ta.user_id = ? AND t.is_archived = 0
    `).all(actor.id) as {
      status: string;
      next_remind_at: number | null;
      snoozed_until: number | null;
      deadline_at: number | null;
      priority: string;
      reminder_enabled: number;
      reminder_start_at: number | null;
      created_at: number;
    }[];

    let todoMineCount = 0;
    let inProgressMineCount = 0;
    let doneMineCount = 0;
    let notDoneMineCount = 0;
    let overdueMineCount = 0;
    let dueReminderCount = 0;
    let urgentDueCount = 0;

    for (const r of myRows) {
      if (r.status === "done") doneMineCount += 1;
      else if (r.status === "not_done") notDoneMineCount += 1;
      else if (r.status === "in_progress") inProgressMineCount += 1;
      else todoMineCount += 1;

      if (isOpenStatus(r.status)) {
        const snoozedActive = r.snoozed_until !== null && r.snoozed_until > now;
        const due = r.reminder_enabled === 1 && !snoozedActive && r.next_remind_at !== null && r.next_remind_at <= now;
        if (due) {
          dueReminderCount += 1;
          if (r.priority === "urgent" || r.priority === "high") urgentDueCount += 1;
        }
        const overdue = (r.deadline_at !== null && r.deadline_at <= now)
          || (due && (r.reminder_start_at ?? r.created_at) <= now);
        if (overdue) overdueMineCount += 1;
      }
    }

    let assignedOpenCount = 0;
    let assignedDoneCount = 0;
    let assignedNotDoneCount = 0;
    let assignedOverdueCount = 0;
    if (actor.isAdmin) {
      const assignedRows = this.database.prepare(`
        SELECT t.id AS task_id, ta.status, ta.next_remind_at, ta.snoozed_until, t.deadline_at, t.reminder_enabled, t.reminder_start_at, t.created_at
        FROM task_assignees ta
        INNER JOIN tasks t ON t.id = ta.task_id
        WHERE t.created_by_user_id = ? AND t.assigned_by_admin = 1 AND t.is_archived = 0
      `).all(actor.id) as {
        task_id: string;
        status: string;
        next_remind_at: number | null;
        snoozed_until: number | null;
        deadline_at: number | null;
        reminder_enabled: number;
        reminder_start_at: number | null;
        created_at: number;
      }[];
      const byTask = new Map<string, { hasOpen: boolean; hasNotDone: boolean; hasDone: boolean; hasOverdue: boolean }>();
      for (const r of assignedRows) {
        let agg = byTask.get(r.task_id);
        if (!agg) {
          agg = { hasOpen: false, hasNotDone: false, hasDone: false, hasOverdue: false };
          byTask.set(r.task_id, agg);
        }
        if (r.status === "done") {
          agg.hasDone = true;
        } else if (r.status === "not_done") {
          agg.hasNotDone = true;
        } else {
          agg.hasOpen = true;
          const snoozedActive = r.snoozed_until !== null && r.snoozed_until > now;
          const overdue = (r.deadline_at !== null && r.deadline_at <= now)
            || (r.reminder_enabled === 1 && !snoozedActive && r.next_remind_at !== null && r.next_remind_at <= now && (r.reminder_start_at ?? r.created_at) <= now);
          if (overdue) agg.hasOverdue = true;
        }
      }
      for (const agg of byTask.values()) {
        if (agg.hasOpen) {
          assignedOpenCount += 1;
          if (agg.hasOverdue) assignedOverdueCount += 1;
        } else if (agg.hasNotDone) {
          assignedNotDoneCount += 1;
        } else if (agg.hasDone) {
          assignedDoneCount += 1;
        }
      }
    }

    const notifications = (this.listUnreadNotificationsStmt.all(actor.id) as unknown as CommentRow[]).map(mapComment);

    return {
      openMineCount: todoMineCount + inProgressMineCount,
      todoMineCount,
      inProgressMineCount,
      doneMineCount,
      notDoneMineCount,
      overdueMineCount,
      dueReminderCount,
      urgentDueCount,
      assignedOpenCount,
      assignedDoneCount,
      assignedNotDoneCount,
      assignedOverdueCount,
      unreadNotificationsCount: notifications.length,
      notifications,
    };
  }
}
