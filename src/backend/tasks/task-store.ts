import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import type { AuthenticatedUser } from "../auth/user-auth-service.ts";
import {
  REMINDER_COMPLETION_MODES,
  REMINDER_LINK_KINDS,
  REMINDER_PRIORITIES,
  REMINDER_TARGET_MODES,
  type ReminderAssigneesCatalog,
  type ReminderAssigneeUser,
  type ReminderCompletionMode,
  type ReminderLink,
  type ReminderLinkKind,
  type ReminderPriority,
  type ReminderTargetMode,
} from "../reminders/reminder-contract.ts";
import {
  TASK_LIMITS,
  TASK_SCOPES,
  TASK_STATUSES,
  TaskError,
  type CreateTaskInput,
  type TaskAssigneeDto,
  type TaskChecklistItemDto,
  type TaskCommentDto,
  type TaskDetailDto,
  type TaskItemDto,
  type TaskScope,
  type TaskStatus,
  type TaskSummaryDto,
} from "./task-contract.ts";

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
  author_user_id: string;
  author_fio: string;
  kind: string;
  body: string;
  created_at: number;
}

export interface TaskListQuery {
  scope?: TaskScope;
  status?: TaskStatus | "overdue" | "";
  priority?: ReminderPriority | "";
  assigneeId?: string;
  source?: "admin" | "personal" | "";
  q?: string;
}

