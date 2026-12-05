import { SearchApplicationService } from "./application/search-application-service.ts";
import { decodeRosskoApiCredentials, SupplierSessionService } from "./application/supplier-session-service.ts";
import { ApplicabilityApplicationService } from "./applicability/applicability-application-service.ts";
import { RealOrderApplicationService } from "./application/real-order-application-service.ts";
import { EncryptedApplicabilityApiKeyStore } from "./applicability/encrypted-api-key-store.ts";
import { PartsApiApplicabilityClient } from "./applicability/partsapi-client.ts";
import { EncryptedPartsApiProxyStore } from "./applicability/encrypted-proxy-store.ts";
import { PartsApiRoutingClient } from "./applicability/partsapi-routing-client.ts";
import type { PartsApiProxyConfig } from "./applicability/partsapi-proxy-config.ts";
import { SqliteApplicabilityCacheRepository } from "./applicability/sqlite-applicability-cache-repository.ts";
import type { ApplicabilitySavedArticlesQuery, ApplicabilitySearchRequest } from "./applicability/types.ts";
import { getArmtekApiConfig, getGarageDatabasePath, getStateFilePath, getStpartsApiConfig, supplierCredentialsEncryptionKey } from "./config.ts";
import { EncryptedSupplierCredentialStore } from "./session/encrypted-credential-store.ts";
import { FileSupplierMonitoringStore } from "./session/supplier-monitoring-store.ts";
import { SupplierSessionManager } from "./session/session-manager.ts";
import { clearArmtekApiAccountState } from "./suppliers/armtek/armtek-api-account-state.ts";
import { ArmtekApiAdapter, verifyArmtekCredentials } from "./suppliers/armtek/armtek-api-adapter.ts";
import { AutopiterApiAdapter, verifyAutopiterCredentials } from "./suppliers/autopiter/autopiter-api-adapter.ts";
import { ForumAutoApiAdapter, verifyForumAutoCredentials } from "./suppliers/forum-auto/forum-auto-api-adapter.ts";
import { MladovWebAdapter } from "./suppliers/mladov/mladov-web-adapter.ts";
import {
  clearMladovStorageState,
  closeMladovBrowser,
  hasMladovStorageState,
  verifyMladovCredentials,
} from "./suppliers/mladov/mladov-site-auth.ts";
import { MotorDetalApiAdapter } from "./suppliers/motordetal/motordetal-api-adapter.ts";
import {
  clearMotorDetalTokenState,
  hasMotorDetalTokenState,
  verifyMotorDetalCredentials,
} from "./suppliers/motordetal/motordetal-auth.ts";
import { PartKomApiAdapter, verifyPartKomApiCredentials } from "./suppliers/part-kom/part-kom-api-adapter.ts";
import { clearRosskoApiState, RosskoApiAdapter, verifyRosskoApiCredentials } from "./suppliers/rossko/rossko-api-adapter.ts";
import { closeSiteHttpAgent } from "./suppliers/site-http.ts";
import { StpartsApiAdapter, verifyStpartsApiCredentials } from "./suppliers/stparts/stparts-api-adapter.ts";
import {
  supplierIds,
  type ArmtekCredentials,
  type AutopiterCredentials,
  type ForumAutoCredentials,
  type MladovCredentials,
  type MotorDetalCredentials,
  type PartKomCredentials,
  type RosskoApiCredentials,
  type SupplierSearchQuery,
  type SearchStreamEvent,
  type StpartsCredentials,
  type SupplierId,
} from "./types.ts";

const sessionManager = new SupplierSessionManager();
const credentialStore = new EncryptedSupplierCredentialStore(
  getStateFilePath("supplier-credentials.enc.json"),
  supplierCredentialsEncryptionKey,
);
const monitoringStore = new FileSupplierMonitoringStore(
  getStateFilePath("supplier-monitoring.json"),
);
const applicabilityApiKeyStore = new EncryptedApplicabilityApiKeyStore(
  getStateFilePath("partsapi-key.enc.json"),
  supplierCredentialsEncryptionKey,
);
const applicabilityCacheRepository = new SqliteApplicabilityCacheRepository(getGarageDatabasePath());
const adapters = [
  new RosskoApiAdapter(),
  new ArmtekApiAdapter(),
  new PartKomApiAdapter(),
  new StpartsApiAdapter(),
  new ForumAutoApiAdapter(),
  new AutopiterApiAdapter(),
  new MotorDetalApiAdapter(),
  new MladovWebAdapter(),
];

