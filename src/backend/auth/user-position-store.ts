import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { RequestBodyError } from "../http/request-body.ts";
import { parseRepairStatuses } from "../repairs/repair-card.ts";

export const userPermissions = ["markup", "applicability", "repairs", "nomenclature", "purchasing", "personnel", "sales", "customers", "money", "tasks"] as const;
export type UserPermission = typeof userPermissions[number];

export function parsePositionPermissions(value: unknown): UserPermission[] {
  if (!Array.isArray(value) || value.some((permission) => typeof permission !== "string" || !userPermissions.includes(permission as UserPermission))) {
    throw new RequestBodyError(400, "permissions must contain supported access values");
  }
  return [...new Set(value as UserPermission[])];
}

export function storedPositionPermissions(value: unknown): { permissions?: UserPermission[] } {
  if (typeof value !== "string") return {};
  return { permissions: parsePositionPermissions(JSON.parse(value)) };
}

export interface RepairVisibility {
  hideArticle: boolean;
  hideBrand: boolean;
}

export interface RepairDraftFieldSettings {
  price: boolean;
  quantity: boolean;
  total: boolean;
  noWriteOff: boolean;
  noAccounting: boolean;
  performer: boolean;
}

export const DEFAULT_REPAIR_DRAFT_FIELDS: RepairDraftFieldSettings = {
  price: true,
  quantity: true,
  total: false,
  noWriteOff: false,
  noAccounting: false,
  performer: true,
};

export interface RepairGoodsColumnSettings {
  quantity: boolean;
  price: boolean;
  stock: boolean;
  incoming: boolean;
  returnDays: boolean;
  discount: boolean;
  noWriteOff: boolean;
  noAccounting: boolean;
  tax: boolean;
  total: boolean;
  performer: boolean;
  seller: boolean;
}

export const DEFAULT_REPAIR_GOODS_COLUMNS: RepairGoodsColumnSettings = {
  quantity: true,
  price: true,
  stock: true,
  incoming: true,
  returnDays: true,
  discount: true,
  noWriteOff: true,
  noAccounting: true,
  tax: true,
  total: true,
  performer: true,
  seller: true,
};

export function hasHiddenGoodsColumns(columns?: RepairGoodsColumnSettings): boolean {
  if (!columns) return false;
  return (Object.keys(DEFAULT_REPAIR_GOODS_COLUMNS) as (keyof RepairGoodsColumnSettings)[])
    .some((key) => columns[key] === false);
}

export interface RepairHeaderFieldSettings {
  customer: boolean;
  contract: boolean;
  phone: boolean;
  vin: boolean;
  mileage: boolean;
  keySlot: boolean;
  responsible: boolean;
  organization: boolean;
  payment: boolean;
  extraDetails: boolean;
}

export const ADMIN_REPAIR_HEADER_FIELDS: RepairHeaderFieldSettings = {
  customer: true,
  contract: true,
  phone: true,
  vin: true,
  mileage: true,
  keySlot: true,
  responsible: true,
  organization: true,
  payment: true,
  extraDetails: true,
};

export const DEFAULT_REPAIR_HEADER_FIELDS: RepairHeaderFieldSettings = {
  customer: true,
  contract: true,
  phone: true,
  vin: true,
  mileage: true,
  keySlot: false,
  responsible: true,
  organization: true,
  payment: true,
  extraDetails: true,
};

export function hasHiddenHeaderFields(fields?: RepairHeaderFieldSettings): boolean {
  if (!fields) return false;
  return (Object.keys(ADMIN_REPAIR_HEADER_FIELDS) as (keyof RepairHeaderFieldSettings)[])
    .some((key) => fields[key] === false);
}

export interface RepairOrderRestrictionsSettings {
  canEditOrders: boolean;
  canCreatePayments: boolean;
  canEditOrderHeader: boolean;
  forbidGoodsPriceEdit: boolean;
  allowWorkPriceEdit: boolean;
  allowTemporaryGoodsPriceEdit: boolean;
  allowManualDiscounts: boolean;
  forbidUnpost: boolean;
  forbidDeletionMark: boolean;
  forbidEditCreatedPayments: boolean;
  forbidEditCompletedOrders: boolean;
  lockedStatuses: string[];
  enforce1CStatusFlow: boolean;
  enforceCustomerRestrictions: boolean;
}

