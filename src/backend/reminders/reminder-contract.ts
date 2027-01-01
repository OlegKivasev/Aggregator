export const REMINDER_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type ReminderPriority = typeof REMINDER_PRIORITIES[number];

export const REMINDER_TARGET_MODES = ["self", "user", "users", "position", "all"] as const;
export type ReminderTargetMode = typeof REMINDER_TARGET_MODES[number];

export const REMINDER_COMPLETION_MODES = ["individual", "shared"] as const;
export type ReminderCompletionMode = typeof REMINDER_COMPLETION_MODES[number];

export const REMINDER_RECURRENCE_KINDS = [
  "none",
  "interval",
  "daily",
  "weekdays",
  "weekly",
  "monthly",
  "after_completion",
] as const;
export type ReminderRecurrenceKind = typeof REMINDER_RECURRENCE_KINDS[number];

export const REMINDER_INTERVAL_UNITS = ["minutes", "hours", "days", "weeks", "months"] as const;
export type ReminderIntervalUnit = typeof REMINDER_INTERVAL_UNITS[number];

export const REMINDER_RECIPIENT_STATUSES = ["active", "snoozed", "completed"] as const;
export type ReminderRecipientStatus = typeof REMINDER_RECIPIENT_STATUSES[number];

export const REMINDER_LINK_KINDS = [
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
export type ReminderLinkKind = typeof REMINDER_LINK_KINDS[number];

export const REMINDER_SCOPES = ["mine", "upcoming", "assigned", "all", "completed"] as const;
export type ReminderScope = typeof REMINDER_SCOPES[number];

export interface ReminderRecurrenceRule {
  kind: ReminderRecurrenceKind;
  interval: number;
  unit: ReminderIntervalUnit;
  weekdays: number[]; // ISO weekdays 1 (Mon) .. 7 (Sun)
  monthDay: number | null; // 1..31
  time: string | null; // "HH:MM" in Europe/Samara
  endAt: number | null;
}

export interface ReminderLink {
  kind: ReminderLinkKind;
  label: string;
  query: string;
}

export interface ReminderAssigneeUser {
  id: string;
  fio: string;
  isAdmin: boolean;
  positionId: string | null;
  online: boolean;
}

export interface ReminderAssigneePosition {
  id: string;
  name: string;
}

export interface ReminderAssigneesCatalog {
  users: ReminderAssigneeUser[];
  positions: ReminderAssigneePosition[];
}

export interface ReminderRecipientDto {
  id: string;
  userId: string;
  userFio: string;
  status: ReminderRecipientStatus;
  nextRemindAt: number;
  snoozedUntil: number | null;
  lastShownAt: number | null;
  lastLoginShownDay: string | null;
  seenAt: number | null;
  completedAt: number | null;
  completedByUserId: string | null;
  completedByFio: string | null;
  completionComment: string;
  completionCount: number;
  nagCount: number;
  isOverdue: boolean;
  isDueNow: boolean;
}

export interface ReminderItemDto {
  id: string;
  title: string;
  body: string;
  priority: ReminderPriority;
  createdByUserId: string;
  createdByFio: string;
  assignedByAdmin: boolean;
  targetMode: ReminderTargetMode;
  targetPositionId: string | null;
  targetPositionName: string | null;
  completionMode: ReminderCompletionMode;
  showOnLogin: boolean;
  allowSnooze: boolean;
  requireComment: boolean;
  notifyCreatorOnComplete: boolean;
  nagIntervalMinutes: number | null;
  workHoursOnly: boolean;
  recurrence: ReminderRecurrenceRule;
  scheduleSummary: string;
  dueAt: number;
  deadlineAt: number | null;
  link: ReminderLink | null;
  isArchived: boolean;
  createdAt: number;
  updatedAt: number;
  // Perspective of current user (if recipient):
  myRecipient: ReminderRecipientDto | null;
  // Summary across all recipients (always included for admin/creator; own only for others):
  recipientCount: number;
  completedRecipientCount: number;
  overdueRecipientCount: number;
  recipientsPreview: { userId: string; userFio: string; status: ReminderRecipientStatus; seenAt: number | null }[];
  // Permission flags computed for current user:
  canEdit: boolean;
  canDelete: boolean;
  canComplete: boolean;
  canSnooze: boolean;
  canReopen: boolean;
}

export interface ReminderEventDto {
  id: number;
  reminderId: string;
  reminderTitle?: string;
  recipientId: string | null;
  actorUserId: string;
  actorFio: string;
  eventType: string;
  details: string;
  notifyRead: boolean;
  createdAt: number;
}

export interface ReminderDetailDto extends ReminderItemDto {
  recipients: ReminderRecipientDto[];
  events: ReminderEventDto[];
}

export interface ReminderSummaryDto {
  dueCount: number;
  overdueCount: number;
  urgentDueCount: number;
  activeMineCount: number;
  assignedActiveCount: number;
  assignedOverdueCount: number;
  unreadCreatorNotifications: number;
  creatorNotifications: ReminderEventDto[];
}

export interface ReminderDuePayload {
  trigger: "login" | "session" | "poll" | "push";
  shouldOpenModal: boolean;
  items: ReminderItemDto[];
  summary: ReminderSummaryDto;
}

export interface CreateReminderInput {
  title: string;
  body?: string;
  priority?: ReminderPriority;
  targetMode?: ReminderTargetMode;
  assigneeUserIds?: string[];
  targetPositionId?: string | null;
  completionMode?: ReminderCompletionMode;
  showOnLogin?: boolean;
  allowSnooze?: boolean;
  requireComment?: boolean;
  notifyCreatorOnComplete?: boolean;
  nagIntervalMinutes?: number | null;
  workHoursOnly?: boolean;
  recurrence?: Partial<ReminderRecurrenceRule> | null;
  dueAt?: number | null;
  deadlineAt?: number | null;
  link?: Partial<ReminderLink> | null;
}

export class ReminderError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = "ReminderError";
    this.statusCode = statusCode;
  }
}

export const REMINDER_LIMITS = {
  maxTitleLength: 200,
  maxBodyLength: 4_000,
  maxCommentLength: 1_000,
  maxLinkLabelLength: 120,
  maxLinkQueryLength: 200,
  minNagMinutes: 1,
  maxNagMinutes: 43_200, // 30 days
  minRecurrenceInterval: 1,
  maxRecurrenceInterval: 365,
  maxRecipientsPerReminder: 200,
  maxSsePerUser: 8,
} as const;
