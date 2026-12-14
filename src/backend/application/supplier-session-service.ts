import { createBoundedAbortSignal } from "../abort.ts";
import { supplierAuthorizationTimeoutMs } from "../config.ts";
import type { SupplierCredentialRepository, StoredSupplierCredentials } from "../session/encrypted-credential-store.ts";
import type { SupplierMonitoringRepository } from "../session/supplier-monitoring-store.ts";
import type { SupplierSessionManager } from "../session/session-manager.ts";
import type { SupplierAdapter } from "../suppliers/supplier-adapter.ts";
import {
  SupplierAuthError,
  SupplierSessionInvalidatedError,
  SupplierTimeoutError,
} from "../suppliers/errors.ts";
import type {
  ArmtekCredentials,
  AutopiterCredentials,
  ForumAutoCredentials,
  MladovCredentials,
  MotorDetalCredentials,
  PartKomCredentials,
  RosskoApiCredentials,
  StpartsCredentials,
  SupplierId,
  SupplierSessionValidationResult,
} from "../types.ts";
import { selectSupplierAdapters } from "./search-application-service.ts";

interface CredentialCheckResult {
  authorized: boolean;
  failure?: "authorization" | "integration";
}

const rosskoApiKey1StoragePrefix = "rossko-api-k1:";

export function encodeRosskoApiCredentials(credentials: RosskoApiCredentials): StoredSupplierCredentials {
  return {
    login: `${rosskoApiKey1StoragePrefix}${credentials.key1}`,
    password: credentials.key2,
  };
}

export function decodeRosskoApiCredentials(credentials: StoredSupplierCredentials | null): RosskoApiCredentials | null {
  if (!credentials?.login.startsWith(rosskoApiKey1StoragePrefix)) {
    return null;
  }
  const key1 = credentials.login.slice(rosskoApiKey1StoragePrefix.length).trim();
  const key2 = credentials.password.trim();
  return key1 && key2 ? { key1, key2 } : null;
}

export interface SupplierSessionOperations {
  verifyRosskoApiCredentials(credentials: RosskoApiCredentials, signal: AbortSignal): Promise<void>;
  verifyArmtekCredentials(credentials: ArmtekCredentials, signal: AbortSignal): Promise<string>;
  verifyPartKomApiCredentials(credentials: PartKomCredentials, signal: AbortSignal): Promise<void>;
  verifyStpartsApiCredentials(credentials: StpartsCredentials, signal: AbortSignal): Promise<void>;
  verifyAutopiterCredentials(credentials: AutopiterCredentials, signal: AbortSignal): Promise<string>;
  verifyForumAutoCredentials(credentials: ForumAutoCredentials, signal: AbortSignal): Promise<void>;
  verifyMotorDetalCredentials(credentials: MotorDetalCredentials, signal: AbortSignal): Promise<CredentialCheckResult>;
  verifyMladovCredentials(credentials: MladovCredentials, signal: AbortSignal): Promise<CredentialCheckResult>;
  clearRosskoApiState(): void;
  clearArmtekApiAccountState(): void;
  clearMotorDetalTokenState(): void;
  clearMladovStorageState(): void;
}

export class SupplierSessionService {
  private readonly adapters: SupplierAdapter[];
  private readonly sessionManager: SupplierSessionManager;
  private readonly operations: SupplierSessionOperations;
  private readonly credentialRepository: SupplierCredentialRepository | null;
  private readonly monitoringRepository: SupplierMonitoringRepository | null;

  constructor(
    adapters: SupplierAdapter[],
    sessionManager: SupplierSessionManager,
    operations: SupplierSessionOperations,
    credentialRepository: SupplierCredentialRepository | null = null,
    monitoringRepository: SupplierMonitoringRepository | null = null,
  ) {
    this.adapters = adapters;
    this.sessionManager = sessionManager;
    this.operations = operations;
    this.credentialRepository = credentialRepository;
    this.monitoringRepository = monitoringRepository;
  }

  private persistMonitoring(supplier: SupplierId, monitored: boolean, authLost: boolean): void {
    this.monitoringRepository?.set(supplier, { monitored, authLost });
  }

  private completeAuthorization(supplier: SupplierId, details: string) {
    const session = this.sessionManager.markAuthorized(supplier, details, true);
    this.persistMonitoring(supplier, true, false);
    return session;
  }