export const DEFAULT_REPAIR_ORDER_RESTRICTIONS: RepairOrderRestrictionsSettings = {
  canEditOrders: false,
  canCreatePayments: true,
  canEditOrderHeader: true,
  forbidGoodsPriceEdit: true,
  allowWorkPriceEdit: true,
  allowTemporaryGoodsPriceEdit: true,
  allowManualDiscounts: true,
  forbidUnpost: true,
  forbidDeletionMark: true,
  forbidEditCreatedPayments: true,
  forbidEditCompletedOrders: true,
  lockedStatuses: ["Готов к проверке", "Готов к отправке"],
  enforce1CStatusFlow: true,
  enforceCustomerRestrictions: true,
};

export interface RepairPositionSettings {
  statuses: string[];
  showStatus: boolean;
  showAssignee: boolean;
  canViewArchive?: boolean;
  canViewCustomerHistory?: boolean;
  allowedStatusTargets?: string[];
  draftFields?: RepairDraftFieldSettings;
  goodsColumns?: RepairGoodsColumnSettings;
  headerFields?: RepairHeaderFieldSettings;
  orderRestrictions?: RepairOrderRestrictionsSettings;
}

export interface PricingPositionSettings {
  canUseCart: boolean;
  canOrder: boolean;
  canViewOrderHistory: boolean;
  canViewOrderNotifications: boolean;
  canUseSearchHistory: boolean;
  canUseGarage: boolean;
}

export const FULL_PRICING_SETTINGS: PricingPositionSettings = {
  canUseCart: true,
  canOrder: true,
  canViewOrderHistory: true,
  canViewOrderNotifications: true,
  canUseSearchHistory: true,
  canUseGarage: true,
};

export const DEFAULT_EMPLOYEE_PRICING_SETTINGS: PricingPositionSettings = {
  canUseCart: true,
  canOrder: false,
  canViewOrderHistory: true,
  canViewOrderNotifications: true,
  canUseSearchHistory: true,
  canUseGarage: true,
};

export interface MoneyPositionSettings {
  canUnpost: boolean;
  canDeletionMark: boolean;
}

export const FULL_MONEY_SETTINGS: MoneyPositionSettings = {
  canUnpost: true,
  canDeletionMark: true,
};

export const DEFAULT_EMPLOYEE_MONEY_SETTINGS: MoneyPositionSettings = {
  canUnpost: false,
  canDeletionMark: false,
};

export interface DailyReportsPositionSettings {
  canView: boolean;
  canCreateEdit: boolean;
  canUnpost: boolean;
  canDeletionMark: boolean;
}

export const FULL_DAILY_REPORTS_SETTINGS: DailyReportsPositionSettings = {
  canView: true,
  canCreateEdit: true,
  canUnpost: true,
  canDeletionMark: true,
};

export const DEFAULT_EMPLOYEE_DAILY_REPORTS_SETTINGS: DailyReportsPositionSettings = {
  canView: false,
  canCreateEdit: false,
  canUnpost: false,
  canDeletionMark: false,
};

export interface EmployeesPositionSettings {
  canView: boolean;
  canIssuePayoutReceipt: boolean;
  canPrintWorkSheet: boolean;
}

export const FULL_EMPLOYEES_SETTINGS: EmployeesPositionSettings = {
  canView: true,
  canIssuePayoutReceipt: true,
  canPrintWorkSheet: true,
};

export const DEFAULT_EMPLOYEE_EMPLOYEES_SETTINGS: EmployeesPositionSettings = {
  canView: false,
  canIssuePayoutReceipt: false,
  canPrintWorkSheet: false,
};

interface UserPosition extends RepairVisibility {
  id: string;
  name: string;
  permissions?: UserPermission[];
  showAllOpenRepairs?: true;
  canChangeRepairStatus?: true;
  canAddOrderDrafts?: true;
  repairSettings?: RepairPositionSettings;
  pricingSettings?: PricingPositionSettings;
  moneySettings?: MoneyPositionSettings;
  dailyReportsSettings?: DailyReportsPositionSettings;
  employeesSettings?: EmployeesPositionSettings;
}

export function parsePositionId(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f0-9]{32}$/.test(value)) {
    throw new RequestBodyError(400, "Укажите корректную должность.");
  }
  return value;
}

function positionPayload(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new RequestBodyError(400, "Требуются данные должности.");
  }
  return value as Record<string, unknown>;
}

