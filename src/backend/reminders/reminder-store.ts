import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { dirname } from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import type { AuthenticatedUser } from "../auth/user-auth-service.ts";
import { writeSseEvent } from "../http/responses.ts";
import {
  REMINDER_COMPLETION_MODES,
  REMINDER_INTERVAL_UNITS,
  REMINDER_LIMITS,
  REMINDER_LINK_KINDS,
  REMINDER_PRIORITIES,
  REMINDER_RECURRENCE_KINDS,
  REMINDER_TARGET_MODES,
  ReminderError,
  type CreateReminderInput,
  type ReminderAssigneesCatalog,
  type ReminderAssigneeUser,
  type ReminderCompletionMode,
  type ReminderDetailDto,
  type ReminderDuePayload,
  type ReminderEventDto,
  type ReminderIntervalUnit,
  type ReminderItemDto,
  type ReminderLink,
  type ReminderLinkKind,
  type ReminderPriority,
  type ReminderRecipientDto,
  type ReminderRecipientStatus,
  type ReminderRecurrenceKind,
  type ReminderRecurrenceRule,
  type ReminderScope,
  type ReminderSummaryDto,
  type ReminderTargetMode,
} from "./reminder-contract.ts";
import {
  computeNextNagAt,
  computeNextRecurrenceAt,
  computeTomorrowMorningMs,
  formatRecurrenceSummary,
  samaraDayKey,
} from "./reminder-schedule.ts";

interface ReminderRow {
  id: string;
  title: string;
  body: string;
  priority: string;
  created_by_user_id: string;
  created_by_fio: string;
  assigned_by_admin: number;
  target_mode: string;
  target_position_id: string | null;
  target_position_name: string | null;
  completion_mode: string;
  show_on_login: number;
  allow_snooze: number;
  require_comment: number;
  notify_creator_on_complete: number;
  nag_interval_minutes: number | null;
  work_hours_only: number;
  recurrence_kind: string;
  recurrence_interval: number;
  recurrence_unit: string;
  recurrence_weekdays: string | null;
  recurrence_month_day: number | null;
  recurrence_time: string | null;
  recurrence_end_at: number | null;
  due_at: number;
  deadline_at: number | null;
  link_kind: string | null;
  link_label: string | null;
  link_query: string | null;
  is_archived: number;
  created_at: number;
  updated_at: number;
}

interface RecipientRow {
  id: string;
  reminder_id: string;
  user_id: string;
  user_fio: string;
  status: string;
  next_remind_at: number;
  snoozed_until: number | null;
  last_shown_at: number | null;
  last_login_shown_day: string | null;
  seen_at: number | null;
  completed_at: number | null;
  completed_by_user_id: string | null;
  completed_by_fio: string | null;
  completion_comment: string;
  completion_count: number;
  nag_count: number;
  updated_at: number;
}

interface EventRow {
  id: number;
  reminder_id: string;
  reminder_title?: string;
  recipient_id: string | null;
  actor_user_id: string;
  actor_fio: string;
  event_type: string;
  details: string;
  notify_user_id: string | null;
  notify_read: number;
  created_at: number;
}

export interface ReminderListQuery {
  scope?: ReminderScope;
  priority?: ReminderPriority | "";
  status?: "active" | "overdue" | "snoozed" | "completed" | "";
  assigneeId?: string;
  source?: "admin" | "personal" | "";
  q?: string;
}

interface SseClientEntry {
  response: ServerResponse;
  user: AuthenticatedUser;
}

const DEFAULT_RECURRENCE: ReminderRecurrenceRule = {
  kind: "none",
  interval: 1,
  unit: "days",
  weekdays: [],
  monthDay: null,
  time: null,
  endAt: null,
};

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

function parseRecurrenceRule(raw: Partial<ReminderRecurrenceRule> | null | undefined): ReminderRecurrenceRule {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_RECURRENCE };
  const kind: ReminderRecurrenceKind = isOneOf(REMINDER_RECURRENCE_KINDS, raw.kind) ? raw.kind : "none";
  if (kind === "none") return { ...DEFAULT_RECURRENCE };
  const rawInterval = Number(raw.interval ?? 1);
  if (!Number.isInteger(rawInterval) || rawInterval < REMINDER_LIMITS.minRecurrenceInterval || rawInterval > REMINDER_LIMITS.maxRecurrenceInterval) {
    throw new ReminderError(400, `Интервал повторения должен быть от ${REMINDER_LIMITS.minRecurrenceInterval} до ${REMINDER_LIMITS.maxRecurrenceInterval}.`);
  }
  const unit: ReminderIntervalUnit = isOneOf(REMINDER_INTERVAL_UNITS, raw.unit) ? raw.unit : "days";
  const weekdays = Array.isArray(raw.weekdays)
    ? [...new Set(raw.weekdays.map((v) => Number(v)).filter((d) => Number.isInteger(d) && d >= 1 && d <= 7))].sort((a, b) => a - b)
    : [];
  let monthDay: number | null = null;
  if (raw.monthDay !== null && raw.monthDay !== undefined && String(raw.monthDay).trim() !== "") {
    const md = Number(raw.monthDay);
    if (!Number.isInteger(md) || md < 1 || md > 31) {
      throw new ReminderError(400, "День месяца должен быть числом от 1 до 31.");
    }
    monthDay = md;
  }
  let time: string | null = null;
  if (typeof raw.time === "string" && raw.time.trim() !== "") {
    if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(raw.time.trim())) {
      throw new ReminderError(400, "Время повторения должно быть в формате ЧЧ:ММ.");
    }
    time = raw.time.trim();
  }
  let endAt: number | null = null;
  if (raw.endAt !== null && raw.endAt !== undefined) {
    const parsedEnd = Number(raw.endAt);
    if (!Number.isFinite(parsedEnd) || parsedEnd <= 0) {
      throw new ReminderError(400, "Некорректная дата окончания повторения.");
    }
    endAt = Math.round(parsedEnd);
  }
  return { kind, interval: rawInterval, unit, weekdays, monthDay, time, endAt };
}

function parseLink(raw: Partial<ReminderLink> | null | undefined): ReminderLink | null {
  if (!raw || typeof raw !== "object" || !raw.kind) return null;
  if (!isOneOf(REMINDER_LINK_KINDS, raw.kind)) {
    throw new ReminderError(400, "Неизвестный раздел для привязки напоминания.");
  }
  const query = cleanText(raw.query, REMINDER_LIMITS.maxLinkQueryLength);
  const label = cleanText(raw.label, REMINDER_LIMITS.maxLinkLabelLength) || LINK_LABELS[raw.kind];
  return { kind: raw.kind, label, query };
}

function rowToRecurrence(row: ReminderRow): ReminderRecurrenceRule {
  return {
    kind: isOneOf(REMINDER_RECURRENCE_KINDS, row.recurrence_kind) ? row.recurrence_kind : "none",
    interval: row.recurrence_interval || 1,
    unit: isOneOf(REMINDER_INTERVAL_UNITS, row.recurrence_unit) ? row.recurrence_unit : "days",
    weekdays: parseStoredWeekdays(row.recurrence_weekdays),
    monthDay: row.recurrence_month_day ?? null,
    time: row.recurrence_time ?? null,
    endAt: row.recurrence_end_at ?? null,
  };
}

function isRecipientOverdue(rec: RecipientRow, rem: ReminderRow, now: number): boolean {
  if (rec.status === "completed") return false;
  if (rem.deadline_at !== null && rem.deadline_at <= now) return true;
  if (rec.status === "snoozed" && rec.snoozed_until !== null && rec.snoozed_until > now) return false;
  return rem.due_at <= now && rec.next_remind_at <= now;
}

