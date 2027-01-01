import type {
  ReminderAssigneesCatalog,
  ReminderCompletionMode,
  ReminderLink,
  ReminderLinkKind,
  ReminderPriority,
  ReminderTargetMode,
} from "../reminders/reminder-contract.ts";

export const TASK_STATUSES = ["todo", "in_progress", "done", "not_done"] as const;
export type TaskStatus = typeof TASK_STATUSES[number];

export const TASK_SCOPES = ["mine", "assigned", "all", "done", "not_done"] as const;
export type TaskScope = typeof TASK_SCOPES[number];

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
  isOverdue: boolean;
}

export interface TaskCommentDto {
  id: number;
  taskId: string;
  authorUserId: string;
  authorFio: string;
  kind: "comment" | "status" | "created" | "updated";
  body: string;
  createdAt: number;
}

export interface TaskItemDto {
  id: string;
  title: string;
  description: string;
  priority: ReminderPriority;
  createdByUserId: string;
  createdByFio: string;
  assignedByAdmin: boolean;
  targetMode: ReminderTargetMode;
  targetPositionId: string | null;
  targetPositionName: string | null;
  completionMode: ReminderCompletionMode;
  deadlineAt: number | null;
  link: ReminderLink | null;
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
  assigneesPreview: { userId: string; userFio: string; status: TaskStatus; statusNote: string; seenAt: number | null }[];
  // Permissions for current user
  canEdit: boolean;
  canDelete: boolean;
  canChangeStatus: boolean;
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
  assignedOpenCount: number;
  assignedDoneCount: number;
  assignedNotDoneCount: number;
  assignedOverdueCount: number;
}

export interface CreateTaskInput {
  title: string;
  description?: string;
  priority?: ReminderPriority;
  targetMode?: ReminderTargetMode;
  assigneeUserIds?: string[];
  targetPositionId?: string | null;
  completionMode?: ReminderCompletionMode;
  deadlineAt?: number | null;
  link?: Partial<{ kind: ReminderLinkKind; label: string; query: string }> | null;
  checklist?: (string | { id?: string; title: string; done?: boolean })[];
}

export type TaskAssigneesCatalog = ReminderAssigneesCatalog;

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
} as const;