  private completeManualLogout(supplier: SupplierId) {
    const session = this.sessionManager.markUnauthorized(supplier, undefined, { monitored: false, authLost: false });
    this.persistMonitoring(supplier, false, false);
    return session;
  }

  setSupplierMonitoring(supplier: SupplierId, monitored: boolean) {
    const session = this.sessionManager.setMonitoring(supplier, monitored);
    this.persistMonitoring(supplier, Boolean(session.monitored), Boolean(session.authLost));
    return session;
  }

  private rememberCredentials(supplier: SupplierId, credentials: StoredSupplierCredentials): void {
    const previous = this.credentialRepository?.get(supplier);
    const keepOrder = supplier === "rossko" && previous?.login === credentials.login.trim() && previous.password === credentials.password;
    this.credentialRepository?.set(supplier, { login: credentials.login.trim(), password: credentials.password,
      ...(keepOrder && previous.rosskoOrder ? { rosskoOrder: previous.rosskoOrder } : {}) });
  }

  private forgetCredentials(supplier: SupplierId): void {
    this.credentialRepository?.delete(supplier);
  }

  listSupplierSessions() {
    return this.sessionManager.getAllSessions();
  }

  private rejectAuthorization(supplier: SupplierId, details: string, publicMessage?: string): never {
    const current = this.sessionManager.getSession(supplier);
    if (current.authorized) {
      this.sessionManager.markChecked(supplier, details);
    } else {
      this.sessionManager.markUnauthorized(supplier, details, {
        monitored: Boolean(current.monitored),
        authLost: Boolean(current.authLost),
      });
    }
    throw new SupplierAuthError(details, publicMessage ? { publicMessage } : undefined);
  }

  private async runAuthorization<T>(
    signal: AbortSignal,
    supplier: SupplierId,
    supplierName: string,
    authorize: (signal: AbortSignal, establishSession: () => void) => Promise<T>,
  ): Promise<T> {
    const operation = this.sessionManager.beginExclusiveOperation(supplier, signal);
    const boundedSignal = createBoundedAbortSignal(
      operation.signal,
      supplierAuthorizationTimeoutMs,
      `${supplierName} authorization timed out`,
    );
    try {
      let sessionEstablished = false;
      const establishSession = () => {
        if (!sessionEstablished) {
          operation.supersedeOthers();
          sessionEstablished = true;
        }
      };
      const result = await authorize(boundedSignal.signal, establishSession);
      if (!operation.isCurrent()) {
        throw new SupplierSessionInvalidatedError();
      }
      return result;
    } finally {
      boundedSignal.dispose();
      operation.dispose();
    }
  }

  async authorizeRossko(credentials: RosskoApiCredentials, signal: AbortSignal) {
    return this.runAuthorization(signal, "rossko", "Rossko", async (authorizationSignal, establishSession) => {
      try {
        await this.operations.verifyRosskoApiCredentials(credentials, authorizationSignal);
      } catch (error) {
        authorizationSignal.throwIfAborted();
        if (error instanceof SupplierAuthError) {
          return this.rejectAuthorization("rossko", "Rossko API отклонил K1 или K2");
        }
        throw error;
      }
      authorizationSignal.throwIfAborted();
      establishSession();
      this.rememberCredentials("rossko", encodeRosskoApiCredentials(credentials));
      this.sessionManager.setRosskoApiCredentials(credentials);
      return this.completeAuthorization("rossko", "Ключи Rossko API успешно проверены");
    });
  }

  logoutRossko() {
    this.sessionManager.invalidateOperations("rossko");
    this.sessionManager.clearRosskoApiCredentials();
    this.operations.clearRosskoApiState();
    this.forgetCredentials("rossko");
    return this.completeManualLogout("rossko");
  }

  async authorizeArmtek(credentials: ArmtekCredentials, signal: AbortSignal) {
    return this.runAuthorization(signal, "armtek", "Armtek", async (authorizationSignal, establishSession) => {
      let details: string;
      try {
        details = await this.operations.verifyArmtekCredentials(credentials, authorizationSignal);
      } catch (error) {
        authorizationSignal.throwIfAborted();
        if (error instanceof SupplierAuthError) {
          const message = error.publicMessage ?? "Armtek отклонил логин или пароль";
          return this.rejectAuthorization("armtek", message, message);
        }
        throw error;
      }
      authorizationSignal.throwIfAborted();
      establishSession();
      this.rememberCredentials("armtek", credentials);
      this.sessionManager.setArmtekCredentials(credentials);
      return this.completeAuthorization("armtek", details);
    });
  }