const LINK_LABELS: Record<ReminderLinkKind, string> = {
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

function parseLink(raw: CreateTaskInput["link"]): ReminderLink | null {
  if (!raw || typeof raw !== "object" || !raw.kind) return null;
  if (!isOneOf(REMINDER_LINK_KINDS, raw.kind)) {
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

function isAssigneeOverdue(row: AssigneeRow, task: TaskRow, now: number): boolean {
  if (row.status === "done" || row.status === "not_done") return false;
  return task.deadline_at !== null && task.deadline_at <= now;
}

function mapAssignee(row: AssigneeRow, task: TaskRow, now: number): TaskAssigneeDto {
  const status: TaskStatus = isOneOf(TASK_STATUSES, row.status) ? row.status : "todo";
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
    isOverdue: isAssigneeOverdue(row, task, now),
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
  const kind = (row.kind === "status" || row.kind === "created" || row.kind === "updated") ? row.kind : "comment";
  return {
    id: row.id,
    taskId: row.task_id,
    authorUserId: row.author_user_id,
    authorFio: row.author_fio,
    kind,
    body: row.body,
    createdAt: row.created_at,
  };
}

export class TaskService {
  private readonly database: DatabaseSync;
  private readonly getAssigneesCatalog: () => ReminderAssigneesCatalog;
  private readonly now: () => number;
  private readonly broadcastEvent?: (userIds: Iterable<string>, event: unknown) => void;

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

  constructor(
    databasePath: string,
    options: {
      getAssigneesCatalog?: () => ReminderAssigneesCatalog;
      now?: () => number;
      broadcastEvent?: (userIds: Iterable<string>, event: unknown) => void;
    } = {},
  ) {
    mkdirSync(dirname(databasePath), { recursive: true });
    this.database = new DatabaseSync(databasePath);
    this.getAssigneesCatalog = options.getAssigneesCatalog ?? (() => ({ users: [], positions: [] }));
    this.now = options.now ?? (() => Date.now());
    this.broadcastEvent = options.broadcastEvent;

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
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_task_assignees_user_status
        ON task_assignees(user_id, status, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_task_assignees_task
        ON task_assignees(task_id);
      CREATE INDEX IF NOT EXISTS idx_task_checklist_task
        ON task_checklist_items(task_id, position);
      CREATE INDEX IF NOT EXISTS idx_task_comments_task
        ON task_comments(task_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_tasks_creator
        ON tasks(created_by_user_id, is_archived, updated_at DESC);
    `);

    this.insertTaskStmt = this.database.prepare(`
      INSERT INTO tasks (
        id, title, description, priority,
        created_by_user_id, created_by_fio, assigned_by_admin,
        target_mode, target_position_id, target_position_name, completion_mode,
        deadline_at, link_kind, link_label, link_query,
        is_archived, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    `);

    this.updateTaskStmt = this.database.prepare(`
      UPDATE tasks SET
        title = ?, description = ?, priority = ?,
        target_mode = ?, target_position_id = ?, target_position_name = ?, completion_mode = ?,
        deadline_at = ?, link_kind = ?, link_label = ?, link_query = ?,
        updated_at = ?
      WHERE id = ?
    `);

    this.deleteTaskStmt = this.database.prepare("DELETE FROM tasks WHERE id = ?");
    this.getTaskByIdStmt = this.database.prepare("SELECT * FROM tasks WHERE id = ?");
    this.insertAssigneeStmt = this.database.prepare(`
      INSERT INTO task_assignees (
        id, task_id, user_id, user_fio, status, status_note,
        status_changed_at, status_changed_by_user_id, status_changed_by_fio,
        seen_at, updated_at
      ) VALUES (?, ?, ?, ?, 'todo', '', NULL, NULL, NULL, NULL, ?)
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
      INSERT INTO task_comments (task_id, author_user_id, author_fio, kind, body, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    this.getCommentsByTaskStmt = this.database.prepare(
      "SELECT * FROM task_comments WHERE task_id = ? ORDER BY created_at DESC, id DESC LIMIT 100",
    );
  }

  close(): void {
    this.database.close();
  }

  listAssigneesFor(user: AuthenticatedUser): ReminderAssigneesCatalog {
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
    const requestedMode: ReminderTargetMode = isOneOf(REMINDER_TARGET_MODES, input.targetMode)
      ? input.targetMode
      : "self";

    if (!actor.isAdmin) {
      if (requestedMode !== "self") {
        throw new TaskError(403, "Сотрудник может создавать задачи только для себя.");
      }
      if (Array.isArray(input.assigneeUserIds) && input.assigneeUserIds.some((id) => id !== actor.id)) {
        throw new TaskError(403, "Ставить задачи другим сотрудникам может только администратор.");
      }
      return {
        targetMode: "self" as ReminderTargetMode,
        targetPositionId: null as string | null,
        targetPositionName: null as string | null,
        assignees: [{ id: actor.id, fio: actor.fio }],
        assignedByAdmin: false,
      };
    }

    const catalog = this.listAssigneesFor(actor);
    const byId = new Map<string, ReminderAssigneeUser>(catalog.users.map((u) => [u.id, u]));

    if (requestedMode === "self") {
      return {
        targetMode: "self" as ReminderTargetMode,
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
        targetMode: "all" as ReminderTargetMode,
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
        targetMode: "position" as ReminderTargetMode,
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
      targetMode: (onlySelf ? "self" : assignees.length === 1 ? "user" : "users") as ReminderTargetMode,
      targetPositionId: null,
      targetPositionName: null,
      assignees,
      assignedByAdmin: !onlySelf,
    };
  }

  private validateInput(actor: AuthenticatedUser, input: CreateTaskInput) {
    const title = cleanText(input.title, TASK_LIMITS.maxTitleLength);
    if (!title) throw new TaskError(400, "Введите название задачи.");
    const description = cleanText(input.description, TASK_LIMITS.maxDescriptionLength);
    const priority: ReminderPriority = isOneOf(REMINDER_PRIORITIES, input.priority) ? input.priority : "normal";
    const target = this.resolveTargetAssignees(actor, input);
    const completionMode: ReminderCompletionMode = target.assignees.length > 1 && isOneOf(REMINDER_COMPLETION_MODES, input.completionMode)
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

    return {
      title,
      description,
      priority,
      ...target,
      completionMode,
      deadlineAt,
      link,
      checklist,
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
    const link: ReminderLink | null = task.link_kind && isOneOf(REMINDER_LINK_KINDS, task.link_kind)
      ? { kind: task.link_kind, label: task.link_label || LINK_LABELS[task.link_kind], query: task.link_query || "" }
      : null;

    const canEdit = viewer.isAdmin || (isCreator && task.assigned_by_admin === 0);
    const canDelete = canEdit;
    const canChangeStatus = Boolean(myAssignee || viewer.isAdmin);
    const canToggleChecklist = Boolean(myAssignee || canEdit);

    return {
      id: task.id,
      title: task.title,
      description: task.description,
      priority: isOneOf(REMINDER_PRIORITIES, task.priority) ? task.priority : "normal",
      createdByUserId: task.created_by_user_id,
      createdByFio: task.created_by_fio,
      assignedByAdmin: task.assigned_by_admin === 1,
      targetMode: isOneOf(REMINDER_TARGET_MODES, task.target_mode) ? task.target_mode : "self",
      targetPositionId: task.target_position_id ?? null,
      targetPositionName: task.target_position_name ?? null,
      completionMode: isOneOf(REMINDER_COMPLETION_MODES, task.completion_mode) ? task.completion_mode : "individual",
      deadlineAt: task.deadline_at ?? null,
      link,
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
      })),
      canEdit,
      canDelete,
      canChangeStatus,
      canToggleChecklist,
    };
  }

  private pushChanged(userIds: Iterable<string>): void {
    this.broadcastEvent?.(userIds, { type: "tasks_changed" });
  }

  createTask(actor: AuthenticatedUser, input: CreateTaskInput): TaskDetailDto {
    const now = this.now();
    const norm = this.validateInput(actor, input);
    const id = randomUUID();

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
        now,
        now,
      );

      for (const a of norm.assignees) {
        this.insertAssigneeStmt.run(randomUUID(), id, a.id, a.fio, now);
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

      this.insertCommentStmt.run(id, actor.id, actor.fio, "created", summary, now);
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }

    const affected = new Set<string>([actor.id, ...norm.assignees.map((a) => a.id)]);
    this.pushChanged(affected);
    return this.getTaskDetail(actor, id);
  }

  updateTask(actor: AuthenticatedUser, id: string, input: CreateTaskInput): TaskDetailDto {
    const existing = this.getTaskByIdStmt.get(id) as unknown as TaskRow | undefined;
    if (!existing) throw new TaskError(404, "Задача не найдена.");
    const canEdit = actor.isAdmin || (existing.created_by_user_id === actor.id && existing.assigned_by_admin === 0);
    if (!canEdit) throw new TaskError(403, "Нельзя редактировать задачу, поставленную администратором.");

    const now = this.now();
    const norm = this.validateInput(actor, input);
    const oldAssignees = this.getAssigneesByTaskStmt.all(id) as unknown as AssigneeRow[];
    const oldByUserId = new Map(oldAssignees.map((a) => [a.user_id, a]));
    const newUserIds = new Set(norm.assignees.map((a) => a.id));
    const oldChecklist = this.getChecklistByTaskStmt.all(id) as unknown as ChecklistRow[];
    const oldChecklistById = new Map(oldChecklist.map((c) => [c.id, c]));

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
        now,
        id,
      );

      for (const oldA of oldAssignees) {
        if (!newUserIds.has(oldA.user_id)) {
          this.database.prepare("DELETE FROM task_assignees WHERE id = ?").run(oldA.id);
        }
      }
      for (const a of norm.assignees) {
        if (!oldByUserId.has(a.id)) {
          this.insertAssigneeStmt.run(randomUUID(), id, a.id, a.fio, now);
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

      this.insertCommentStmt.run(id, actor.id, actor.fio, "updated", "Параметры задачи обновлены", now);
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }

    const affected = new Set<string>([actor.id, ...oldAssignees.map((a) => a.user_id), ...norm.assignees.map((a) => a.id)]);
    this.pushChanged(affected);
    return this.getTaskDetail(actor, id);
  }

  deleteTask(actor: AuthenticatedUser, id: string): { deleted: boolean } {
    const existing = this.getTaskByIdStmt.get(id) as unknown as TaskRow | undefined;
    if (!existing) throw new TaskError(404, "Задача не найдена.");
    const canDelete = actor.isAdmin || (existing.created_by_user_id === actor.id && existing.assigned_by_admin === 0);
    if (!canDelete) throw new TaskError(403, "Нельзя удалить задачу, поставленную администратором.");
    const assignees = this.getAssigneesByTaskStmt.all(id) as unknown as AssigneeRow[];
    this.deleteTaskStmt.run(id);
    this.pushChanged([actor.id, existing.created_by_user_id, ...assignees.map((a) => a.user_id)]);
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
    // Auto-record first seen timestamp when assignee opens task detail
    const myRow = assignees.find((a) => a.user_id === actor.id);
    if (myRow && myRow.seen_at === null) {
      this.database.prepare("UPDATE task_assignees SET seen_at = ?, updated_at = ? WHERE id = ?").run(now, now, myRow.id);
      myRow.seen_at = now;
      if (task.created_by_user_id !== actor.id) {
        this.pushChanged([task.created_by_user_id]);
      }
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

  setTaskStatus(
    actor: AuthenticatedUser,
    taskId: string,
    rawStatus: unknown,
    rawNote?: unknown,
    targetUserId?: string,
  ): { item: TaskDetailDto; summary: TaskSummaryDto } {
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
    const now = this.now();
    const isShared = task.completion_mode === "shared";
    const targets = isShared || (!myRow && actor.isAdmin) ? allAssignees : (myRow ? [myRow] : []);
    if (targets.length === 0) throw new TaskError(404, "Исполнители задачи не найдены.");

    this.database.exec("BEGIN IMMEDIATE");
    try {
      for (const t of targets) {
        this.database.prepare(`
          UPDATE task_assignees
          SET status = ?,
              status_note = ?,
              status_changed_at = ?,
              status_changed_by_user_id = ?,
              status_changed_by_fio = ?,
              seen_at = COALESCE(seen_at, ?),
              updated_at = ?
          WHERE id = ?
        `).run(rawStatus, note, now, actor.id, actor.fio, now, now, t.id);
      }
      this.database.prepare("UPDATE tasks SET updated_at = ? WHERE id = ?").run(now, taskId);
      const commentText = note
        ? `Статус: ${STATUS_LABELS_RU[rawStatus]} (${note})`
        : `Статус: ${STATUS_LABELS_RU[rawStatus]}`;
      this.insertCommentStmt.run(taskId, actor.id, actor.fio, "status", commentText, now);
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }

    const affected = new Set<string>([actor.id, task.created_by_user_id, ...targets.map((t) => t.user_id)]);
    this.pushChanged(affected);

    // Notify admin live if employee marked task done or not_done
    if (task.assigned_by_admin === 1 && task.created_by_user_id !== actor.id && (rawStatus === "done" || rawStatus === "not_done")) {
      this.broadcastEvent?.([task.created_by_user_id], {
        type: "task_status_notification",
        taskId,
        taskTitle: task.title,
        actorFio: actor.fio,
        status: rawStatus,
        note,
      });
    }

    return {
      item: this.getTaskDetail(actor, taskId),
      summary: this.getSummary(actor),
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
    this.pushChanged([actor.id, task.created_by_user_id, ...assignees.map((a) => a.user_id)]);
    return {
      item: this.getTaskDetail(actor, taskId),
      summary: this.getSummary(actor),
    };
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
    this.insertCommentStmt.run(taskId, actor.id, actor.fio, "comment", body, now);
    this.database.prepare("UPDATE tasks SET updated_at = ? WHERE id = ?").run(now, taskId);
    this.pushChanged([actor.id, task.created_by_user_id, ...assignees.map((a) => a.user_id)]);
    return { item: this.getTaskDetail(actor, taskId) };
  }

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
          CASE WHEN t.deadline_at IS NOT NULL AND ta.status IN ('todo','in_progress') THEN 0 ELSE 1 END ASC,
          COALESCE(t.deadline_at, 9999999999999) ASC,
          CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END ASC,
          t.created_at DESC
        LIMIT 400
      `).all(actor.id) as unknown as TaskRow[];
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

    if (query.priority) {
      items = items.filter((item) => item.priority === query.priority);
    }
    if (query.source === "admin") {
      items = items.filter((item) => item.assignedByAdmin);
    } else if (query.source === "personal") {
      items = items.filter((item) => !item.assignedByAdmin);
    }
    if (query.assigneeId && actor.isAdmin) {
      items = items.filter((item) => (assigneesByTask.get(item.id) ?? []).some((a) => a.user_id === query.assigneeId));
    }
    if (query.status) {
      items = items.filter((item) => {
        const list = assigneesByTask.get(item.id) ?? [];
        if (query.status === "overdue") {
          return item.myAssignee ? item.myAssignee.isOverdue : item.overdueAssigneeCount > 0;
        }
        return item.myAssignee
          ? item.myAssignee.status === query.status
          : list.some((a) => a.status === query.status);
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
          item.link?.label ?? "",
          item.link?.query ?? "",
          ...item.checklist.map((c) => c.title),
          ...item.assigneesPreview.map((a) => `${a.userFio} ${a.statusNote}`),
        ].join(" ").toLocaleLowerCase("ru-RU");
        return hay.includes(needle);
      });
    }

    return {
      items,
      summary: this.getSummary(actor),
    };
  }

  getSummary(actor: AuthenticatedUser): TaskSummaryDto {
    const now = this.now();
    const myRows = this.database.prepare(`
      SELECT ta.status, t.deadline_at
      FROM task_assignees ta
      INNER JOIN tasks t ON t.id = ta.task_id
      WHERE ta.user_id = ? AND t.is_archived = 0
    `).all(actor.id) as { status: string; deadline_at: number | null }[];

    let todoMineCount = 0;
    let inProgressMineCount = 0;
    let doneMineCount = 0;
    let notDoneMineCount = 0;
    let overdueMineCount = 0;
    for (const r of myRows) {
      if (r.status === "done") doneMineCount += 1;
      else if (r.status === "not_done") notDoneMineCount += 1;
      else if (r.status === "in_progress") inProgressMineCount += 1;
      else todoMineCount += 1;
      if ((r.status === "todo" || r.status === "in_progress") && r.deadline_at !== null && r.deadline_at <= now) {
        overdueMineCount += 1;
      }
    }

    let assignedOpenCount = 0;
    let assignedDoneCount = 0;
    let assignedNotDoneCount = 0;
    let assignedOverdueCount = 0;
    if (actor.isAdmin) {
      const assignedRows = this.database.prepare(`
        SELECT ta.status, t.deadline_at
        FROM task_assignees ta
        INNER JOIN tasks t ON t.id = ta.task_id
        WHERE t.created_by_user_id = ? AND t.assigned_by_admin = 1 AND t.is_archived = 0
      `).all(actor.id) as { status: string; deadline_at: number | null }[];
      for (const r of assignedRows) {
        if (r.status === "done") assignedDoneCount += 1;
        else if (r.status === "not_done") assignedNotDoneCount += 1;
        else {
          assignedOpenCount += 1;
          if (r.deadline_at !== null && r.deadline_at <= now) assignedOverdueCount += 1;
        }
      }
    }

    return {
      openMineCount: todoMineCount + inProgressMineCount,
      todoMineCount,
      inProgressMineCount,
      doneMineCount,
      notDoneMineCount,
      overdueMineCount,
      assignedOpenCount,
      assignedDoneCount,
      assignedNotDoneCount,
      assignedOverdueCount,
    };
  }
}
