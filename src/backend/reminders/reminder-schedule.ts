import type { ReminderIntervalUnit, ReminderRecurrenceRule } from "./reminder-contract.ts";

export const REMINDER_TIMEZONE = "Europe/Samara";
// Europe/Samara is permanently UTC+4 (no DST since 2014), but we still compute via Intl for safety.
export const WORK_HOURS_START = 8; // 08:00
export const WORK_HOURS_END = 20; // 20:00

const samaraPartsFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: REMINDER_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

export interface SamaraParts {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  hour: number; // 0..23
  minute: number; // 0..59
  second: number; // 0..59
  isoWeekday: number; // 1 (Mon) .. 7 (Sun)
}

export function getSamaraParts(ms: number): SamaraParts {
  const date = new Date(ms);
  const parts = samaraPartsFormatter.formatToParts(date);
  let year = 1970;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;
  for (const part of parts) {
    if (part.type === "year") year = Number(part.value);
    else if (part.type === "month") month = Number(part.value);
    else if (part.type === "day") day = Number(part.value);
    else if (part.type === "hour") hour = Number(part.value) % 24;
    else if (part.type === "minute") minute = Number(part.value);
    else if (part.type === "second") second = Number(part.value);
  }
  const utcDay = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const isoWeekday = utcDay === 0 ? 7 : utcDay;
  return { year, month, day, hour, minute, second, isoWeekday };
}