  logoutArmtek() {
    this.sessionManager.invalidateOperations("armtek");
    this.sessionManager.clearArmtekCredentials();
    this.operations.clearArmtekApiAccountState();
    this.forgetCredentials("armtek");
    return this.completeManualLogout("armtek");
  }

  async authorizePartKom(credentials: PartKomCredentials, signal: AbortSignal) {
    return this.runAuthorization(signal, "part-kom", "PartKOM", async (authorizationSignal, establishSession) => {
      try {
        await this.operations.verifyPartKomApiCredentials(credentials, authorizationSignal);
      } catch (error) {
        authorizationSignal.throwIfAborted();
        if (error instanceof SupplierAuthError) {
          return this.rejectAuthorization("part-kom", "PartKOM API rejected the login or password");
        }
        throw error;
      }
      authorizationSignal.throwIfAborted();
      establishSession();
      this.rememberCredentials("part-kom", credentials);
      this.sessionManager.setPartKomCredentials(credentials);
      return this.completeAuthorization("part-kom", "PartKOM API credentials were verified successfully");
    });
  }

  logoutPartKom() {
    this.sessionManager.invalidateOperations("part-kom");
    this.sessionManager.clearPartKomCredentials();
    this.forgetCredentials("part-kom");
    return this.completeManualLogout("part-kom");
  }

  async authorizeStparts(credentials: StpartsCredentials, signal: AbortSignal) {
    return this.runAuthorization(signal, "stparts", "STParts", async (authorizationSignal, establishSession) => {
      try {
        await this.operations.verifyStpartsApiCredentials(credentials, authorizationSignal);
      } catch (error) {
        authorizationSignal.throwIfAborted();
        if (error instanceof SupplierAuthError) {
          return this.rejectAuthorization("stparts", "STParts API rejected the login or password");
        }
        throw error;
      }
      authorizationSignal.throwIfAborted();
      establishSession();
      this.rememberCredentials("stparts", credentials);
      this.sessionManager.setStpartsCredentials(credentials);
      return this.completeAuthorization("stparts", "STParts API credentials were verified successfully");
    });
  }

  logoutStparts() {
    this.sessionManager.invalidateOperations("stparts");
    this.sessionManager.clearStpartsCredentials();
    this.forgetCredentials("stparts");
    return this.completeManualLogout("stparts");
  }

  async authorizeForumAuto(credentials: ForumAutoCredentials, signal: AbortSignal) {
    return this.runAuthorization(signal, "forum-auto", "Forum-Auto", async (authorizationSignal, establishSession) => {
      try {
        await this.operations.verifyForumAutoCredentials(credentials, authorizationSignal);
      } catch (error) {
        authorizationSignal.throwIfAborted();
        if (error instanceof SupplierAuthError) {
          return this.rejectAuthorization("forum-auto", "Forum-Auto API отклонил логин или пароль");
        }
        throw error;
      }
      authorizationSignal.throwIfAborted();
      establishSession();
      this.rememberCredentials("forum-auto", credentials);
      this.sessionManager.setForumAutoCredentials(credentials);
      return this.completeAuthorization("forum-auto", "Forum-Auto API credentials were verified successfully");
    });
  }

  logoutForumAuto() {
    this.sessionManager.invalidateOperations("forum-auto");
    this.sessionManager.clearForumAutoCredentials();
    this.forgetCredentials("forum-auto");
    return this.completeManualLogout("forum-auto");
  }

  async authorizeAutopiter(credentials: AutopiterCredentials, signal: AbortSignal) {
    return this.runAuthorization(signal, "autopiter", "Автопитер", async (authorizationSignal, establishSession) => {
      let cookie: string;
      try {
        cookie = await this.operations.verifyAutopiterCredentials(credentials, authorizationSignal);
      } catch (error) {
        authorizationSignal.throwIfAborted();
        if (error instanceof SupplierAuthError) {
          return this.rejectAuthorization("autopiter", "Автопитер отклонил номер клиента или пароль");
        }
        throw error;
      }
      authorizationSignal.throwIfAborted();
      establishSession();
      this.rememberCredentials("autopiter", credentials);
      this.sessionManager.setAutopiterCredentials(credentials, cookie);
      return this.completeAuthorization("autopiter", "Данные доступа к Автопитеру успешно проверены");
    });
  }