function mapRecipient(rec: RecipientRow, rem: ReminderRow, now: number): ReminderRecipientDto {
  const status = (rec.status === "snoozed" || rec.status === "completed") ? rec.status : "active";
  const overdue = isRecipientOverdue(rec, rem, now);
  const dueNow = status !== "completed" && rec.next_remind_at <= now;
  return {
    id: rec.id,
    userId: rec.user_id,
    userFio: rec.user_fio,
    status,
    nextRemindAt: rec.next_remind_at,
    snoozedUntil: rec.snoozed_until ?? null,
    lastShownAt: rec.last_shown_at ?? null,
    lastLoginShownDay: rec.last_login_shown_day ?? null,
    seenAt: rec.seen_at ?? null,
    completedAt: rec.completed_at ?? null,
    completedByUserId: rec.completed_by_user_id ?? null,
    completedByFio: rec.completed_by_fio ?? null,
    completionComment: rec.completion_comment || "",
    completionCount: rec.completion_count || 0,
    nagCount: rec.nag_count || 0,
    isOverdue: overdue,
    isDueNow: dueNow,
  };
}

function mapEvent(row: EventRow): ReminderEventDto {
  return {
    id: row.id,
    reminderId: row.reminder_id,
    ...(row.reminder_title ? { reminderTitle: row.reminder_title } : {}),
    recipientId: row.recipient_id ?? null,
    actorUserId: row.actor_user_id,
    actorFio: row.actor_fio,
    eventType: row.event_type,
    details: row.details || "",
    notifyRead: Boolean(row.notify_read),
    createdAt: row.created_at,
  };
}

export class ReminderService {
  private readonly database: DatabaseSync;
  private readonly getAssigneesCatalog: () => ReminderAssigneesCatalog;
  private readonly now: () => number;
  private readonly sseClients = new Map<string, Set<SseClientEntry>>();
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  private readonly insertReminderStmt: StatementSync;
  private readonly updateReminderStmt: StatementSync;
  private readonly deleteReminderStmt: StatementSync;
  private readonly getReminderByIdStmt: StatementSync;
  private readonly insertRecipientStmt: StatementSync;
  private readonly getRecipientsByReminderStmt: StatementSync;
  private readonly getRecipientForUserStmt: StatementSync;
  private readonly insertEventStmt: StatementSync;
  private readonly listEventsByReminderStmt: StatementSync;
  private readonly listUnreadCreatorEventsStmt: StatementSync;
  private readonly markCreatorEventsReadStmt: StatementSync;

