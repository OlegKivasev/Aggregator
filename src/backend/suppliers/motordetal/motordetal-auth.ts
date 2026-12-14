import { existsSync, rmSync } from "node:fs";
import { createBoundedAbortSignal } from "../../abort.ts";
import { getStateFilePath, motorDetalConfig, supplierCredentialsEncryptionKey, supplierMaxResponseBytes } from "../../config.ts";
import { readProtectedJsonStateFile, writeProtectedJsonStateFileAtomic } from "../../session/encrypted-state-file.ts";
import type { MotorDetalCredentials } from "../../types.ts";
import { SupplierAuthError, SupplierIntegrationError } from "../errors.ts";
import { readBoundedJsonResponse } from "../fetch-json.ts";

interface MotorDetalToken {
  token?: string;
  info?: string | null;
}

interface MotorDetalAuthData {
  access?: MotorDetalToken;
  refresh?: MotorDetalToken;
}

interface MotorDetalApiEnvelope<T> {
  success?: boolean;
  message?: string;
  errors?: unknown;
  data?: T;
}

export interface MotorDetalTokenState {
  accessToken: string;
  refreshToken: string;
}

export interface MotorDetalAuthCheckResult {
  authorized: boolean;
  details: string;
}

export const motorDetalBaseUrl = motorDetalConfig.baseUrl;
export const motorDetalApiUrl = new URL("/api/v1/", motorDetalBaseUrl).toString();
const motorDetalUserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const motorDetalTokenStatePath = getStateFilePath("motordetal-token-state.json");
let tokenStateGeneration = 0;

interface ActiveTokenRecovery {
  generation: number;
  mode: "refresh" | "signin";
  promise: Promise<{ state: MotorDetalTokenState; usedSignIn: boolean }>;
}

let activeTokenRecovery: ActiveTokenRecovery | null = null;
let motorDetalFetchImpl: typeof fetch = fetch;

export function getMotorDetalTokenStateGeneration(): number {
  return tokenStateGeneration;
}

export function setMotorDetalFetchForTest(implementation: typeof fetch | null): void {
  motorDetalFetchImpl = implementation ?? fetch;
}