  logoutAutopiter() {
    this.sessionManager.invalidateOperations("autopiter");
    this.sessionManager.clearAutopiterCredentials();
    this.forgetCredentials("autopiter");
    return this.completeManualLogout("autopiter");
  }

  async authorizeMotorDetal(credentials: MotorDetalCredentials, signal: AbortSignal) {
    return this.runAuthorization(signal, "motordetal", "MotorDetal", async (authorizationSignal, establishSession) => {
      const result = await this.operations.verifyMotorDetalCredentials(credentials, authorizationSignal);
      authorizationSignal.throwIfAborted();
      if (!result.authorized) {
        return this.rejectAuthorization("motordetal", "MotorDetal rejected the login or password");
      }
      establishSession();
      this.rememberCredentials("motordetal", credentials);
      this.sessionManager.setMotorDetalCredentials(credentials);
      return this.completeAuthorization("motordetal", "MotorDetal account login was verified successfully");
    });
  }

  logoutMotorDetal() {
    this.sessionManager.invalidateOperations("motordetal");
    this.sessionManager.clearMotorDetalCredentials();
    this.operations.clearMotorDetalTokenState();
    this.forgetCredentials("motordetal");
    return this.completeManualLogout("motordetal");
  }

  async authorizeMladov(credentials: MladovCredentials, signal: AbortSignal) {
    return this.runAuthorization(signal, "mladov", "Mladov", async (authorizationSignal, establishSession) => {
      const result = await this.operations.verifyMladovCredentials(credentials, authorizationSignal);
      authorizationSignal.throwIfAborted();
      if (!result.authorized) {
        return this.rejectAuthorization("mladov", "Механик Ладов отклонил логин или пароль");
      }
      establishSession();
      this.rememberCredentials("mladov", credentials);
      this.sessionManager.setMladovCredentials(credentials);
      return this.completeAuthorization("mladov", "Авторизация Механик Ладов успешно проверена");
    });
  }

  logoutMladov() {
    this.sessionManager.invalidateOperations("mladov");
    this.sessionManager.clearMladovCredentials();
    this.operations.clearMladovStorageState();
    this.forgetCredentials("mladov");
    return this.completeManualLogout("mladov");
  }

  disconnectSupplier(supplier: SupplierId): void {
    const previous = this.sessionManager.getSession(supplier);
    const wasMonitored = Boolean(previous.monitored ?? previous.authorized);
    const logoutBySupplier: Record<SupplierId, () => unknown> = {
      rossko: () => this.logoutRossko(),
      armtek: () => this.logoutArmtek(),
      "part-kom": () => this.logoutPartKom(),
      stparts: () => this.logoutStparts(),
      "forum-auto": () => this.logoutForumAuto(),
      autopiter: () => this.logoutAutopiter(),
      motordetal: () => this.logoutMotorDetal(),
      mladov: () => this.logoutMladov(),
    };
    logoutBySupplier[supplier]();
    if (wasMonitored) {
      this.sessionManager.markUnauthorized(supplier, previous.details, { monitored: true, authLost: true });
      this.persistMonitoring(supplier, true, true);
    }
  }

  private async validateSupplierSessionOnce(
    adapter: SupplierAdapter,
    signal: AbortSignal,
  ): Promise<{ result: SupplierSessionValidationResult; canReauthorize: boolean }> {
    const operation = this.sessionManager.beginOperation(adapter.id, signal);
    if (operation.signal.aborted) {
      operation.dispose();
      return { result: { supplier: adapter.id, status: "expired" }, canReauthorize: false };
    }
    const controller = new AbortController();
    const forwardAbort = () => controller.abort(operation.signal.reason);
    operation.signal.addEventListener("abort", forwardAbort, { once: true });
    const timeoutId = setTimeout(
      () => controller.abort(new SupplierTimeoutError(`Validation timed out after ${adapter.timeoutMs}ms`)),
      adapter.timeoutMs,
    );

    try {
      const session = await adapter.ensureSession(this.sessionManager);
      if (!session.authorized) {
        throw new SupplierAuthError();
      }
      await adapter.validateSession({ signal: controller.signal, timeoutMs: adapter.timeoutMs }, this.sessionManager);
      if (!operation.isCurrent() || controller.signal.aborted) {
        throw controller.signal.reason ?? new SupplierSessionInvalidatedError();
      }
      this.sessionManager.markChecked(adapter.id);
      return { result: { supplier: adapter.id, status: "connected" }, canReauthorize: false };
    } catch (error) {
      if (error instanceof SupplierAuthError) {
        return { result: { supplier: adapter.id, status: "expired" }, canReauthorize: true };
      }
      if (signal.aborted) {
        throw signal.reason;
      }
      if (error instanceof SupplierSessionInvalidatedError || operation.signal.reason instanceof SupplierSessionInvalidatedError) {
        return { result: { supplier: adapter.id, status: "expired" }, canReauthorize: false };
      }
      return { result: { supplier: adapter.id, status: "error" }, canReauthorize: false };
    } finally {
      clearTimeout(timeoutId);
      operation.signal.removeEventListener("abort", forwardAbort);
      operation.dispose();
    }
  }