function parseDraftFields(value: unknown): RepairDraftFieldSettings {
  const raw = positionPayload(value);
  const readBool = (key: keyof RepairDraftFieldSettings): boolean => {
    const entry = raw[key];
    if (entry === undefined) return DEFAULT_REPAIR_DRAFT_FIELDS[key];
    if (typeof entry !== "boolean") {
      throw new RequestBodyError(400, "Укажите корректные редактируемые поля черновиков.");
    }
    return entry;
  };
  return {
    price: readBool("price"),
    quantity: readBool("quantity"),
    total: readBool("total"),
    noWriteOff: readBool("noWriteOff"),
    noAccounting: readBool("noAccounting"),
    performer: readBool("performer"),
  };
}

function parseGoodsColumns(value: unknown): RepairGoodsColumnSettings {
  const raw = positionPayload(value);
  const readBool = (key: keyof RepairGoodsColumnSettings): boolean => {
    const entry = raw[key];
    if (entry === undefined) return DEFAULT_REPAIR_GOODS_COLUMNS[key];
    if (typeof entry !== "boolean") {
      throw new RequestBodyError(400, "Укажите корректную видимость столбцов товаров в заказ-наряде.");
    }
    return entry;
  };
  return {
    quantity: readBool("quantity"),
    price: readBool("price"),
    stock: readBool("stock"),
    incoming: readBool("incoming"),
    returnDays: readBool("returnDays"),
    discount: readBool("discount"),
    noWriteOff: readBool("noWriteOff"),
    noAccounting: readBool("noAccounting"),
    tax: readBool("tax"),
    total: readBool("total"),
    performer: readBool("performer"),
    seller: readBool("seller"),
  };
}

function parseHeaderFields(value: unknown): RepairHeaderFieldSettings {
  const raw = positionPayload(value);
  const readBool = (key: keyof RepairHeaderFieldSettings): boolean => {
    const entry = raw[key];
    if (entry === undefined) return DEFAULT_REPAIR_HEADER_FIELDS[key];
    if (typeof entry !== "boolean") {
      throw new RequestBodyError(400, "Укажите корректную видимость полей шапки заказ-наряда.");
    }
    return entry;
  };
  return {
    customer: readBool("customer"),
    contract: readBool("contract"),
    phone: readBool("phone"),
    vin: readBool("vin"),
    mileage: readBool("mileage"),
    keySlot: readBool("keySlot"),
    responsible: readBool("responsible"),
    organization: readBool("organization"),
    payment: readBool("payment"),
    extraDetails: readBool("extraDetails"),
  };
}

function parseOrderRestrictions(value: unknown): RepairOrderRestrictionsSettings {
  const raw = positionPayload(value);
  const readBool = (key: Exclude<keyof RepairOrderRestrictionsSettings, "lockedStatuses">): boolean => {
    const entry = raw[key];
    if (entry === undefined) return DEFAULT_REPAIR_ORDER_RESTRICTIONS[key];
    if (typeof entry !== "boolean") {
      throw new RequestBodyError(400, "Укажите корректные ограничения для работы с заказами.");
    }
    return entry;
  };
  let lockedStatuses = [...DEFAULT_REPAIR_ORDER_RESTRICTIONS.lockedStatuses];
  if (raw.lockedStatuses !== undefined) {
    try {
      lockedStatuses = parseRepairStatuses(raw.lockedStatuses);
    } catch {
      throw new RequestBodyError(400, "Проверьте статусы, в которых запрещено изменение заказ-нарядов.");
    }
  }
  return {
    canEditOrders: readBool("canEditOrders"),
    canCreatePayments: readBool("canCreatePayments"),
    canEditOrderHeader: readBool("canEditOrderHeader"),
    forbidGoodsPriceEdit: readBool("forbidGoodsPriceEdit"),
    allowWorkPriceEdit: readBool("allowWorkPriceEdit"),
    allowTemporaryGoodsPriceEdit: readBool("allowTemporaryGoodsPriceEdit"),
    allowManualDiscounts: readBool("allowManualDiscounts"),
    forbidUnpost: readBool("forbidUnpost"),
    forbidDeletionMark: readBool("forbidDeletionMark"),
    forbidEditCreatedPayments: readBool("forbidEditCreatedPayments"),
    forbidEditCompletedOrders: readBool("forbidEditCompletedOrders"),
    lockedStatuses,
    enforce1CStatusFlow: readBool("enforce1CStatusFlow"),
    enforceCustomerRestrictions: readBool("enforceCustomerRestrictions"),
  };
}

