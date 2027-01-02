export const TASK_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type TaskPriority = typeof TASK_PRIORITIES[number];

export const TASK_TARGET_MODES = ["self", "user", "users", "position", "all"] as const;
export type TaskTargetMode = typeof TASK_TARGET_MODES[number];

export const TASK_COMPLETION_MODES = ["individual", "shared"] as const;
export type TaskCompletionMode = typeof TASK_COMPLETION_MODES[number];

export const TASK_STATUSES = ["todo", "in_progress", "done", "not_done"] as const;
export type TaskStatus = typeof TASK_STATUSES[number];

export const TASK_SCOPES = ["mine", "assigned", "all", "done", "not_done"] as const;
export type TaskScope = typeof TASK_SCOPES[number];

export const TASK_RECURRENCE_KINDS = [
  "none",
  "interval",
  "daily",
  "weekdays",
  "weekly",
  "monthly",
  "after_completion",
] as const;
export type TaskRecurrenceKind = typeof TASK_RECURRENCE_KINDS[number];

export const TASK_INTERVAL_UNITS = ["minutes", "hours", "days", "weeks", "months"] as const;
export type TaskIntervalUnit = typeof TASK_INTERVAL_UNITS[number];

export const TASK_LINK_KINDS = [
  "markup",
  "applicability",
  "nomenclature",
  "receipts",
  "inventory",
  "purchasing",
  "repairs",
  "customers",
  "vehicle-parts",
  "rmk",
  "sales",
  "money",
  "employees",
  "daily-reports",
  "salary",
  "personnel",
] as const;
export type TaskLinkKind = typeof TASK_LINK_KINDS[number];

export interface TaskRecurrenceRule {
  kind: TaskRecurrenceKind;
  interval: number;
  unit: TaskIntervalUnit;
  weekdays: number[]; // ISO 1 (Mon) .. 7 (Sun)
  monthDay: number | null; // 1..31
  time: string | null; // "HH:MM" in Europe/Samara
  endAt: number | null;
}

export interface TaskReminderConfig {
  enabled: boolean;
  startAt: number | null;
  showOnLogin: boolean;
  allowSnooze: boolean;
  requireComment: boolean;
  notifyCreatorOnStatus: boolean;
  nagIntervalMinutes: number | null;
  workHoursOnly: boolean;
  recurrence: TaskRecurrenceRule;
  summary: string;
}

export interface TaskLink {
  kind: TaskLinkKind;
  label: string;
  query: string;
}

export interface TaskAssigneeUser {
  id: string;
  fio: string;
  isAdmin: boolean;
  positionId: string | null;
  online: boolean;
}

export interface TaskAssigneePosition {
  id: string;
  name: string;
}

export interface TaskAssigneesCatalog {
  users: TaskAssigneeUser[];
  positions: TaskAssigneePosition[];
}

export interface TaskChecklistItemDto {
  id: string;
  title: string;
  position: number;
  done: boolean;
  doneByUserId: string | null;
  doneByFio: string | null;
  doneAt: number | null;
}

export interface TaskAssigneeDto {
  id: string;
  userId: string;
  userFio: string;
  status: TaskStatus;
  statusNote: string;
  statusChangedAt: number | null;
  statusChangedByUserId: string | null;
  statusChangedByFio: string | null;
  seenAt: number | null;
  // Reminder delivery state for this assignee
  nextRemindAt: number | null;
  snoozedUntil: number | null;
  lastShownAt: number | null;
  lastLoginShownDay: string | null;
  completionCount: number;
  nagCount: number;
  isOverdue: boolean;
  isDueNow: boolean;
}

export interface TaskCommentDto {
  id: number;
  taskId: string;
  taskTitle?: string;
  authorUserId: string;
  authorFio: string;
  kind: "comment" | "status" | "created" | "updated" | "snoozed" | "seen";
  body: string;
  notifyRead: boolean;
  createdAt: number;
}

export interface TaskItemDto {
  id: string;
  title: string;
  description: string;
  priority: TaskPriority;
  createdByUserId: string;
  createdByFio: string;
  assignedByAdmin: boolean;
  targetMode: TaskTargetMode;
  targetPositionId: string | null;
  targetPositionName: string | null;
  completionMode: TaskCompletionMode;
  deadlineAt: number | null;
  link: TaskLink | null;
  reminder: TaskReminderConfig;
  isArchived: boolean;
  createdAt: number;
  updatedAt: number;
  // Perspective of current user (if assignee)
  myAssignee: TaskAssigneeDto | null;
  // Checklist progress
  checklistTotal: number;
  checklistDone: number;
  checklist: TaskChecklistItemDto[];
  // Summary across visible assignees
  assigneeCount: number;
  doneAssigneeCount: number;
  notDoneAssigneeCount: number;
  inProgressAssigneeCount: number;
  overdueAssigneeCount: number;
  assigneesPreview: {
    userId: string;
    userFio: string;
    status: TaskStatus;
    statusNote: string;
    seenAt: number | null;
    snoozedUntil: number | null;
  }[];
  // Permissions for current user
  canEdit: boolean;
  canDelete: boolean;
  canChangeStatus: boolean;
  canSnooze: boolean;
  canToggleChecklist: boolean;
}

export interface TaskDetailDto extends TaskItemDto {
  assignees: TaskAssigneeDto[];
  comments: TaskCommentDto[];
}

export interface TaskSummaryDto {
  openMineCount: number;
  todoMineCount: number;
  inProgressMineCount: number;
  doneMineCount: number;
  notDoneMineCount: number;
  overdueMineCount: number;
  dueReminderCount: number;
  urgentDueCount: number;
  assignedOpenCount: number;
  assignedDoneCount: number;
  assignedNotDoneCount: number;
  assignedOverdueCount: number;
  unreadNotificationsCount: number;
  notifications: TaskCommentDto[];
}

export interface TaskDuePayload {
  trigger: "login" | "session" | "poll" | "push";
  shouldOpenModal: boolean;
  items: TaskItemDto[];
  summary: TaskSummaryDto;
}

export interface CreateTaskReminderInput {
  enabled?: boolean;
  startAt?: number | null;
  showOnLogin?: boolean;
  allowSnooze?: boolean;
  requireComment?: boolean;
  notifyCreatorOnStatus?: boolean;
  nagIntervalMinutes?: number | null;
  workHoursOnly?: boolean;
  recurrence?: Partial<TaskRecurrenceRule> | null;
}

export interface CreateTaskInput {
  title: string;
  description?: string;
  priority?: TaskPriority;
  targetMode?: TaskTargetMode;
  assigneeUserIds?: string[];
  targetPositionId?: string | null;
  completionMode?: TaskCompletionMode;
  deadlineAt?: number | null;
  link?: Partial<{ kind: TaskLinkKind; label: string; query: string }> | null;
  checklist?: (string | { id?: string; title: string; done?: boolean })[];
  reminder?: CreateTaskReminderInput | null;
}

export class TaskError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = "TaskError";
    this.statusCode = statusCode;
  }
}

export const TASK_LIMITS = {
  maxTitleLength: 200,
  maxDescriptionLength: 5_000,
  maxNoteLength: 1_000,
  maxCommentLength: 2_000,
  maxChecklistItems: 50,
  maxChecklistItemLength: 200,
  maxAssigneesPerTask: 200,
  minNagMinutes: 1,
  maxNagMinutes: 43_200,
  minRecurrenceInterval: 1,
  maxRecurrenceInterval: 365,
  maxSsePerUser: 8,
} as const;