  private credentialsForAutomaticLogin(supplier: SupplierId): StoredSupplierCredentials | null {
    const stored = this.credentialRepository?.get(supplier);
    if (stored) {
      if (supplier === "rossko" && !decodeRosskoApiCredentials(stored)) {
        return null;
      }
      return stored;
    }
    switch (supplier) {
      case "armtek": return this.sessionManager.getArmtekCredentials();
      case "part-kom": return this.sessionManager.getPartKomCredentials();
      case "stparts": return this.sessionManager.getStpartsCredentials();
      case "forum-auto": return this.sessionManager.getForumAutoCredentials();
      case "autopiter": return this.sessionManager.getAutopiterCredentials();
      case "motordetal": return this.sessionManager.getMotorDetalCredentials();
      case "mladov": return this.sessionManager.getMladovCredentials();
      case "rossko": return null;
    }
  }

  private authorizeAutomatically(supplier: SupplierId, credentials: StoredSupplierCredentials, signal: AbortSignal) {
    switch (supplier) {
      case "rossko": {
        const rosskoCredentials = decodeRosskoApiCredentials(credentials);
        if (!rosskoCredentials) {
          throw new SupplierAuthError("Stored Rossko credentials are not API keys");
        }
        return this.authorizeRossko(rosskoCredentials, signal);
      }
      case "armtek": return this.authorizeArmtek(credentials, signal);
      case "part-kom": return this.authorizePartKom(credentials, signal);
      case "stparts": return this.authorizeStparts(credentials, signal);
      case "forum-auto": return this.authorizeForumAuto(credentials, signal);
      case "autopiter": return this.authorizeAutopiter(credentials, signal);
      case "motordetal": return this.authorizeMotorDetal(credentials, signal);
      case "mladov": return this.authorizeMladov(credentials, signal);
    }
  }

  private async validateSupplierSession(adapter: SupplierAdapter, signal: AbortSignal): Promise<SupplierSessionValidationResult> {
    const validation = await this.validateSupplierSessionOnce(adapter, signal);
    if (!validation.canReauthorize) {
      return validation.result;
    }

    const credentials = this.credentialsForAutomaticLogin(adapter.id);
    if (!credentials) {
      this.disconnectSupplier(adapter.id);
      return validation.result;
    }

    try {
      await this.authorizeAutomatically(adapter.id, credentials, signal);
      return { supplier: adapter.id, status: "connected" };
    } catch (error) {
      if (signal.aborted) {
        throw signal.reason;
      }
      if (error instanceof SupplierAuthError) {
        this.disconnectSupplier(adapter.id);
        return { supplier: adapter.id, status: "expired" };
      }
      if (error instanceof SupplierSessionInvalidatedError) {
        return { supplier: adapter.id, status: "expired" };
      }
      return { supplier: adapter.id, status: "error" };
    }
  }

  async validateSupplierSessions(
    article: string,
    suppliers: SupplierId[],
    signal: AbortSignal,
  ): Promise<{ results: SupplierSessionValidationResult[]; sessions: ReturnType<SupplierSessionService["listSupplierSessions"]> }> {
    const adapters = selectSupplierAdapters(this.adapters, suppliers);
    void article;
    const results = await Promise.all(adapters.map((adapter) => this.validateSupplierSession(adapter, signal)));
    return { results, sessions: this.listSupplierSessions() };
  }
}