function apiUrl(path: string): string {
  return new URL(path.replace(/^\//, ""), motorDetalApiUrl).toString();
}

function waitForAbortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) {
    return promise;
  }
  if (signal.aborted) {
    return Promise.reject(signal.reason);
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

async function requestMotorDetal<T>(
  input: string | URL,
  init: RequestInit,
  signal?: AbortSignal,
): Promise<{ status: number; ok: boolean; payload: MotorDetalApiEnvelope<T> }> {
  const parentSignal = signal ?? new AbortController().signal;
  const requestSignal = createBoundedAbortSignal(parentSignal, motorDetalConfig.requestTimeoutMs, "MotorDetal API request timed out");
  try {
    let response: Response;
    try {
      response = await motorDetalFetchImpl(input, {
        ...init,
        headers: {
          Accept: "application/json",
          "User-Agent": motorDetalUserAgent,
          ...init.headers,
        },
        signal: requestSignal.signal,
        redirect: "error",
      });
    } catch (error) {
      if (requestSignal.signal.aborted) {
        throw requestSignal.signal.reason;
      }
      throw new SupplierIntegrationError("MotorDetal API request failed", { cause: error });
    }
    if (response.status === 401 || response.status === 403) {
      return { status: response.status, ok: false, payload: {} };
    }
    const payload = await readBoundedJsonResponse(response, supplierMaxResponseBytes, "MotorDetal API") as MotorDetalApiEnvelope<T>;
    return { status: response.status, ok: response.ok, payload };
  } finally {
    requestSignal.dispose();
  }
}

function formatApiError(payload: MotorDetalApiEnvelope<unknown>, fallback: string): string {
  if (payload.message?.trim()) {
    return payload.message.trim();
  }

  if (Array.isArray(payload.errors)) {
    const errors = payload.errors.map(String).filter(Boolean).join("; ");
    if (errors) {
      return errors;
    }
  }

  return fallback;
}

function isMotorDetalAuthorizationFailure(payload: MotorDetalApiEnvelope<unknown>): boolean {
  const details = [
    payload.message,
    ...(Array.isArray(payload.errors) ? payload.errors.map(String) : []),
  ].filter((value): value is string => typeof value === "string").join(" ");
  return /authoriz|unauthor|forbidden|session|token|доступ|авторизац|сесси|токен/i.test(details);
}

function isMotorDetalAuthFailureResponse<T>(
  response: { status: number; ok: boolean; payload: MotorDetalApiEnvelope<T> },
): boolean {
  return (
    response.status === 401 ||
    response.status === 403 ||
    (response.ok && response.payload.success === false && isMotorDetalAuthorizationFailure(response.payload))
  );
}

function readEnvelope<T>(
  response: { status: number; ok: boolean; payload: MotorDetalApiEnvelope<T> },
  failedEnvelopeMeansAuthorization = false,
): MotorDetalApiEnvelope<T> {
  if (
    response.ok &&
    response.payload.success === false &&
    (failedEnvelopeMeansAuthorization || isMotorDetalAuthorizationFailure(response.payload))
  ) {
    throw new SupplierAuthError("MotorDetal session has expired");
  }
  if (!response.ok || response.payload.success === false) {
    throw new SupplierIntegrationError(formatApiError(response.payload, `MotorDetal API returned HTTP ${response.status}`));
  }

  return response.payload;
}

function tokenStateFromAuth(data: MotorDetalAuthData | undefined): MotorDetalTokenState {
  const accessToken = data?.access?.token;
  const refreshToken = data?.refresh?.token;

  if (!accessToken || !refreshToken) {
    throw new SupplierIntegrationError("MotorDetal authorization did not return access and refresh tokens");
  }

  return { accessToken, refreshToken };
}

const motorDetalStateAad = "autoservice-aggregator:motordetal-tokens:v1";

function saveMotorDetalTokenState(state: MotorDetalTokenState, expectedGeneration: number): void {
  writeProtectedJsonStateFileAtomic(
    motorDetalTokenStatePath,
    state,
    supplierCredentialsEncryptionKey,
    motorDetalStateAad,
    () => tokenStateGeneration === expectedGeneration,
  );
}

function parseAccessTokenExpiryMs(token: string): number | null {
  const parts = token.split(".");
  if (parts.length !== 3) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf-8")) as { exp?: unknown };
    return typeof payload.exp === "number" && Number.isFinite(payload.exp) ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

function isAccessTokenFresh(token: string): boolean {
  const expiryMs = parseAccessTokenExpiryMs(token);
  // If the token is opaque or lacks an exp claim, try using it instead of forcing refresh on every call.
  return expiryMs === null || expiryMs > Date.now() + 60_000;
}

export function hasMotorDetalTokenState(): boolean {
  return existsSync(motorDetalTokenStatePath);
}

export function loadMotorDetalTokenState(): MotorDetalTokenState | null {
  if (!hasMotorDetalTokenState()) {
    return null;
  }

  const state = readProtectedJsonStateFile<Partial<MotorDetalTokenState>>(
    motorDetalTokenStatePath,
    supplierCredentialsEncryptionKey,
    motorDetalStateAad,
  );
  return state?.accessToken && state?.refreshToken
    ? { accessToken: state.accessToken, refreshToken: state.refreshToken }
    : null;
}

export function clearMotorDetalTokenState(): void {
  tokenStateGeneration += 1;
  activeTokenRecovery = null;
  if (hasMotorDetalTokenState()) {
    rmSync(motorDetalTokenStatePath, { force: true });
  }
}

async function signInMotorDetal(
  credentials: MotorDetalCredentials,
  expectedGeneration: number,
  signal?: AbortSignal,
): Promise<MotorDetalTokenState> {
  const response = await requestMotorDetal<MotorDetalAuthData>(apiUrl("sign-in/"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      login: credentials.login.trim().toLowerCase(),
      password: credentials.password,
      remember: true,
    }),
  }, signal);
  if (response.status === 401 || response.status === 403) {
    throw new SupplierAuthError("MotorDetal rejected login or password");
  }
  const payload = response.payload;
  if (!response.ok) {
    throw new SupplierIntegrationError(formatApiError(payload, `MotorDetal API returned HTTP ${response.status}`));
  }
  if (payload.success === false) {
    throw new SupplierAuthError("MotorDetal rejected login or password");
  }
  const state = tokenStateFromAuth(payload.data);
  const initialization = await requestMotorDetal<unknown>(apiUrl("init"), {
    headers: { Authorization: `Bearer ${state.accessToken}` },
  }, signal);
  if (initialization.status === 401 || initialization.status === 403) {
    throw new SupplierAuthError("MotorDetal rejected the authorized session");
  }
  readEnvelope(initialization);
  signal?.throwIfAborted();
  saveMotorDetalTokenState(state, expectedGeneration);
  return state;
}

async function refreshMotorDetalToken(
  state: MotorDetalTokenState,
  expectedGeneration: number,
  signal?: AbortSignal,
): Promise<MotorDetalTokenState> {
  const response = await requestMotorDetal<MotorDetalAuthData>(apiUrl("refresh/"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: state.refreshToken, info: "refresh" }),
  }, signal);
  if (response.status === 400 || response.status === 401 || response.status === 403 || response.status === 422) {
    throw new SupplierAuthError("MotorDetal session has expired");
  }
  const payload = readEnvelope(response, true);
  const refreshed = tokenStateFromAuth(payload.data);
  signal?.throwIfAborted();
  saveMotorDetalTokenState(refreshed, expectedGeneration);
  return refreshed;
}