export function samaraDayKey(ms: number): string {
  const p = getSamaraParts(ms);
  return `${String(p.year).padStart(4, "0")}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Convert a wall-clock date/time in Europe/Samara (UTC+4) to UTC epoch milliseconds.
 * Uses iterative offset resolution against Intl so it remains exact even if timezone rules ever shift.
 */
export function buildSamaraMs(year: number, month: number, day: number, hour: number, minute: number): number {
  const targetUtcApprox = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  // Start with standard UTC+4 offset guess
  let guess = targetUtcApprox - 4 * 3_600_000;
  for (let i = 0; i < 2; i += 1) {
    const actual = getSamaraParts(guess);
    const actualAsUtc = Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute, 0, 0);
    const diff = targetUtcApprox - actualAsUtc;
    if (diff === 0) break;
    guess += diff;
  }
  return guess;
}

export function parseTimeHHMM(raw: string | null | undefined, fallbackHour = 9, fallbackMinute = 0): { hour: number; minute: number } {
  if (typeof raw === "string") {
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(raw.trim());
    if (match) {
      return { hour: Number(match[1]), minute: Number(match[2]) };
    }
  }
  return { hour: fallbackHour, minute: fallbackMinute };
}

export function clampToWorkHours(ms: number, workHoursOnly: boolean): number {
  if (!workHoursOnly) return ms;
  const p = getSamaraParts(ms);
  if (p.hour < WORK_HOURS_START) {
    return buildSamaraMs(p.year, p.month, p.day, WORK_HOURS_START, 0);
  }
  if (p.hour >= WORK_HOURS_END) {
    const nextDate = new Date(Date.UTC(p.year, p.month - 1, p.day + 1));
    return buildSamaraMs(nextDate.getUTCFullYear(), nextDate.getUTCMonth() + 1, nextDate.getUTCDate(), WORK_HOURS_START, 0);
  }
  return ms;
}

export function computeNextNagAt(nowMs: number, nagIntervalMinutes: number, workHoursOnly: boolean): number {
  const raw = nowMs + Math.max(1, Math.round(nagIntervalMinutes)) * 60_000;
  return clampToWorkHours(raw, workHoursOnly);
}

export function computeTomorrowMorningMs(nowMs: number, hour = 9, minute = 0): number {
  const p = getSamaraParts(nowMs);
  const next = new Date(Date.UTC(p.year, p.month - 1, p.day + 1));
  return buildSamaraMs(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), hour, minute);
}

export function addUnitInterval(baseMs: number, interval: number, unit: ReminderIntervalUnit): number {
  const n = Math.max(1, Math.round(interval));
  if (unit === "minutes") return baseMs + n * 60_000;
  if (unit === "hours") return baseMs + n * 3_600_000;
  if (unit === "days") return baseMs + n * 86_400_000;
  if (unit === "weeks") return baseMs + n * 7 * 86_400_000;
  // months in Europe/Samara wall clock
  const p = getSamaraParts(baseMs);
  const zeroBasedMonth = (p.month - 1) + n;
  const targetYear = p.year + Math.floor(zeroBasedMonth / 12);
  const targetMonth = (zeroBasedMonth % 12) + 1;
  const targetDay = Math.min(p.day, daysInMonth(targetYear, targetMonth));
  return buildSamaraMs(targetYear, targetMonth, targetDay, p.hour, p.minute);
}

/**
 * Computes the next occurrence timestamp strictly after `afterMs` for a recurring reminder.
 * Returns `null` if non-recurring or past `rule.endAt`.
 */
export function computeNextRecurrenceAt(
  rule: ReminderRecurrenceRule,
  previousDueAtMs: number,
  afterMs: number,
): number | null {
  if (!rule || rule.kind === "none") return null;

  let nextMs: number;
  if (rule.kind === "after_completion") {
    nextMs = addUnitInterval(afterMs, rule.interval, rule.unit);
  } else if (rule.kind === "interval") {
    nextMs = addUnitInterval(previousDueAtMs, rule.interval, rule.unit);
    // Avoid spawning backlog of overdue occurrences if missed for days; jump forward cleanly past afterMs
    if (nextMs <= afterMs) {
      if (rule.unit === "months") {
        let guard = 0;
        while (nextMs <= afterMs && guard < 120) {
          nextMs = addUnitInterval(nextMs, rule.interval, "months");
          guard += 1;
        }
      } else {
        const unitMs = rule.unit === "minutes"
          ? 60_000
          : rule.unit === "hours"
            ? 3_600_000
            : rule.unit === "days"
              ? 86_400_000
              : 7 * 86_400_000;
        const stepMs = Math.max(1, Math.round(rule.interval)) * unitMs;
        const jumps = Math.floor((afterMs - previousDueAtMs) / stepMs) + 1;
        nextMs = previousDueAtMs + jumps * stepMs;
      }
    }
  } else if (rule.kind === "daily") {
    const prevParts = getSamaraParts(previousDueAtMs);
    const { hour, minute } = parseTimeHHMM(rule.time, prevParts.hour, prevParts.minute);
    const stepDays = Math.max(1, Math.round(rule.interval));
    const afterParts = getSamaraParts(afterMs);
    let candidate = buildSamaraMs(afterParts.year, afterParts.month, afterParts.day, hour, minute);
    if (candidate <= afterMs) {
      const nextDate = new Date(Date.UTC(afterParts.year, afterParts.month - 1, afterParts.day + stepDays));
      candidate = buildSamaraMs(nextDate.getUTCFullYear(), nextDate.getUTCMonth() + 1, nextDate.getUTCDate(), hour, minute);
    }
    nextMs = candidate;
  } else if (rule.kind === "weekdays") {
    const prevParts = getSamaraParts(previousDueAtMs);
    const { hour, minute } = parseTimeHHMM(rule.time, prevParts.hour, prevParts.minute);
    const afterParts = getSamaraParts(afterMs);
    let offset = 0;
    let candidate = 0;
    while (offset < 10) {
      const d = new Date(Date.UTC(afterParts.year, afterParts.month - 1, afterParts.day + offset));
      const utcDay = d.getUTCDay();
      const iso = utcDay === 0 ? 7 : utcDay;
      if (iso >= 1 && iso <= 5) {
        const ms = buildSamaraMs(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), hour, minute);
        if (ms > afterMs) {
          candidate = ms;
          break;
        }
      }
      offset += 1;
    }
    nextMs = candidate || (afterMs + 86_400_000);
  } else if (rule.kind === "weekly") {
    const prevParts = getSamaraParts(previousDueAtMs);
    const { hour, minute } = parseTimeHHMM(rule.time, prevParts.hour, prevParts.minute);
    const allowedDays = Array.isArray(rule.weekdays) && rule.weekdays.length > 0
      ? new Set(rule.weekdays.filter((d) => Number.isInteger(d) && d >= 1 && d <= 7))
      : new Set([prevParts.isoWeekday]);
    if (allowedDays.size === 0) allowedDays.add(prevParts.isoWeekday);
    const afterParts = getSamaraParts(afterMs);
    let candidate = 0;
    for (let offset = 0; offset <= 14; offset += 1) {
      const d = new Date(Date.UTC(afterParts.year, afterParts.month - 1, afterParts.day + offset));
      const utcDay = d.getUTCDay();
      const iso = utcDay === 0 ? 7 : utcDay;
      if (!allowedDays.has(iso)) continue;
      const ms = buildSamaraMs(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), hour, minute);
      if (ms > afterMs) {
        candidate = ms;
        break;
      }
    }
    nextMs = candidate || (afterMs + 7 * 86_400_000);
  } else if (rule.kind === "monthly") {
    const prevParts = getSamaraParts(previousDueAtMs);
    const { hour, minute } = parseTimeHHMM(rule.time, prevParts.hour, prevParts.minute);
    const desiredDay = rule.monthDay && rule.monthDay >= 1 && rule.monthDay <= 31 ? rule.monthDay : prevParts.day;
    const stepMonths = Math.max(1, Math.round(rule.interval));
    const afterParts = getSamaraParts(afterMs);
    let year = afterParts.year;
    let month = afterParts.month;
    let candidate = buildSamaraMs(year, month, Math.min(desiredDay, daysInMonth(year, month)), hour, minute);
    if (candidate <= afterMs) {
      const zeroBased = (month - 1) + stepMonths;
      year += Math.floor(zeroBased / 12);
      month = (zeroBased % 12) + 1;
      candidate = buildSamaraMs(year, month, Math.min(desiredDay, daysInMonth(year, month)), hour, minute);
    }
    nextMs = candidate;
  } else {
    return null;
  }

  if (rule.endAt !== null && Number.isFinite(rule.endAt) && nextMs > rule.endAt) {
    return null;
  }
  return nextMs;
}

const WEEKDAY_SHORT_RU: Record<number, string> = {
  1: "Пн",
  2: "Вт",
  3: "Ср",
  4: "Чт",
  5: "Пт",
  6: "Сб",
  7: "Вс",
};

function pluralRu(n: number, one: string, few: string, many: string): string {
  const abs = Math.abs(n) % 100;
  const last = abs % 10;
  if (abs >= 11 && abs <= 19) return many;
  if (last === 1) return one;
  if (last >= 2 && last <= 4) return few;
  return many;
}

export function formatIntervalRu(interval: number, unit: ReminderIntervalUnit): string {
  const n = Math.max(1, Math.round(interval));
  if (unit === "minutes") return `${n} ${pluralRu(n, "мин", "мин", "мин")}`;
  if (unit === "hours") return `${n} ${pluralRu(n, "час", "часа", "часов")}`;
  if (unit === "days") return `${n} ${pluralRu(n, "день", "дня", "дней")}`;
  if (unit === "weeks") return `${n} ${pluralRu(n, "нед.", "нед.", "нед.")}`;
  return `${n} ${pluralRu(n, "мес.", "мес.", "мес.")}`;
}

export function formatNagIntervalRu(minutes: number): string {
  if (minutes % 1440 === 0) return formatIntervalRu(minutes / 1440, "days");
  if (minutes % 60 === 0) return formatIntervalRu(minutes / 60, "hours");
  return formatIntervalRu(minutes, "minutes");
}

export function formatRecurrenceSummary(
  rule: ReminderRecurrenceRule,
  nagIntervalMinutes: number | null,
  workHoursOnly: boolean,
  showOnLogin: boolean,
): string {
  const parts: string[] = [];
  if (rule.kind === "daily") {
    const t = rule.time ? ` в ${rule.time}` : "";
    parts.push(rule.interval > 1 ? `Каждые ${formatIntervalRu(rule.interval, "days")}${t}` : `Ежедневно${t}`);
  } else if (rule.kind === "weekdays") {
    parts.push(`По будням${rule.time ? ` в ${rule.time}` : ""}`);
  } else if (rule.kind === "weekly") {
    const days = [...new Set(rule.weekdays)].sort((a, b) => a - b).map((d) => WEEKDAY_SHORT_RU[d]).filter(Boolean);
    parts.push(`По ${days.length ? days.join(", ") : "неделям"}${rule.time ? ` в ${rule.time}` : ""}`);
  } else if (rule.kind === "monthly") {
    const dayStr = rule.monthDay ? `${rule.monthDay}-го числа` : "ежемесячно";
    parts.push(`Каждый мес. (${dayStr})${rule.time ? ` в ${rule.time}` : ""}`);
  } else if (rule.kind === "interval") {
    parts.push(`Каждые ${formatIntervalRu(rule.interval, rule.unit)}`);
  } else if (rule.kind === "after_completion") {
    parts.push(`Через ${formatIntervalRu(rule.interval, rule.unit)} после выполнения`);
  }

  if (nagIntervalMinutes && nagIntervalMinutes > 0) {
    parts.push(`повтор каждые ${formatNagIntervalRu(nagIntervalMinutes)}${workHoursOnly ? " (08–20)" : ""}`);
  }
  if (showOnLogin && parts.length === 0) {
    parts.push("При входе");
  } else if (showOnLogin) {
    parts.push("при входе");
  }
  return parts.length ? parts.join(" · ") : "Разовое";
}