function parseRepairSettings(value: unknown): RepairPositionSettings {
  const {
    statuses,
    showStatus,
    showAssignee,
    canViewArchive,
    canViewCustomerHistory,
    allowedStatusTargets,
    draftFields,
    goodsColumns,
    headerFields,
    orderRestrictions,
  } = positionPayload(value);
  if (typeof showStatus !== "boolean" || typeof showAssignee !== "boolean") {
    throw new RequestBodyError(400, "Укажите видимость статуса и исполнителя заказ-наряда.");
  }
  if (canViewArchive !== undefined && typeof canViewArchive !== "boolean") {
    throw new RequestBodyError(400, "Укажите корректный доступ к архиву заказ-нарядов.");
  }
  if (canViewCustomerHistory !== undefined && typeof canViewCustomerHistory !== "boolean") {
    throw new RequestBodyError(400, "Укажите корректный доступ к истории покупателя.");
  }
  const parsedDraftFields = draftFields !== undefined ? parseDraftFields(draftFields) : undefined;
  const parsedGoodsColumns = goodsColumns !== undefined ? parseGoodsColumns(goodsColumns) : undefined;
  const parsedHeaderFields = headerFields !== undefined ? parseHeaderFields(headerFields) : undefined;
  const parsedOrderRestrictions = orderRestrictions !== undefined ? parseOrderRestrictions(orderRestrictions) : undefined;
  try {
    return {
      statuses: parseRepairStatuses(statuses),
      showStatus,
      showAssignee,
      ...(canViewArchive !== undefined ? { canViewArchive } : {}),
      ...(canViewCustomerHistory !== undefined ? { canViewCustomerHistory } : {}),
      ...(allowedStatusTargets !== undefined ? { allowedStatusTargets: parseRepairStatuses(allowedStatusTargets) } : {}),
      ...(parsedDraftFields !== undefined ? { draftFields: parsedDraftFields } : {}),
      ...(parsedGoodsColumns !== undefined ? { goodsColumns: parsedGoodsColumns } : {}),
      ...(parsedHeaderFields !== undefined ? { headerFields: parsedHeaderFields } : {}),
      ...(parsedOrderRestrictions !== undefined ? { orderRestrictions: parsedOrderRestrictions } : {}),
    };
  } catch {
    throw new RequestBodyError(400, "Проверьте выбранные статусы заказ-нарядов.");
  }
}

export function storedRepairSettings(value: unknown) {
  return typeof value === "string" ? { repairSettings: parseRepairSettings(JSON.parse(value)) } : {};
}

function parsePricingSettings(value: unknown): PricingPositionSettings {
  const {
    canUseCart,
    canOrder,
    canViewOrderHistory,
    canViewOrderNotifications,
    canUseSearchHistory,
    canUseGarage,
  } = positionPayload(value);
  if (
    typeof canUseCart !== "boolean"
    || typeof canOrder !== "boolean"
    || typeof canViewOrderHistory !== "boolean"
    || typeof canViewOrderNotifications !== "boolean"
    || typeof canUseSearchHistory !== "boolean"
    || typeof canUseGarage !== "boolean"
  ) {
    throw new RequestBodyError(400, "Укажите корректные права для раздела «Проценка».");
  }
  return {
    canUseCart,
    canOrder: canUseCart && canOrder,
    canViewOrderHistory,
    canViewOrderNotifications,
    canUseSearchHistory,
    canUseGarage,
  };
}

export function storedPricingSettings(value: unknown) {
  return typeof value === "string" ? { pricingSettings: parsePricingSettings(JSON.parse(value)) } : {};
}

function parseMoneySettings(value: unknown): MoneyPositionSettings {
  const { canUnpost, canDeletionMark } = positionPayload(value);
  if (typeof canUnpost !== "boolean" || typeof canDeletionMark !== "boolean") {
    throw new RequestBodyError(400, "Укажите корректные права для раздела «Деньги».");
  }
  return { canUnpost, canDeletionMark };
}

export function storedMoneySettings(value: unknown) {
  return typeof value === "string" ? { moneySettings: parseMoneySettings(JSON.parse(value)) } : {};
}