async function recoverMotorDetalSession(
  failedAccessToken: string | null,
  credentials: MotorDetalCredentials | null | undefined,
  mode: "refresh" | "signin",
  signal?: AbortSignal,
): Promise<{ state: MotorDetalTokenState; usedSignIn: boolean }> {
  const expectedGeneration = tokenStateGeneration;

  // If another concurrent request already saved a newer fresh token, reuse it with 0 extra HTTP calls.
  if (mode === "refresh") {
    const current = loadMotorDetalTokenState();
    if (current && current.accessToken !== failedAccessToken && isAccessTokenFresh(current.accessToken)) {
      return { state: current, usedSignIn: false };
    }
  }

  if (
    activeTokenRecovery &&
    activeTokenRecovery.generation === expectedGeneration &&
    (activeTokenRecovery.mode === "signin" || mode === "refresh")
  ) {
    return waitForAbortable(activeTokenRecovery.promise, signal);
  }

  const recoveryController = new AbortController();
  const recoveryPromise = (async (): Promise<{ state: MotorDetalTokenState; usedSignIn: boolean }> => {
    if (mode === "refresh") {
      const current = loadMotorDetalTokenState();
      if (current?.refreshToken) {
        try {
          const refreshed = await refreshMotorDetalToken(current, expectedGeneration, recoveryController.signal);
          return { state: refreshed, usedSignIn: false };
        } catch (error) {
          if (!(error instanceof SupplierAuthError) || !credentials) {
            throw error;
          }
          // Refresh token expired or was rotated externally — fall back to full sign-in with saved credentials.
        }
      }
    }

    if (!credentials) {
      throw new SupplierAuthError(
        loadMotorDetalTokenState() ? "MotorDetal session has expired" : "MotorDetal session is not configured",
      );
    }

    const signedIn = await signInMotorDetal(credentials, expectedGeneration, recoveryController.signal);
    return { state: signedIn, usedSignIn: true };
  })();

  const entry: ActiveTokenRecovery = {
    generation: expectedGeneration,
    mode,
    promise: recoveryPromise,
  };
  activeTokenRecovery = entry;
  // Prevent unhandled rejection if every waiting caller aborts before the shared recovery settles.
  recoveryPromise.catch(() => undefined).finally(() => {
    if (activeTokenRecovery === entry) {
      activeTokenRecovery = null;
    }
  });

  return waitForAbortable(recoveryPromise, signal);
}

export async function getMotorDetalAccessToken(
  forceRefresh = false,
  signal?: AbortSignal,
  credentials?: MotorDetalCredentials | null,
): Promise<string> {
  const state = loadMotorDetalTokenState();

  if (!state) {
    if (!credentials) {
      throw new SupplierAuthError("MotorDetal session is not configured");
    }
    return (await recoverMotorDetalSession(null, credentials, "signin", signal)).state.accessToken;
  }

  if (!forceRefresh && isAccessTokenFresh(state.accessToken)) {
    return state.accessToken;
  }

  return (await recoverMotorDetalSession(state.accessToken, credentials, "refresh", signal)).state.accessToken;
}

export async function motorDetalApiRequest<T>(
  path: string,
  searchParams?: URLSearchParams,
  signal?: AbortSignal,
  credentials?: MotorDetalCredentials | null,
): Promise<T> {
  const url = new URL(path.replace(/^\//, ""), motorDetalApiUrl);
  if (searchParams) {
    url.search = searchParams.toString();
  }

  const request = async (token: string) => requestMotorDetal<T>(url, {
    headers: { Authorization: `Bearer ${token}` },
  }, signal);

  let usedToken = await getMotorDetalAccessToken(false, signal, credentials);
  let response = await request(usedToken);

  if (isMotorDetalAuthFailureResponse(response)) {
    const recovered = await recoverMotorDetalSession(usedToken, credentials, "refresh", signal);
    usedToken = recovered.state.accessToken;
    response = await request(usedToken);

    if (isMotorDetalAuthFailureResponse(response) && credentials && !recovered.usedSignIn) {
      const signedIn = await recoverMotorDetalSession(usedToken, credentials, "signin", signal);
      usedToken = signedIn.state.accessToken;
      response = await request(usedToken);
    }
  }

  if (isMotorDetalAuthFailureResponse(response)) {
    throw new SupplierAuthError("MotorDetal session has expired");
  }

  const payload = readEnvelope(response);
  if (payload.data === undefined) {
    throw new SupplierIntegrationError("MotorDetal API returned an empty response");
  }

  return payload.data;
}

export async function verifyMotorDetalCredentials(
  credentials: MotorDetalCredentials,
  signal?: AbortSignal,
): Promise<MotorDetalAuthCheckResult> {
  tokenStateGeneration += 1;
  activeTokenRecovery = null;
  const expectedGeneration = tokenStateGeneration;
  try {
    await signInMotorDetal(credentials, expectedGeneration, signal);
    return {
      authorized: true,
      details: "MotorDetal account login was verified successfully",
    };
  } catch (error) {
    if (error instanceof SupplierAuthError) {
      return {
        authorized: false,
        details: "MotorDetal rejected login or password",
      };
    }
    throw error;
  }
}