const sessionService = new SupplierSessionService(adapters, sessionManager, {
  verifyRosskoApiCredentials,
  verifyArmtekCredentials,
  verifyAutopiterCredentials,
  verifyPartKomApiCredentials: (credentials, signal) => verifyPartKomApiCredentials(credentials, undefined, signal),
  verifyStpartsApiCredentials,
  verifyForumAutoCredentials: (credentials, signal) => verifyForumAutoCredentials(credentials, undefined, signal),
  verifyMotorDetalCredentials,
  verifyMladovCredentials,
  clearRosskoApiState,
  clearArmtekApiAccountState,
  clearMotorDetalTokenState,
  clearMladovStorageState,
}, credentialStore, monitoringStore);
const searchService = new SearchApplicationService(
  adapters,
  sessionManager,
  (supplier) => sessionService.disconnectSupplier(supplier),
);
export const realCartOrder = new RealOrderApplicationService(sessionManager, (query, emit, signal) => searchService.streamSearch(query, emit, signal), credentialStore);
export const getRosskoOrderSettings = (signal: AbortSignal) => realCartOrder.getRosskoOrderSettings(signal);
export const saveRosskoOrderSettings = (settings: unknown, signal: AbortSignal) => realCartOrder.saveRosskoOrderSettings(settings, signal);
const applicabilityProxyStore = new EncryptedPartsApiProxyStore(getStateFilePath("partsapi-proxies.enc.json"), supplierCredentialsEncryptionKey);
const applicabilityService = new ApplicabilityApplicationService(
  new PartsApiRoutingClient(new PartsApiApplicabilityClient(), applicabilityProxyStore), applicabilityApiKeyStore, applicabilityCacheRepository,
);

function bootstrapPersistedSessions(): void {
  const rosskoCredentials = credentialStore.get("rossko");
  const armtekCredentials = credentialStore.get("armtek") ?? getArmtekApiConfig();
  const partKomCredentials = credentialStore.get("part-kom");
  const stpartsCredentials = credentialStore.get("stparts") ?? getStpartsApiConfig();
  const autopiterCredentials = credentialStore.get("autopiter");
  if (autopiterCredentials) {
    sessionManager.setAutopiterCredentials(autopiterCredentials);
    sessionManager.markAuthorized("autopiter", "Сохранённые данные Автопитера доступны");
  }
  const forumAutoCredentials = credentialStore.get("forum-auto");
  const motorDetalCredentials = credentialStore.get("motordetal");
  const mladovCredentials = credentialStore.get("mladov");
  const rosskoApiCredentials = decodeRosskoApiCredentials(rosskoCredentials);
  if (rosskoApiCredentials) {
    sessionManager.setRosskoApiCredentials(rosskoApiCredentials);
  }
  if (armtekCredentials) {
    sessionManager.setArmtekCredentials(armtekCredentials);
  }
  if (partKomCredentials) {
    sessionManager.setPartKomCredentials(partKomCredentials);
  }
  if (stpartsCredentials) {
    sessionManager.setStpartsCredentials(stpartsCredentials);
  }
  if (forumAutoCredentials) {
    sessionManager.setForumAutoCredentials(forumAutoCredentials);
  }
  if (motorDetalCredentials) {
    sessionManager.setMotorDetalCredentials(motorDetalCredentials);
  }
  if (mladovCredentials) {
    sessionManager.setMladovCredentials(mladovCredentials);
  }
  if (rosskoApiCredentials) {
    sessionManager.markAuthorized("rossko", "Rossko API keys are configured");
  }
  if (armtekCredentials) {
    sessionManager.markAuthorized("armtek", "Armtek API credentials are configured");
  }
  if (partKomCredentials) {
    sessionManager.markAuthorized("part-kom", "PartKOM API credentials are configured");
  }
  if (stpartsCredentials) {
    sessionManager.markAuthorized("stparts", "STParts API credentials are configured");
  }
  if (forumAutoCredentials) {
    sessionManager.markAuthorized("forum-auto", "Forum-Auto API credentials are configured");
  }
  if (hasMotorDetalTokenState() || motorDetalCredentials) {
    sessionManager.markAuthorized("motordetal", "MotorDetal stored session is available");
  }
  if (hasMladovStorageState() || mladovCredentials) {
    sessionManager.markAuthorized("mladov", "Сохраненная сессия Механик Ладов доступна");
  }
  for (const supplier of supplierIds) {
    const saved = monitoringStore.get(supplier);
    if (saved) {
      sessionManager.setMonitoring(supplier, saved.monitored, saved.authLost);
    }
  }
}