  constructor(
    databasePath: string,
    options: {
      getAssigneesCatalog?: () => ReminderAssigneesCatalog;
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

      CREATE TABLE IF NOT EXISTS reminders (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        body TEXT NOT NULL DEFAULT '',
        priority TEXT NOT NULL DEFAULT 'normal',
        created_by_user_id TEXT NOT NULL,
        created_by_fio TEXT NOT NULL,
        assigned_by_admin INTEGER NOT NULL DEFAULT 0,
        target_mode TEXT NOT NULL DEFAULT 'self',
        target_position_id TEXT,
        target_position_name TEXT,
        completion_mode TEXT NOT NULL DEFAULT 'individual',
        show_on_login INTEGER NOT NULL DEFAULT 1,
        allow_snooze INTEGER NOT NULL DEFAULT 1,
        require_comment INTEGER NOT NULL DEFAULT 0,
        notify_creator_on_complete INTEGER NOT NULL DEFAULT 1,
        nag_interval_minutes INTEGER,
        work_hours_only INTEGER NOT NULL DEFAULT 1,
        recurrence_kind TEXT NOT NULL DEFAULT 'none',
        recurrence_interval INTEGER NOT NULL DEFAULT 1,
        recurrence_unit TEXT NOT NULL DEFAULT 'days',
        recurrence_weekdays TEXT,
        recurrence_month_day INTEGER,
        recurrence_time TEXT,
        recurrence_end_at INTEGER,
        due_at INTEGER NOT NULL,
        deadline_at INTEGER,
        link_kind TEXT,
        link_label TEXT,
        link_query TEXT,
        is_archived INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS reminder_recipients (
        id TEXT PRIMARY KEY,
        reminder_id TEXT NOT NULL REFERENCES reminders(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL,
        user_fio TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        next_remind_at INTEGER NOT NULL,
        snoozed_until INTEGER,
        last_shown_at INTEGER,
        last_login_shown_day TEXT,
        seen_at INTEGER,
        completed_at INTEGER,
        completed_by_user_id TEXT,
        completed_by_fio TEXT,
        completion_comment TEXT NOT NULL DEFAULT '',
        completion_count INTEGER NOT NULL DEFAULT 0,
        nag_count INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        UNIQUE(reminder_id, user_id)
      );

      CREATE TABLE IF NOT EXISTS reminder_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        reminder_id TEXT NOT NULL REFERENCES reminders(id) ON DELETE CASCADE,
        recipient_id TEXT,
        actor_user_id TEXT NOT NULL,
        actor_fio TEXT NOT NULL,
        event_type TEXT NOT NULL,
        details TEXT NOT NULL DEFAULT '',
        notify_user_id TEXT,
        notify_read INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_reminder_recipients_user_due
        ON reminder_recipients(user_id, status, next_remind_at);
      CREATE INDEX IF NOT EXISTS idx_reminder_recipients_reminder
        ON reminder_recipients(reminder_id);
      CREATE INDEX IF NOT EXISTS idx_reminders_creator
        ON reminders(created_by_user_id, is_archived, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_reminder_events_reminder
        ON reminder_events(reminder_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_reminder_events_notify
        ON reminder_events(notify_user_id, notify_read, created_at DESC);
    `);

    this.insertReminderStmt = this.database.prepare(`
      INSERT INTO reminders (
        id, title, body, priority,
        created_by_user_id, created_by_fio, assigned_by_admin,
        target_mode, target_position_id, target_position_name, completion_mode,
        show_on_login, allow_snooze, require_comment, notify_creator_on_complete,
        nag_interval_minutes, work_hours_only,
        recurrence_kind, recurrence_interval, recurrence_unit,
        recurrence_weekdays, recurrence_month_day, recurrence_time, recurrence_end_at,
        due_at, deadline_at, link_kind, link_label, link_query,
        is_archived, created_at, updated_at
      ) VALUES (
        ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        0, ?, ?
      )
    `);

    this.updateReminderStmt = this.database.prepare(`
      UPDATE reminders SET
        title = ?, body = ?, priority = ?,
        target_mode = ?, target_position_id = ?, target_position_name = ?, completion_mode = ?,
        show_on_login = ?, allow_snooze = ?, require_comment = ?, notify_creator_on_complete = ?,
        nag_interval_minutes = ?, work_hours_only = ?,
        recurrence_kind = ?, recurrence_interval = ?, recurrence_unit = ?,
        recurrence_weekdays = ?, recurrence_month_day = ?, recurrence_time = ?, recurrence_end_at = ?,
        due_at = ?, deadline_at = ?, link_kind = ?, link_label = ?, link_query = ?,
        updated_at = ?
      WHERE id = ?
    `);

    this.deleteReminderStmt = this.database.prepare("DELETE FROM reminders WHERE id = ?");
    this.getReminderByIdStmt = this.database.prepare("SELECT * FROM reminders WHERE id = ?");
    this.insertRecipientStmt = this.database.prepare(`
      INSERT INTO reminder_recipients (
        id, reminder_id, user_id, user_fio, status,
        next_remind_at, snoozed_until, last_shown_at, last_login_shown_day,
        seen_at, completed_at, completed_by_user_id, completed_by_fio,
        completion_comment, completion_count, nag_count, updated_at
      ) VALUES (?, ?, ?, ?, 'active', ?, NULL, NULL, NULL, NULL, NULL, NULL, NULL, '', 0, 0, ?)
    `);
    this.getRecipientsByReminderStmt = this.database.prepare(
      "SELECT * FROM reminder_recipients WHERE reminder_id = ? ORDER BY user_fio COLLATE NOCASE ASC",
    );
    this.getRecipientForUserStmt = this.database.prepare(
      "SELECT * FROM reminder_recipients WHERE reminder_id = ? AND user_id = ?",
    );
    this.insertEventStmt = this.database.prepare(`
      INSERT INTO reminder_events (
        reminder_id, recipient_id, actor_user_id, actor_fio,
        event_type, details, notify_user_id, notify_read, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    this.listEventsByReminderStmt = this.database.prepare(`
      SELECT * FROM reminder_events
      WHERE reminder_id = ?
      ORDER BY created_at DESC, id DESC
      LIMIT 60
    `);
    this.listUnreadCreatorEventsStmt = this.database.prepare(`
      SELECT e.*, r.title AS reminder_title
      FROM reminder_events e
      INNER JOIN reminders r ON r.id = e.reminder_id
      WHERE e.notify_user_id = ? AND e.notify_read = 0
      ORDER BY e.created_at DESC, e.id DESC
      LIMIT 30
    `);
    this.markCreatorEventsReadStmt = this.database.prepare(
      "UPDATE reminder_events SET notify_read = 1 WHERE notify_user_id = ? AND notify_read = 0",
    );

    const tickMs = options.tickIntervalMs ?? 15_000;
    if (tickMs > 0) {
      this.tickTimer = setInterval(() => {
        if (this.sseClients.size > 0) {
          this.checkDueForConnectedUsers();
        }
      }, tickMs);
      this.tickTimer.unref();

      this.heartbeatTimer = setInterval(() => {
        for (const clients of this.sseClients.values()) {
          for (const entry of clients) {
            if (!entry.response.destroyed && !entry.response.writableEnded) {
              try {
                entry.response.write(": ping\n\n");
              } catch {
                // ignore broken socket
              }
            }
          }
        }
      }, 25_000);
      this.heartbeatTimer.unref();
    }
  }

  close(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const clients of this.sseClients.values()) {
      for (const entry of clients) {
        try {
          entry.response.end();
        } catch {
          // ignore
        }
      }
    }
    this.sseClients.clear();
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

  subscribeStream(user: AuthenticatedUser, response: ServerResponse): () => void {
    let bucket = this.sseClients.get(user.id);
    if (!bucket) {
      bucket = new Set();
      this.sseClients.set(user.id, bucket);
    }
    // Cap per-user concurrent SSE tabs (evict oldest if exceeded)
    while (bucket.size >= REMINDER_LIMITS.maxSsePerUser) {
      const oldest = bucket.values().next().value;
      if (!oldest) break;
      bucket.delete(oldest);
      try {
        oldest.response.end();
      } catch {
        // ignore
      }
    }
    const entry: SseClientEntry = { response, user };
    bucket.add(entry);

    writeSseEvent(response, {
      type: "connected",
      summary: this.getSummary(user),
    });

    return () => {
      const current = this.sseClients.get(user.id);
      if (!current) return;
      current.delete(entry);
      if (current.size === 0) this.sseClients.delete(user.id);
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
      try {
        writeSseEvent(entry.response, event);
      } catch {
        clients.delete(entry);
      }
    }
    if (clients.size === 0) this.sseClients.delete(userId);
  }

  public broadcastCustomEvent(userIds: Iterable<string>, event: unknown): void {
    const seen = new Set<string>();
    for (const userId of userIds) {
      if (!userId || seen.has(userId)) continue;
      seen.add(userId);
      this.pushToUser(userId, event);
    }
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
      this.pushToUser(userId, {
        type: "changed",
        summary: this.getSummary(sampleUser),
      });
    }
  }

  checkDueForConnectedUsers(): void {
    const userIds = [...this.sseClients.keys()];
    if (userIds.length === 0) return;
    const now = this.now();
    const placeholders = userIds.map(() => "?").join(", ");
    const rows = this.database.prepare(`
      SELECT DISTINCT user_id
      FROM reminder_recipients
      WHERE user_id IN (${placeholders})
        AND status IN ('active', 'snoozed')
        AND next_remind_at <= ?
        AND (last_shown_at IS NULL OR last_shown_at < next_remind_at)
    `).all(...userIds, now) as { user_id: string }[];

    for (const row of rows) {
      const clients = this.sseClients.get(row.user_id);
      if (!clients || clients.size === 0) continue;
      const sampleUser = clients.values().next().value?.user;
      if (!sampleUser) continue;
      const duePayload = this.collectAndMarkDue(sampleUser, "push");
      if (duePayload.items.length > 0) {
        this.pushToUser(row.user_id, {
          type: "due",
          payload: duePayload,
        });
      }
    }
  }

  private resolveTargetRecipients(
    actor: AuthenticatedUser,
    input: CreateReminderInput,
  ): {
    targetMode: ReminderTargetMode;
    targetPositionId: string | null;
    targetPositionName: string | null;
    recipients: { id: string; fio: string }[];
    assignedByAdmin: boolean;
  } {
    const requestedMode: ReminderTargetMode = isOneOf(REMINDER_TARGET_MODES, input.targetMode)
      ? input.targetMode
      : "self";

    if (!actor.isAdmin) {
      if (requestedMode !== "self") {
        throw new ReminderError(403, "Сотрудник может создавать напоминания только для себя.");
      }
      if (Array.isArray(input.assigneeUserIds) && input.assigneeUserIds.some((id) => id !== actor.id)) {
        throw new ReminderError(403, "Назначать напоминания другим сотрудникам может только администратор.");
      }
      return {
        targetMode: "self",
        targetPositionId: null,
        targetPositionName: null,
        recipients: [{ id: actor.id, fio: actor.fio }],
        assignedByAdmin: false,
      };
    }

    const catalog = this.listAssigneesFor(actor);
    const byId = new Map<string, ReminderAssigneeUser>(catalog.users.map((u) => [u.id, u]));

    if (requestedMode === "self") {
      return {
        targetMode: "self",
        targetPositionId: null,
        targetPositionName: null,
        recipients: [{ id: actor.id, fio: actor.fio }],
        assignedByAdmin: false,
      };
    }

    if (requestedMode === "all") {
      const nonAdminUsers = catalog.users.filter((u) => !u.isAdmin);
      const list = nonAdminUsers.length > 0 ? nonAdminUsers : catalog.users;
      if (list.length === 0) {
        throw new ReminderError(400, "В системе нет пользователей для назначения напоминания.");
      }
      return {
        targetMode: "all",
        targetPositionId: null,
        targetPositionName: null,
        recipients: list.slice(0, REMINDER_LIMITS.maxRecipientsPerReminder).map((u) => ({ id: u.id, fio: u.fio })),
        assignedByAdmin: true,
      };
    }

    if (requestedMode === "position") {
      const posId = cleanText(input.targetPositionId, 128);
      if (!posId) {
        throw new ReminderError(400, "Выберите должность для назначения напоминания.");
      }
      const pos = catalog.positions.find((p) => p.id === posId);
      if (!pos) {
        throw new ReminderError(400, "Выбранная должность не найдена.");
      }
      const matched = catalog.users.filter((u) => u.positionId === posId);
      if (matched.length === 0) {
        throw new ReminderError(400, `Нет сотрудников с должностью «${pos.name}».`);
      }
      return {
        targetMode: "position",
        targetPositionId: pos.id,
        targetPositionName: pos.name,
        recipients: matched.slice(0, REMINDER_LIMITS.maxRecipientsPerReminder).map((u) => ({ id: u.id, fio: u.fio })),
        assignedByAdmin: true,
      };
    }

    // user / users
    const rawIds = Array.isArray(input.assigneeUserIds)
      ? [...new Set(input.assigneeUserIds.filter((id): id is string => typeof id === "string" && id.trim() !== ""))]
      : [];
    if (rawIds.length === 0) {
      throw new ReminderError(400, "Выберите хотя бы одного сотрудника.");
    }
    if (rawIds.length > REMINDER_LIMITS.maxRecipientsPerReminder) {
      throw new ReminderError(400, `Можно выбрать не более ${REMINDER_LIMITS.maxRecipientsPerReminder} сотрудников.`);
    }
    const recipients: { id: string; fio: string }[] = [];
    for (const id of rawIds) {
      const found = byId.get(id);
      if (!found) {
        throw new ReminderError(400, "Один из выбранных сотрудников не найден.");
      }
      recipients.push({ id: found.id, fio: found.fio });
    }
    const onlySelf = recipients.length === 1 && recipients[0].id === actor.id;
    return {
      targetMode: onlySelf ? "self" : recipients.length === 1 ? "user" : "users",
      targetPositionId: null,
      targetPositionName: null,
      recipients,
      assignedByAdmin: !onlySelf,
    };
  }

  private validateAndNormalizePayload(actor: AuthenticatedUser, input: CreateReminderInput, now: number) {
    const title = cleanText(input.title, REMINDER_LIMITS.maxTitleLength);
    if (!title) {
      throw new ReminderError(400, "Введите текст напоминания.");
    }
    const body = cleanText(input.body, REMINDER_LIMITS.maxBodyLength);
    const priority: ReminderPriority = isOneOf(REMINDER_PRIORITIES, input.priority) ? input.priority : "normal";
    const target = this.resolveTargetRecipients(actor, input);
    const completionMode: ReminderCompletionMode = target.recipients.length > 1
      && isOneOf(REMINDER_COMPLETION_MODES, input.completionMode)
      ? input.completionMode
      : "individual";

    const showOnLogin = input.showOnLogin !== false;
    const allowSnooze = target.assignedByAdmin ? input.allowSnooze !== false : true;
    const requireComment = target.assignedByAdmin ? input.requireComment === true : false;
    const notifyCreatorOnComplete = target.assignedByAdmin ? input.notifyCreatorOnComplete !== false : false;

    let nagIntervalMinutes: number | null = null;
    if (input.nagIntervalMinutes !== null && input.nagIntervalMinutes !== undefined && String(input.nagIntervalMinutes).trim() !== "") {
      const parsed = Number(input.nagIntervalMinutes);
      if (!Number.isInteger(parsed) || parsed < REMINDER_LIMITS.minNagMinutes || parsed > REMINDER_LIMITS.maxNagMinutes) {
        throw new ReminderError(
          400,
          `Интервал повторения должен быть целым числом от ${REMINDER_LIMITS.minNagMinutes} до ${REMINDER_LIMITS.maxNagMinutes} мин.`,
        );
      }
      nagIntervalMinutes = parsed;
    }
    const workHoursOnly = input.workHoursOnly !== false;
    const recurrence = parseRecurrenceRule(input.recurrence);

    let dueAt = now;
    if (input.dueAt !== null && input.dueAt !== undefined) {
      const parsedDue = Number(input.dueAt);
      if (!Number.isFinite(parsedDue) || parsedDue <= 0) {
        throw new ReminderError(400, "Некорректная дата/время напоминания.");
      }
      dueAt = Math.round(parsedDue);
    }

    let deadlineAt: number | null = null;
    if (input.deadlineAt !== null && input.deadlineAt !== undefined) {
      const parsedDeadline = Number(input.deadlineAt);
      if (!Number.isFinite(parsedDeadline) || parsedDeadline <= 0) {
        throw new ReminderError(400, "Некорректный срок исполнения.");
      }
      deadlineAt = Math.round(parsedDeadline);
    }

    const link = parseLink(input.link);

    return {
      title,
      body,
      priority,
      ...target,
      completionMode,
      showOnLogin,
      allowSnooze,
      requireComment,
      notifyCreatorOnComplete,
      nagIntervalMinutes,
      workHoursOnly,
      recurrence,
      dueAt,
      deadlineAt,
      link,
    };
  }

  private buildItemDto(
    rem: ReminderRow,
    recipients: RecipientRow[],
    viewer: AuthenticatedUser,
    now: number,
  ): ReminderItemDto {
    const recurrence = rowToRecurrence(rem);
    const isCreator = rem.created_by_user_id === viewer.id;
    const canManageAll = viewer.isAdmin || (isCreator && rem.assigned_by_admin === 0);
    const visibleRecipients = canManageAll
      ? recipients
      : recipients.filter((r) => r.user_id === viewer.id);
    const myRecRow = recipients.find((r) => r.user_id === viewer.id) ?? null;
    const myRecipient = myRecRow ? mapRecipient(myRecRow, rem, now) : null;

    let completedCount = 0;
    let overdueCount = 0;
    for (const r of visibleRecipients) {
      if (r.status === "completed") completedCount += 1;
      else if (isRecipientOverdue(r, rem, now)) overdueCount += 1;
    }

    const link: ReminderLink | null = rem.link_kind && isOneOf(REMINDER_LINK_KINDS, rem.link_kind)
      ? {
        kind: rem.link_kind,
        label: rem.link_label || LINK_LABELS[rem.link_kind],
        query: rem.link_query || "",
      }
      : null;

    const canEdit = viewer.isAdmin || (isCreator && rem.assigned_by_admin === 0);
    const canDelete = canEdit;
    const canComplete = Boolean(myRecipient && myRecipient.status !== "completed");
    const canSnooze = Boolean(myRecipient && myRecipient.status !== "completed" && (rem.allow_snooze === 1 || viewer.isAdmin));
    const canReopen = Boolean(
      (myRecipient && myRecipient.status === "completed" && canEdit)
      || (viewer.isAdmin && completedCount > 0),
    );

    return {
      id: rem.id,
      title: rem.title,
      body: rem.body,
      priority: isOneOf(REMINDER_PRIORITIES, rem.priority) ? rem.priority : "normal",
      createdByUserId: rem.created_by_user_id,
      createdByFio: rem.created_by_fio,
      assignedByAdmin: rem.assigned_by_admin === 1,
      targetMode: isOneOf(REMINDER_TARGET_MODES, rem.target_mode) ? rem.target_mode : "self",
      targetPositionId: rem.target_position_id ?? null,
      targetPositionName: rem.target_position_name ?? null,
      completionMode: isOneOf(REMINDER_COMPLETION_MODES, rem.completion_mode) ? rem.completion_mode : "individual",
      showOnLogin: rem.show_on_login === 1,
      allowSnooze: rem.allow_snooze === 1,
      requireComment: rem.require_comment === 1,
      notifyCreatorOnComplete: rem.notify_creator_on_complete === 1,
      nagIntervalMinutes: rem.nag_interval_minutes ?? null,
      workHoursOnly: rem.work_hours_only === 1,
      recurrence,
      scheduleSummary: formatRecurrenceSummary(recurrence, rem.nag_interval_minutes ?? null, rem.work_hours_only === 1, rem.show_on_login === 1),
      dueAt: rem.due_at,
      deadlineAt: rem.deadline_at ?? null,
      link,
      isArchived: rem.is_archived === 1,
      createdAt: rem.created_at,
      updatedAt: rem.updated_at,
      myRecipient,
      recipientCount: visibleRecipients.length,
      completedRecipientCount: completedCount,
      overdueRecipientCount: overdueCount,
      recipientsPreview: visibleRecipients.slice(0, 6).map((r) => ({
        userId: r.user_id,
        userFio: r.user_fio,
        status: (r.status === "snoozed" || r.status === "completed") ? r.status : "active",
        seenAt: r.seen_at ?? null,
      })),
      canEdit,
      canDelete,
      canComplete,
      canSnooze,
      canReopen,
    };
  }

  private batchLoadRecipients(reminderIds: string[]): Map<string, RecipientRow[]> {
    const map = new Map<string, RecipientRow[]>();
    if (reminderIds.length === 0) return map;
    const placeholders = reminderIds.map(() => "?").join(", ");
    const rows = this.database.prepare(
      `SELECT * FROM reminder_recipients WHERE reminder_id IN (${placeholders}) ORDER BY user_fio COLLATE NOCASE ASC`,
    ).all(...reminderIds) as unknown as RecipientRow[];
    for (const row of rows) {
      let list = map.get(row.reminder_id);
      if (!list) {
        list = [];
        map.set(row.reminder_id, list);
      }
      list.push(row);
    }
    return map;
  }

  createReminder(actor: AuthenticatedUser, input: CreateReminderInput): ReminderDetailDto {
    const now = this.now();
    const norm = this.validateAndNormalizePayload(actor, input, now);
    const id = randomUUID();

    this.database.exec("BEGIN IMMEDIATE");
    try {
      this.insertReminderStmt.run(
        id,
        norm.title,
        norm.body,
        norm.priority,
        actor.id,
        actor.fio,
        norm.assignedByAdmin ? 1 : 0,
        norm.targetMode,
        norm.targetPositionId,
        norm.targetPositionName,
        norm.completionMode,
        norm.showOnLogin ? 1 : 0,
        norm.allowSnooze ? 1 : 0,
        norm.requireComment ? 1 : 0,
        norm.notifyCreatorOnComplete ? 1 : 0,
        norm.nagIntervalMinutes,
        norm.workHoursOnly ? 1 : 0,
        norm.recurrence.kind,
        norm.recurrence.interval,
        norm.recurrence.unit,
        norm.recurrence.weekdays.length ? JSON.stringify(norm.recurrence.weekdays) : null,
        norm.recurrence.monthDay,
        norm.recurrence.time,
        norm.recurrence.endAt,
        norm.dueAt,
        norm.deadlineAt,
        norm.link?.kind ?? null,
        norm.link?.label ?? null,
        norm.link?.query ?? null,
        now,
        now,
      );

      for (const rec of norm.recipients) {
        this.insertRecipientStmt.run(randomUUID(), id, rec.id, rec.fio, norm.dueAt, now);
      }

      const targetSummary = norm.targetMode === "self"
        ? "Личное напоминание"
        : norm.targetMode === "all"
          ? `Назначено всем (${norm.recipients.length})`
          : norm.targetMode === "position"
            ? `Должность «${norm.targetPositionName}» (${norm.recipients.length})`
            : `Исполнители: ${norm.recipients.map((r) => r.fio).slice(0, 4).join(", ")}${norm.recipients.length > 4 ? ` и ещё ${norm.recipients.length - 4}` : ""}`;

      this.insertEventStmt.run(id, null, actor.id, actor.fio, "created", targetSummary, null, 1, now);
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }

    const affectedUserIds = new Set<string>([actor.id, ...norm.recipients.map((r) => r.id)]);
    this.notifyUsersChanged(affectedUserIds);

    // If immediately due for any connected recipient (other than creator who just created it), push live due popup!
    if (norm.dueAt <= now + 1000) {
      for (const rec of norm.recipients) {
        if (rec.id === actor.id) continue;
        const clients = this.sseClients.get(rec.id);
        if (!clients || clients.size === 0) continue;
        const targetUser = clients.values().next().value?.user;
        if (!targetUser) continue;
        const duePayload = this.collectAndMarkDue(targetUser, "push");
        if (duePayload.items.length > 0) {
          this.pushToUser(rec.id, { type: "due", payload: duePayload });
        }
      }
    }

    return this.getReminderDetail(actor, id);
  }

  updateReminder(actor: AuthenticatedUser, id: string, input: CreateReminderInput): ReminderDetailDto {
    const existing = this.getReminderByIdStmt.get(id) as unknown as ReminderRow | undefined;
    if (!existing) throw new ReminderError(404, "Напоминание не найдено.");
    const canEdit = actor.isAdmin || (existing.created_by_user_id === actor.id && existing.assigned_by_admin === 0);
    if (!canEdit) {
      throw new ReminderError(403, "Вы не можете редактировать напоминание, поставленное администратором.");
    }

    const now = this.now();
    const norm = this.validateAndNormalizePayload(actor, input, now);
    const oldRecipients = this.getRecipientsByReminderStmt.all(id) as unknown as RecipientRow[];
    const oldByUserId = new Map(oldRecipients.map((r) => [r.user_id, r]));
    const newUserIds = new Set(norm.recipients.map((r) => r.id));

    this.database.exec("BEGIN IMMEDIATE");
    try {
      this.updateReminderStmt.run(
        norm.title,
        norm.body,
        norm.priority,
        norm.targetMode,
        norm.targetPositionId,
        norm.targetPositionName,
        norm.completionMode,
        norm.showOnLogin ? 1 : 0,
        norm.allowSnooze ? 1 : 0,
        norm.requireComment ? 1 : 0,
        norm.notifyCreatorOnComplete ? 1 : 0,
        norm.nagIntervalMinutes,
        norm.workHoursOnly ? 1 : 0,
        norm.recurrence.kind,
        norm.recurrence.interval,
        norm.recurrence.unit,
        norm.recurrence.weekdays.length ? JSON.stringify(norm.recurrence.weekdays) : null,
        norm.recurrence.monthDay,
        norm.recurrence.time,
        norm.recurrence.endAt,
        norm.dueAt,
        norm.deadlineAt,
        norm.link?.kind ?? null,
        norm.link?.label ?? null,
        norm.link?.query ?? null,
        now,
        id,
      );

      // Remove dropped recipients
      for (const oldRec of oldRecipients) {
        if (!newUserIds.has(oldRec.user_id)) {
          this.database.prepare("DELETE FROM reminder_recipients WHERE id = ?").run(oldRec.id);
        }
      }
      // Add new recipients or refresh next_remind_at if due_at changed
      const dueChanged = existing.due_at !== norm.dueAt;
      for (const rec of norm.recipients) {
        const prev = oldByUserId.get(rec.id);
        if (!prev) {
          this.insertRecipientStmt.run(randomUUID(), id, rec.id, rec.fio, norm.dueAt, now);
        } else if (dueChanged && prev.status !== "completed") {
          this.database.prepare(`
            UPDATE reminder_recipients
            SET next_remind_at = ?, snoozed_until = NULL, status = 'active', last_shown_at = NULL, updated_at = ?
            WHERE id = ?
          `).run(norm.dueAt, now, prev.id);
        }
      }

      this.insertEventStmt.run(id, null, actor.id, actor.fio, "updated", "Параметры напоминания обновлены", null, 1, now);
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }

    const affected = new Set<string>([
      actor.id,
      ...oldRecipients.map((r) => r.user_id),
      ...norm.recipients.map((r) => r.id),
    ]);
    this.notifyUsersChanged(affected);
    return this.getReminderDetail(actor, id);
  }

  deleteReminder(actor: AuthenticatedUser, id: string): { deleted: boolean } {
    const existing = this.getReminderByIdStmt.get(id) as unknown as ReminderRow | undefined;
    if (!existing) throw new ReminderError(404, "Напоминание не найдено.");
    const canDelete = actor.isAdmin || (existing.created_by_user_id === actor.id && existing.assigned_by_admin === 0);
    if (!canDelete) {
      throw new ReminderError(403, "Нельзя удалить напоминание, назначенное администратором.");
    }
    const recipients = this.getRecipientsByReminderStmt.all(id) as unknown as RecipientRow[];
    this.deleteReminderStmt.run(id);
    this.notifyUsersChanged([actor.id, existing.created_by_user_id, ...recipients.map((r) => r.user_id)]);
    return { deleted: true };
  }

  getReminderDetail(actor: AuthenticatedUser, id: string): ReminderDetailDto {
    const rem = this.getReminderByIdStmt.get(id) as unknown as ReminderRow | undefined;
    if (!rem) throw new ReminderError(404, "Напоминание не найдено.");
    const recipients = this.getRecipientsByReminderStmt.all(id) as unknown as RecipientRow[];
    const isRecipient = recipients.some((r) => r.user_id === actor.id);
    const isCreator = rem.created_by_user_id === actor.id;
    if (!actor.isAdmin && !isRecipient && !isCreator) {
      throw new ReminderError(403, "Нет доступа к этому напоминанию.");
    }
    const now = this.now();
    const item = this.buildItemDto(rem, recipients, actor, now);
    const canSeeAll = actor.isAdmin || (isCreator && rem.assigned_by_admin === 0);
    const visibleRecipients = canSeeAll ? recipients : recipients.filter((r) => r.user_id === actor.id);
    const events = (this.listEventsByReminderStmt.all(id) as unknown as EventRow[])
      .filter((e) => canSeeAll || e.actor_user_id === actor.id || e.recipient_id === null || e.recipient_id === item.myRecipient?.id)
      .map(mapEvent);

    return {
      ...item,
      recipients: visibleRecipients.map((r) => mapRecipient(r, rem, now)),
      events,
    };
  }

  listReminders(actor: AuthenticatedUser, query: ReminderListQuery = {}): { items: ReminderItemDto[]; summary: ReminderSummaryDto } {
    const scope: ReminderScope = query.scope && ["mine", "upcoming", "assigned", "all", "completed"].includes(query.scope)
      ? query.scope
      : "mine";

    if ((scope === "assigned" || scope === "all") && !actor.isAdmin) {
      throw new ReminderError(403, "Просмотр задач других сотрудников доступен только администратору.");
    }

    const now = this.now();
    let rows: ReminderRow[];
    if (scope === "mine" || scope === "upcoming" || scope === "completed") {
      if (scope === "completed" && actor.isAdmin) {
        rows = this.database.prepare(`
          SELECT DISTINCT r.*
          FROM reminders r
          LEFT JOIN reminder_recipients rr ON rr.reminder_id = r.id
          WHERE r.is_archived = 0
            AND (
              (rr.user_id = ? AND rr.status = 'completed')
              OR (r.created_by_user_id = ? AND NOT EXISTS (
                SELECT 1 FROM reminder_recipients r2 WHERE r2.reminder_id = r.id AND r2.status != 'completed'
              ))
            )
          ORDER BY r.updated_at DESC
          LIMIT 300
        `).all(actor.id, actor.id) as unknown as ReminderRow[];
      } else {
        const statusFilter = scope === "completed" ? "rr.status = 'completed'" : "rr.status != 'completed'";
        rows = this.database.prepare(`
          SELECT r.*
          FROM reminders r
          INNER JOIN reminder_recipients rr ON rr.reminder_id = r.id
          WHERE r.is_archived = 0
            AND rr.user_id = ?
            AND ${statusFilter}
          ORDER BY
            CASE WHEN rr.next_remind_at <= ? THEN 0 ELSE 1 END ASC,
            CASE r.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END ASC,
            rr.next_remind_at ASC
          LIMIT 300
        `).all(actor.id, now) as unknown as ReminderRow[];
      }
    } else if (scope === "assigned") {
      rows = this.database.prepare(`
        SELECT r.*
        FROM reminders r
        WHERE r.is_archived = 0 AND r.assigned_by_admin = 1 AND r.created_by_user_id = ?
        ORDER BY r.updated_at DESC
        LIMIT 300
      `).all(actor.id) as unknown as ReminderRow[];
    } else {
      // scope === "all" (admin)
      rows = this.database.prepare(`
        SELECT r.*
        FROM reminders r
        WHERE r.is_archived = 0
        ORDER BY r.updated_at DESC
        LIMIT 400
      `).all() as unknown as ReminderRow[];
    }

    const recipientsByReminder = this.batchLoadRecipients(rows.map((r) => r.id));
    let items = rows.map((r) => this.buildItemDto(r, recipientsByReminder.get(r.id) ?? [], actor, now));

    if (scope === "mine") {
      // Active right now or due within next 24h, plus all overdue & snoozed; keep all active in "mine" so nothing hides!
      // While "upcoming" filters strictly to future scheduled (not yet due).
    } else if (scope === "upcoming") {
      items = items.filter((item) => item.myRecipient && item.myRecipient.nextRemindAt > now);
    }

    if (query.priority) {
      items = items.filter((item) => item.priority === query.priority);
    }
    if (query.source === "admin") {
      items = items.filter((item) => item.assignedByAdmin);
    } else if (query.source === "personal") {
      items = items.filter((item) => !item.assignedByAdmin);
    }
    if (query.assigneeId && actor.isAdmin) {
      items = items.filter((item) => (recipientsByReminder.get(item.id) ?? []).some((r) => r.user_id === query.assigneeId));
    }
    if (query.status) {
      items = items.filter((item) => {
        const recs = recipientsByReminder.get(item.id) ?? [];
        if (query.status === "completed") {
          return item.myRecipient ? item.myRecipient.status === "completed" : (recs.length > 0 && recs.every((r) => r.status === "completed"));
        }
        if (query.status === "overdue") {
          return item.myRecipient ? item.myRecipient.isOverdue : item.overdueRecipientCount > 0;
        }
        if (query.status === "snoozed") {
          return item.myRecipient ? item.myRecipient.status === "snoozed" : recs.some((r) => r.status === "snoozed");
        }
        // active
        return item.myRecipient ? item.myRecipient.status === "active" : recs.some((r) => r.status === "active");
      });
    }
    if (query.q && query.q.trim()) {
      const needle = query.q.trim().toLocaleLowerCase("ru-RU");
      items = items.filter((item) => {
        const haystack = [
          item.title,
          item.body,
          item.createdByFio,
          item.targetPositionName ?? "",
          item.scheduleSummary,
          item.link?.label ?? "",
          item.link?.query ?? "",
          ...item.recipientsPreview.map((r) => r.userFio),
        ].join(" ").toLocaleLowerCase("ru-RU");
        return haystack.includes(needle);
      });
    }

    return {
      items,
      summary: this.getSummary(actor),
    };
  }

  getSummary(actor: AuthenticatedUser): ReminderSummaryDto {
    const now = this.now();
    const myRows = this.database.prepare(`
      SELECT rr.status, rr.next_remind_at, rr.snoozed_until, r.priority, r.due_at, r.deadline_at
      FROM reminder_recipients rr
      INNER JOIN reminders r ON r.id = rr.reminder_id
      WHERE rr.user_id = ? AND r.is_archived = 0 AND rr.status != 'completed'
    `).all(actor.id) as {
      status: string;
      next_remind_at: number;
      snoozed_until: number | null;
      priority: string;
      due_at: number;
      deadline_at: number | null;
    }[];

    let dueCount = 0;
    let overdueCount = 0;
    let urgentDueCount = 0;
    for (const row of myRows) {
      const due = row.next_remind_at <= now;
      if (due) {
        dueCount += 1;
        if (row.priority === "urgent" || row.priority === "high") {
          urgentDueCount += 1;
        }
      }
      const overdue = (row.deadline_at !== null && row.deadline_at <= now)
        || (row.status !== "snoozed" && row.due_at <= now && row.next_remind_at <= now);
      if (overdue) overdueCount += 1;
    }

    let assignedActiveCount = 0;
    let assignedOverdueCount = 0;
    if (actor.isAdmin) {
      const assignedRows = this.database.prepare(`
        SELECT rr.status, rr.next_remind_at, rr.snoozed_until, r.due_at, r.deadline_at
        FROM reminder_recipients rr
        INNER JOIN reminders r ON r.id = rr.reminder_id
        WHERE r.created_by_user_id = ? AND r.assigned_by_admin = 1 AND r.is_archived = 0 AND rr.status != 'completed'
      `).all(actor.id) as {
        status: string;
        next_remind_at: number;
        snoozed_until: number | null;
        due_at: number;
        deadline_at: number | null;
      }[];
      assignedActiveCount = assignedRows.length;
      for (const row of assignedRows) {
        const overdue = (row.deadline_at !== null && row.deadline_at <= now)
          || (row.status !== "snoozed" && row.due_at <= now && row.next_remind_at <= now);
        if (overdue) assignedOverdueCount += 1;
      }
    }

    const creatorEvents = (this.listUnreadCreatorEventsStmt.all(actor.id) as unknown as EventRow[]).map(mapEvent);

    return {
      dueCount,
      overdueCount,
      urgentDueCount,
      activeMineCount: myRows.length,
      assignedActiveCount,
      assignedOverdueCount,
      unreadCreatorNotifications: creatorEvents.length,
      creatorNotifications: creatorEvents,
    };
  }

  /**
   * Collects reminders that should be surfaced right now for `actor` (either on login,
   * first open of the day, scheduled tick, or live SSE push), marks them shown & schedules
   * next nagging interval cleanly (preventing duplicates on F5 or after multi-day absence).
   */
  collectAndMarkDue(
    actor: AuthenticatedUser,
    trigger: "login" | "session" | "poll" | "push",
  ): ReminderDuePayload {
    const now = this.now();
    const todayKey = samaraDayKey(now);

    const rows = this.database.prepare(`
      SELECT r.*, rr.id AS rec_id
      FROM reminders r
      INNER JOIN reminder_recipients rr ON rr.reminder_id = r.id
      WHERE r.is_archived = 0
        AND rr.user_id = ?
        AND rr.status IN ('active', 'snoozed')
      ORDER BY
        CASE r.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END ASC,
        rr.next_remind_at ASC
    `).all(actor.id) as unknown as (ReminderRow & { rec_id: string })[];

    if (rows.length === 0) {
      return { trigger, shouldOpenModal: false, items: [], summary: this.getSummary(actor) };
    }

    const recipientsByReminder = this.batchLoadRecipients(rows.map((r) => r.id));
    const triggered: { rem: ReminderRow; rec: RecipientRow; reason: "login" | "due" }[] = [];

    for (const rem of rows) {
      const rec = (recipientsByReminder.get(rem.id) ?? []).find((r) => r.user_id === actor.id);
      if (!rec) continue;
      const isDueNow = rec.next_remind_at <= now && (rec.last_shown_at === null || rec.last_shown_at < rec.next_remind_at);
      const isMatured = rem.due_at <= now;
      const isSnoozedFuture = rec.status === "snoozed" && rec.snoozed_until !== null && rec.snoozed_until > now;

      if (trigger === "login") {
        // Explicit login: show all matured login reminders (even if seen earlier) + any due right now
        if ((rem.show_on_login === 1 && isMatured && !isSnoozedFuture) || isDueNow) {
          triggered.push({ rem, rec, reason: "login" });
        }
      } else if (trigger === "session") {
        // Page load / daily resume: show login digest once per calendar day (Europe/Samara) + any newly due
        const needsDailyLoginDigest = rem.show_on_login === 1
          && isMatured
          && !isSnoozedFuture
          && rec.last_login_shown_day !== todayKey;
        if (needsDailyLoginDigest || isDueNow) {
          triggered.push({ rem, rec, reason: needsDailyLoginDigest ? "login" : "due" });
        }
      } else {
        // Live SSE push or poll: strictly newly due reminders
        if (isDueNow) {
          triggered.push({ rem, rec, reason: "due" });
        }
      }
    }

    if (triggered.length === 0) {
      return { trigger, shouldOpenModal: false, items: [], summary: this.getSummary(actor) };
    }

    // Advance next_remind_at / last_shown_at / last_login_shown_day atomically
    this.database.exec("BEGIN IMMEDIATE");
    try {
      for (const { rem, rec, reason } of triggered) {
        const nextNag = rem.nag_interval_minutes && rem.nag_interval_minutes > 0
          ? computeNextNagAt(now, rem.nag_interval_minutes, rem.work_hours_only === 1)
          : rec.next_remind_at;
        const nextStatus: ReminderRecipientStatus = "active";
        const nextNagCount = reason === "due" && rec.last_shown_at !== null ? rec.nag_count + 1 : rec.nag_count;
        const loginDay = (trigger === "login" || trigger === "session") ? todayKey : rec.last_login_shown_day;
        const newSeenAt = rec.seen_at ?? now;

        this.database.prepare(`
          UPDATE reminder_recipients
          SET status = ?,
              next_remind_at = ?,
              snoozed_until = NULL,
              last_shown_at = ?,
              last_login_shown_day = ?,
              seen_at = ?,
              nag_count = ?,
              updated_at = ?
          WHERE id = ?
        `).run(nextStatus, nextNag, now, loginDay, newSeenAt, nextNagCount, now, rec.id);

        if (rec.seen_at === null) {
          this.insertEventStmt.run(rem.id, rec.id, actor.id, actor.fio, "seen", "Просмотрено сотрудником", null, 1, now);
        }

        // Update in-memory copy for DTO
        rec.status = nextStatus;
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

    const items = triggered.map(({ rem }) => this.buildItemDto(rem, recipientsByReminder.get(rem.id) ?? [], actor, now));
    // Open consolidated modal on login/daily digest, OR if any due item is high/urgent or non-snoozable!
    const shouldOpenModal = trigger === "login"
      || triggered.some((t) => t.reason === "login")
      || items.some((i) => i.priority === "urgent" || i.priority === "high" || !i.allowSnooze);

    return {
      trigger,
      shouldOpenModal,
      items,
      summary: this.getSummary(actor),
    };
  }

  markSeen(actor: AuthenticatedUser, reminderId: string): ReminderDetailDto {
    const rem = this.getReminderByIdStmt.get(reminderId) as unknown as ReminderRow | undefined;
    if (!rem) throw new ReminderError(404, "Напоминание не найдено.");
    const rec = this.getRecipientForUserStmt.get(reminderId, actor.id) as unknown as RecipientRow | undefined;
    if (!rec) throw new ReminderError(403, "Вы не являетесь получателем этого напоминания.");
    const now = this.now();
    if (rec.seen_at === null) {
      this.database.exec("BEGIN IMMEDIATE");
      try {
        this.database.prepare("UPDATE reminder_recipients SET seen_at = ?, updated_at = ? WHERE id = ?").run(now, now, rec.id);
        this.insertEventStmt.run(reminderId, rec.id, actor.id, actor.fio, "seen", "Просмотрено сотрудником", null, 1, now);
        this.database.exec("COMMIT");
      } catch (error) {
        this.database.exec("ROLLBACK");
        throw error;
      }
      this.notifyUsersChanged([rem.created_by_user_id]);
    }
    return this.getReminderDetail(actor, reminderId);
  }

  snoozeReminder(
    actor: AuthenticatedUser,
    reminderId: string,
    options: { minutes?: number; untilMs?: number; preset?: string },
  ): { item: ReminderDetailDto; summary: ReminderSummaryDto } {
    const rem = this.getReminderByIdStmt.get(reminderId) as unknown as ReminderRow | undefined;
    if (!rem) throw new ReminderError(404, "Напоминание не найдено.");
    const rec = this.getRecipientForUserStmt.get(reminderId, actor.id) as unknown as RecipientRow | undefined;
    if (!rec) throw new ReminderError(403, "Вы не являетесь получателем этого напоминания.");
    if (rec.status === "completed") throw new ReminderError(409, "Напоминание уже выполнено.");
    if (rem.allow_snooze !== 1 && !actor.isAdmin) {
      throw new ReminderError(403, "Администратор запретил откладывать это напоминание.");
    }

    const now = this.now();
    let untilMs: number;
    let label: string;
    if (options.preset === "tomorrow_morning") {
      untilMs = computeTomorrowMorningMs(now, 9, 0);
      label = "Отложено до завтра 09:00";
    } else if (typeof options.untilMs === "number" && Number.isFinite(options.untilMs) && options.untilMs > now) {
      untilMs = Math.round(options.untilMs);
      label = "Отложено на выбранное время";
    } else {
      const minutes = Number(options.minutes ?? 30);
      if (!Number.isFinite(minutes) || minutes < 1 || minutes > 43_200) {
        throw new ReminderError(400, "Укажите корректное время отсрочки (от 1 мин до 30 дней).");
      }
      untilMs = now + Math.round(minutes) * 60_000;
      label = minutes >= 60 && minutes % 60 === 0
        ? `Отложено на ${minutes / 60} ч.`
        : `Отложено на ${Math.round(minutes)} мин.`;
    }

    this.database.exec("BEGIN IMMEDIATE");
    try {
      this.database.prepare(`
        UPDATE reminder_recipients
        SET status = 'snoozed',
            snoozed_until = ?,
            next_remind_at = ?,
            last_shown_at = ?,
            seen_at = COALESCE(seen_at, ?),
            updated_at = ?
        WHERE id = ?
      `).run(untilMs, untilMs, now, now, now, rec.id);
      this.insertEventStmt.run(reminderId, rec.id, actor.id, actor.fio, "snoozed", label, null, 1, now);
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }

    this.notifyUsersChanged([actor.id, rem.created_by_user_id]);
    return {
      item: this.getReminderDetail(actor, reminderId),
      summary: this.getSummary(actor),
    };
  }

  completeReminder(
    actor: AuthenticatedUser,
    reminderId: string,
    rawComment?: unknown,
  ): { item: ReminderDetailDto; summary: ReminderSummaryDto; rescheduledTo: number | null } {
    const rem = this.getReminderByIdStmt.get(reminderId) as unknown as ReminderRow | undefined;
    if (!rem) throw new ReminderError(404, "Напоминание не найдено.");
    const rec = this.getRecipientForUserStmt.get(reminderId, actor.id) as unknown as RecipientRow | undefined;
    if (!rec && !actor.isAdmin) {
      throw new ReminderError(403, "Вы не являетесь получателем этого напоминания.");
    }
    const comment = cleanText(rawComment, REMINDER_LIMITS.maxCommentLength);
    if (rem.require_comment === 1 && !actor.isAdmin && !comment) {
      throw new ReminderError(400, "Для завершения этого напоминания обязательно укажите комментарий.");
    }

    const now = this.now();
    const recurrence = rowToRecurrence(rem);
    const nextRecurrenceAt = computeNextRecurrenceAt(recurrence, rem.due_at, now);
    const allRecipients = this.getRecipientsByReminderStmt.all(reminderId) as unknown as RecipientRow[];
    const isShared = rem.completion_mode === "shared";
    const targetRecs = isShared || (!rec && actor.isAdmin) ? allRecipients : (rec ? [rec] : []);
    if (targetRecs.length === 0) {
      throw new ReminderError(404, "Получатели напоминания не найдены.");
    }

    const notifyCreator = rem.notify_creator_on_complete === 1 && rem.created_by_user_id !== actor.id;

    this.database.exec("BEGIN IMMEDIATE");
    try {
      if (nextRecurrenceAt !== null) {
        // Recurring reminder: record completion, increment counter, schedule next occurrence!
        for (const t of targetRecs) {
          this.database.prepare(`
            UPDATE reminder_recipients
            SET status = 'active',
                next_remind_at = ?,
                snoozed_until = NULL,
                last_shown_at = NULL,
                last_login_shown_day = NULL,
                seen_at = NULL,
                completed_at = ?,
                completed_by_user_id = ?,
                completed_by_fio = ?,
                completion_comment = ?,
                completion_count = completion_count + 1,
                nag_count = 0,
                updated_at = ?
            WHERE id = ?
          `).run(nextRecurrenceAt, now, actor.id, actor.fio, comment, now, t.id);
        }
        if (isShared || allRecipients.length <= 1) {
          this.database.prepare("UPDATE reminders SET due_at = ?, updated_at = ? WHERE id = ?").run(nextRecurrenceAt, now, reminderId);
        } else {
          this.database.prepare("UPDATE reminders SET updated_at = ? WHERE id = ?").run(now, reminderId);
        }
        const details = comment
          ? `Выполнено (${comment}). Запланирован следующий повтор.`
          : "Выполнено. Запланирован следующий повтор.";
        this.insertEventStmt.run(
          reminderId,
          rec?.id ?? null,
          actor.id,
          actor.fio,
          "completed",
          details,
          notifyCreator ? rem.created_by_user_id : null,
          notifyCreator ? 0 : 1,
          now,
        );
      } else {
        // Non-recurring: mark completed
        for (const t of targetRecs) {
          this.database.prepare(`
            UPDATE reminder_recipients
            SET status = 'completed',
                snoozed_until = NULL,
                seen_at = COALESCE(seen_at, ?),
                completed_at = ?,
                completed_by_user_id = ?,
                completed_by_fio = ?,
                completion_comment = ?,
                completion_count = completion_count + 1,
                updated_at = ?
            WHERE id = ?
          `).run(now, now, actor.id, actor.fio, comment, now, t.id);
        }
        this.database.prepare("UPDATE reminders SET updated_at = ? WHERE id = ?").run(now, reminderId);
        const details = comment ? `Выполнено: ${comment}` : "Отмечено выполненным";
        this.insertEventStmt.run(
          reminderId,
          rec?.id ?? null,
          actor.id,
          actor.fio,
          "completed",
          details,
          notifyCreator ? rem.created_by_user_id : null,
          notifyCreator ? 0 : 1,
          now,
        );
      }
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }

    const affected = new Set<string>([actor.id, rem.created_by_user_id, ...targetRecs.map((t) => t.user_id)]);
    this.notifyUsersChanged(affected);
    if (notifyCreator) {
      this.pushToUser(rem.created_by_user_id, {
        type: "creator_notification",
        reminderId,
        reminderTitle: rem.title,
        actorFio: actor.fio,
        comment,
        rescheduledTo: nextRecurrenceAt,
      });
    }

    return {
      item: this.getReminderDetail(actor, reminderId),
      summary: this.getSummary(actor),
      rescheduledTo: nextRecurrenceAt,
    };
  }

  reopenReminder(actor: AuthenticatedUser, reminderId: string): { item: ReminderDetailDto; summary: ReminderSummaryDto } {
    const rem = this.getReminderByIdStmt.get(reminderId) as unknown as ReminderRow | undefined;
    if (!rem) throw new ReminderError(404, "Напоминание не найдено.");
    const canReopen = actor.isAdmin || (rem.created_by_user_id === actor.id && rem.assigned_by_admin === 0);
    if (!canReopen) {
      throw new ReminderError(403, "Возобновить это напоминание может только его создатель или администратор.");
    }
    const now = this.now();
    const recipients = this.getRecipientsByReminderStmt.all(reminderId) as unknown as RecipientRow[];
    this.database.exec("BEGIN IMMEDIATE");
    try {
      this.database.prepare(`
        UPDATE reminder_recipients
        SET status = 'active',
            next_remind_at = ?,
            snoozed_until = NULL,
            last_shown_at = NULL,
            completed_at = NULL,
            completed_by_user_id = NULL,
            completed_by_fio = NULL,
            updated_at = ?
        WHERE reminder_id = ?
      `).run(now, now, reminderId);
      this.database.prepare("UPDATE reminders SET due_at = ?, updated_at = ? WHERE id = ?").run(now, now, reminderId);
      this.insertEventStmt.run(reminderId, null, actor.id, actor.fio, "reopened", "Напоминание возобновлено", null, 1, now);
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }

    this.notifyUsersChanged([actor.id, rem.created_by_user_id, ...recipients.map((r) => r.user_id)]);
    return {
      item: this.getReminderDetail(actor, reminderId),
      summary: this.getSummary(actor),
    };
  }

  markCreatorNotificationsRead(actor: AuthenticatedUser): { summary: ReminderSummaryDto } {
    this.markCreatorEventsReadStmt.run(actor.id);
    const summary = this.getSummary(actor);
    this.pushToUser(actor.id, { type: "changed", summary });
    return { summary };
  }
}