function parseDailyReportsSettings(value: unknown): DailyReportsPositionSettings {
  const { canView, canCreateEdit, canUnpost, canDeletionMark } = positionPayload(value);
  if (
    typeof canView !== "boolean"
    || typeof canCreateEdit !== "boolean"
    || typeof canUnpost !== "boolean"
    || typeof canDeletionMark !== "boolean"
  ) {
    throw new RequestBodyError(400, "Укажите корректные права для раздела «Ежедневные отчёты».");
  }
  return {
    canView,
    canCreateEdit: canView && canCreateEdit,
    canUnpost: canView && canUnpost,
    canDeletionMark: canView && canDeletionMark,
  };
}

export function storedDailyReportsSettings(value: unknown) {
  return typeof value === "string" ? { dailyReportsSettings: parseDailyReportsSettings(JSON.parse(value)) } : {};
}

function parseEmployeesSettings(value: unknown): EmployeesPositionSettings {
  const { canView, canIssuePayoutReceipt, canPrintWorkSheet } = positionPayload(value);
  if (
    typeof canView !== "boolean"
    || typeof canIssuePayoutReceipt !== "boolean"
    || typeof canPrintWorkSheet !== "boolean"
  ) {
    throw new RequestBodyError(400, "Укажите корректные права для раздела «Сотрудники».");
  }
  return {
    canView,
    canIssuePayoutReceipt: canView && canIssuePayoutReceipt,
    canPrintWorkSheet: canView && canPrintWorkSheet,
  };
}

export function storedEmployeesSettings(value: unknown) {
  return typeof value === "string" ? { employeesSettings: parseEmployeesSettings(JSON.parse(value)) } : {};
}

export class UserPositionStore {
  private readonly database: DatabaseSync;

  constructor(database: DatabaseSync) {
    this.database = database;
    database.exec("PRAGMA foreign_keys = ON; BEGIN IMMEDIATE");
    try {
      database.exec(`CREATE TABLE IF NOT EXISTS aggregator_user_positions (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE,
        hide_article INTEGER NOT NULL CHECK (hide_article IN (0, 1)),
        hide_brand INTEGER NOT NULL CHECK (hide_brand IN (0, 1))
      ) STRICT;`);
      const columns = database.prepare("PRAGMA table_info(aggregator_user_positions)").all();
      if (!columns.some((column) => column.name === "all_open_repairs")) {
        database.exec("ALTER TABLE aggregator_user_positions ADD COLUMN all_open_repairs INTEGER NOT NULL DEFAULT 0 CHECK (all_open_repairs IN (0, 1))");
      }
      if (!columns.some((column) => column.name === "can_change_repair_status")) {
        database.exec(`ALTER TABLE aggregator_user_positions ADD COLUMN can_change_repair_status INTEGER NOT NULL DEFAULT 0 CHECK (can_change_repair_status IN (0, 1));
          UPDATE aggregator_user_positions SET can_change_repair_status = all_open_repairs;`);
      }
      if (!columns.some((column) => column.name === "can_add_order_drafts")) {
        database.exec("ALTER TABLE aggregator_user_positions ADD COLUMN can_add_order_drafts INTEGER NOT NULL DEFAULT 0 CHECK (can_add_order_drafts IN (0, 1))");
      }
      if (!columns.some((column) => column.name === "repair_settings")) {
        database.exec("ALTER TABLE aggregator_user_positions ADD COLUMN repair_settings TEXT");
      }
      if (!columns.some((column) => column.name === "pricing_settings")) {
        database.exec("ALTER TABLE aggregator_user_positions ADD COLUMN pricing_settings TEXT");
      }
      if (!columns.some((column) => column.name === "money_settings")) {
        database.exec("ALTER TABLE aggregator_user_positions ADD COLUMN money_settings TEXT");
      }
      if (!columns.some((column) => column.name === "daily_reports_settings")) {
        database.exec("ALTER TABLE aggregator_user_positions ADD COLUMN daily_reports_settings TEXT");
      }
      if (!columns.some((column) => column.name === "employees_settings")) {
        database.exec("ALTER TABLE aggregator_user_positions ADD COLUMN employees_settings TEXT");
      }
      const needsPermissionsMigration = !columns.some((column) => column.name === "permissions");
      if (needsPermissionsMigration) {
        database.exec("ALTER TABLE aggregator_user_positions ADD COLUMN permissions TEXT");
      }
      if (!database.prepare("PRAGMA table_info(aggregator_users)").all().some((column) => column.name === "position_id")) {
        database.exec("ALTER TABLE aggregator_users ADD COLUMN position_id TEXT REFERENCES aggregator_user_positions(id)");
      }
      if (needsPermissionsMigration) {
        const positionRows = database.prepare("SELECT id FROM aggregator_user_positions").all();
        const usersByPosition = database.prepare("SELECT permissions FROM aggregator_users WHERE position_id = ? AND is_admin = 0");
        const setPosPermissions = database.prepare("UPDATE aggregator_user_positions SET permissions = ? WHERE id = ?");
        for (const posRow of positionRows) {
          const posId = posRow.id as string;
          const union = new Set<UserPermission>();
          for (const userRow of usersByPosition.all(posId)) {
            if (typeof userRow.permissions !== "string") continue;
            try {
              const parsed = JSON.parse(userRow.permissions);
              if (Array.isArray(parsed)) {
                for (const item of parsed) {
                  if (typeof item === "string" && userPermissions.includes(item as UserPermission)) {
                    union.add(item as UserPermission);
                  }
                }
              }
            } catch { /* Ignore malformed legacy permissions JSON during migration. */ }
          }
          const ordered = userPermissions.filter((perm) => union.has(perm));
          setPosPermissions.run(JSON.stringify(ordered), posId);
        }
      }
      database.exec(`CREATE INDEX IF NOT EXISTS aggregator_users_position_idx ON aggregator_users (position_id);
        COMMIT;`);
    } catch (error) { database.exec("ROLLBACK"); throw error; }
  }