bootstrapPersistedSessions();

export const listSupplierSessions = () => sessionService.listSupplierSessions();
export const setSupplierMonitoring = (supplier: SupplierId, monitored: boolean) => sessionService.setSupplierMonitoring(supplier, monitored);
export const authorizeRossko = (credentials: RosskoApiCredentials, signal: AbortSignal) => sessionService.authorizeRossko(credentials, signal);
export const authorizeArmtek = (credentials: ArmtekCredentials, signal: AbortSignal) => sessionService.authorizeArmtek(credentials, signal);
export const authorizePartKom = (credentials: PartKomCredentials, signal: AbortSignal) => sessionService.authorizePartKom(credentials, signal);
export const authorizeStparts = (credentials: StpartsCredentials, signal: AbortSignal) => sessionService.authorizeStparts(credentials, signal);
export const authorizeAutopiter = (credentials: AutopiterCredentials, signal: AbortSignal) => sessionService.authorizeAutopiter(credentials, signal);
export const authorizeForumAuto = (credentials: ForumAutoCredentials, signal: AbortSignal) => sessionService.authorizeForumAuto(credentials, signal);
export const authorizeMotorDetal = (credentials: MotorDetalCredentials, signal: AbortSignal) => sessionService.authorizeMotorDetal(credentials, signal);
export const authorizeMladov = (credentials: MladovCredentials, signal: AbortSignal) => sessionService.authorizeMladov(credentials, signal);
export const logoutRossko = () => sessionService.logoutRossko();
export const logoutArmtek = () => sessionService.logoutArmtek();
export const logoutPartKom = () => sessionService.logoutPartKom();
export const logoutStparts = () => sessionService.logoutStparts();
export const logoutAutopiter = () => sessionService.logoutAutopiter();
export const logoutForumAuto = () => sessionService.logoutForumAuto();
export const logoutMotorDetal = () => sessionService.logoutMotorDetal();
export const logoutMladov = () => sessionService.logoutMladov();

export function validateSupplierSessions(article: string, suppliers: SupplierId[], signal: AbortSignal) {
  return sessionService.validateSupplierSessions(article, suppliers, signal);
}

export function streamSearch(query: SupplierSearchQuery, emit: (event: SearchStreamEvent) => void, signal: AbortSignal) {
  return searchService.streamSearch(query, emit, signal);
}


export function searchApplicability(query: ApplicabilitySearchRequest, signal: AbortSignal) {
  return applicabilityService.search(query, signal);
}

export function getApplicabilityCachedBrands(sku: string) {
  return applicabilityService.getCachedBrands(sku);
}

export const listApplicabilitySavedArticles = (query: ApplicabilitySavedArticlesQuery) => applicabilityService.listSavedArticles(query);
export const getApplicabilitySavedArticle = (query: ApplicabilitySearchRequest) => applicabilityService.getSavedArticle(query);
export const deleteApplicabilitySavedArticle = (query: ApplicabilitySearchRequest) => applicabilityService.deleteSavedArticle(query);

export const getApplicabilityApiKeyState = () => applicabilityService.getApiKeyState();
export const saveApplicabilityApiKey = (apiKey: string) => applicabilityService.saveApiKey(apiKey);
export const deleteApplicabilityApiKey = () => applicabilityService.deleteApiKey();
export const getApplicabilityProxyState = () => applicabilityProxyStore.getState();
export const addApplicabilityProxy = (config: PartsApiProxyConfig) => applicabilityProxyStore.add(config);
export const importApplicabilityProxies = (configs: PartsApiProxyConfig[]) => applicabilityProxyStore.import(configs);
export const selectApplicabilityProxy = (routeId: string | null) => applicabilityProxyStore.select(routeId);
export const deleteApplicabilityProxy = (id: string) => applicabilityProxyStore.delete(id);
export const resetApplicabilityProxyUsage = (routeId: string | null) => applicabilityProxyStore.resetUsage(routeId);

export async function shutdownSearchService(): Promise<void> {
  closeSiteHttpAgent();
  applicabilityCacheRepository.close();
  await closeMladovBrowser();
}