  list(): UserPosition[] {
    return this.database.prepare("SELECT id, name, permissions, hide_article, hide_brand, all_open_repairs, can_change_repair_status, can_add_order_drafts, repair_settings, pricing_settings, money_settings, daily_reports_settings, employees_settings FROM aggregator_user_positions ORDER BY name_key").all()
      .map((row) => ({ id: row.id as string, name: row.name as string, hideArticle: row.hide_article === 1, hideBrand: row.hide_brand === 1,
        ...storedPositionPermissions(row.permissions),
        ...(row.all_open_repairs === 1 ? { showAllOpenRepairs: true } : {}),
        ...(row.can_change_repair_status === 1 ? { canChangeRepairStatus: true } : {}),
        ...(row.can_add_order_drafts === 1 ? { canAddOrderDrafts: true } : {}),
        ...storedRepairSettings(row.repair_settings),
        ...storedPricingSettings(row.pricing_settings),
        ...storedMoneySettings(row.money_settings),
        ...storedDailyReportsSettings(row.daily_reports_settings),
        ...storedEmployeesSettings(row.employees_settings) }));
  }

  requireExisting(id: string): void {
    if (!this.database.prepare("SELECT 1 FROM aggregator_user_positions WHERE id=?").get(id)) {
      throw new RequestBodyError(404, "Должность не найдена. Обновите список.");
    }
  }

  save(value: unknown, create: boolean): UserPosition {
    const { name: rawName, permissions: rawPermissions, hideArticle, hideBrand, showAllOpenRepairs, canChangeRepairStatus, canAddOrderDrafts, repairSettings, pricingSettings, moneySettings, dailyReportsSettings, employeesSettings, id: rawId } = positionPayload(value);
    const name = typeof rawName === "string" && !/[\u0000-\u001f\u007f-\u009f]/.test(rawName)
      ? rawName.trim().replace(/\s+/g, " ") : "";
    if (!name || name.length > 100) throw new RequestBodyError(400, "Укажите название должности длиной до 100 символов.");
    if (typeof hideArticle !== "boolean" || typeof hideBrand !== "boolean") {
      throw new RequestBodyError(400, "Укажите, какие поля скрывать в заказ-нарядах.");
    }
    if (showAllOpenRepairs !== undefined && typeof showAllOpenRepairs !== "boolean") {
      throw new RequestBodyError(400, "Укажите, показывать ли наряды всех ответственных.");
    }
    if (canChangeRepairStatus !== undefined && typeof canChangeRepairStatus !== "boolean") {
      throw new RequestBodyError(400, "Укажите, разрешена ли смена статуса заказ-наряда.");
    }
    if (canAddOrderDrafts !== undefined && typeof canAddOrderDrafts !== "boolean") {
      throw new RequestBodyError(400, "Укажите, разрешено ли добавление черновиков товаров и работ в заказы.");
    }
    const id = create ? randomBytes(16).toString("hex") : parsePositionId(rawId);
    const key = name.toLocaleLowerCase("ru-RU");
    const flags = [Number(hideArticle), Number(hideBrand)];
    const permissions = rawPermissions === undefined ? null : JSON.stringify(parsePositionPermissions(rawPermissions));
    const settings = repairSettings === undefined ? null : JSON.stringify(parseRepairSettings(repairSettings));
    const pricing = pricingSettings === undefined ? null : JSON.stringify(parsePricingSettings(pricingSettings));
    const money = moneySettings === undefined ? null : JSON.stringify(parseMoneySettings(moneySettings));
    const dailyReports = dailyReportsSettings === undefined ? null : JSON.stringify(parseDailyReportsSettings(dailyReportsSettings));
    const employees = employeesSettings === undefined ? null : JSON.stringify(parseEmployeesSettings(employeesSettings));
    const result = create
      ? this.database.prepare(`INSERT INTO aggregator_user_positions (id, name, name_key, permissions, hide_article, hide_brand, all_open_repairs, can_change_repair_status, can_add_order_drafts, repair_settings, pricing_settings, money_settings, daily_reports_settings, employees_settings)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(name_key) DO NOTHING RETURNING permissions, all_open_repairs, can_change_repair_status, can_add_order_drafts, repair_settings, pricing_settings, money_settings, daily_reports_settings, employees_settings`)
        .get(id, name, key, permissions, ...flags, Number(showAllOpenRepairs === true), Number(canChangeRepairStatus === true), Number(canAddOrderDrafts === true), settings, pricing, money, dailyReports, employees)
      : this.database.prepare(`UPDATE aggregator_user_positions SET name=?, name_key=?, permissions=COALESCE(?, permissions), hide_article=?, hide_brand=?,
          all_open_repairs=COALESCE(?, all_open_repairs), can_change_repair_status=COALESCE(?, can_change_repair_status),
          can_add_order_drafts=COALESCE(?, can_add_order_drafts),
          repair_settings=COALESCE(?, repair_settings),
          pricing_settings=COALESCE(?, pricing_settings),
          money_settings=COALESCE(?, money_settings),
          daily_reports_settings=COALESCE(?, daily_reports_settings),
          employees_settings=COALESCE(?, employees_settings)
          WHERE id=? AND NOT EXISTS (SELECT 1 FROM aggregator_user_positions WHERE name_key=? AND id<>?)
          RETURNING permissions, all_open_repairs, can_change_repair_status, can_add_order_drafts, repair_settings, pricing_settings, money_settings, daily_reports_settings, employees_settings`)
        .get(name, key, permissions, ...flags, showAllOpenRepairs === undefined ? null : Number(showAllOpenRepairs),
          canChangeRepairStatus === undefined ? null : Number(canChangeRepairStatus),
          canAddOrderDrafts === undefined ? null : Number(canAddOrderDrafts), settings, pricing, money, dailyReports, employees, id, key, id);
    if (!result) {
      if (!create) this.requireExisting(id);
      throw new RequestBodyError(409, "Должность с таким названием уже есть.");
    }
    return { id, name, hideArticle, hideBrand,
      ...storedPositionPermissions(result.permissions),
      ...(result.all_open_repairs === 1 ? { showAllOpenRepairs: true } : {}),
      ...(result.can_change_repair_status === 1 ? { canChangeRepairStatus: true } : {}),
      ...(result.can_add_order_drafts === 1 ? { canAddOrderDrafts: true } : {}),
      ...storedRepairSettings(result.repair_settings),
      ...storedPricingSettings(result.pricing_settings),
      ...storedMoneySettings(result.money_settings),
      ...storedDailyReportsSettings(result.daily_reports_settings),
      ...storedEmployeesSettings(result.employees_settings) };
  }

  delete(value: unknown): void {
    const id = parsePositionId(positionPayload(value).id);
    const result = this.database.prepare(`DELETE FROM aggregator_user_positions WHERE id=?
      AND NOT EXISTS (SELECT 1 FROM aggregator_users WHERE position_id=?)`).run(id, id);
    if (!result.changes) {
      this.requireExisting(id);
      throw new RequestBodyError(409, "Эта должность назначена сотрудникам. Сначала измените их должности.");
    }
  }
}
