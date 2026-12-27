import { isIP } from "node:net";
import type { IncomingMessage } from "node:http";
import { RequestBodyError } from "../http/request-body.ts";

export interface UserIpRestrictions<TPermission extends string = string> {
  enabled: boolean;
  allowedIps: string[];
  remoteReadOnly: boolean;
  remotePermissions: TPermission[];
}

const MAX_ALLOWED_IP_ENTRIES = 64;

export function isLoopbackSocketAddress(address: string | undefined): boolean {
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

export function expandIpv6Groups(address: string): string[] | null {
  let working = address.toLowerCase();
  const lastColon = working.lastIndexOf(":");
  if (lastColon !== -1 && working.slice(lastColon + 1).includes(".")) {
    const ipv4Part = working.slice(lastColon + 1);
    if (isIP(ipv4Part) !== 4) return null;
    const octets = ipv4Part.split(".").map((n) => Number(n));
    const hi = ((octets[0]! << 8) | octets[1]!).toString(16);
    const lo = ((octets[2]! << 8) | octets[3]!).toString(16);
    working = `${working.slice(0, lastColon)}:${hi}:${lo}`;
  }
  const halves = working.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":").filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":").filter(Boolean) : [];
  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  if ((halves.length === 2 && missing < 1) || (halves.length === 1 && left.length !== 8)) return null;
  const groups = [...left, ...Array.from({ length: missing }, () => "0"), ...right];
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return groups.map((g) => g.padStart(4, "0"));
}

export function normalizeCanonicalIp(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) return null;
  const zoneIdx = trimmed.indexOf("%");
  const withoutZone = zoneIdx !== -1 ? trimmed.slice(0, zoneIdx) : trimmed;
  const mappedMatch = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(withoutZone);
  const candidate = mappedMatch ? mappedMatch[1]! : withoutZone;
  const version = isIP(candidate);
  if (version === 4) return candidate;
  if (version === 6) {
    const groups = expandIpv6Groups(candidate);
    if (!groups) return null;
    // Normalize expanded ::ffff:xxxx:xxxx IPv4-mapped IPv6 to canonical IPv4
    if (
      groups[0] === "0000" && groups[1] === "0000" && groups[2] === "0000"
      && groups[3] === "0000" && groups[4] === "0000" && groups[5] === "ffff"
    ) {
      const hi = Number.parseInt(groups[6]!, 16);
      const lo = Number.parseInt(groups[7]!, 16);
      return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    }
    return groups.join(":");
  }
  return null;
}

export function extractRequestClientIp(request: IncomingMessage): string {
  const rawRemote = request.socket?.remoteAddress ?? "unknown";
  if (isLoopbackSocketAddress(rawRemote)) {
    const forwarded = request.headers["x-forwarded-for"];
    const raw = Array.isArray(forwarded) ? forwarded[forwarded.length - 1] : forwarded;
    if (typeof raw === "string" && raw.trim()) {
      const parts = raw.split(",").map((part) => part.trim()).filter(Boolean);
      const last = parts.at(-1);
      if (last) {
        const normalizedForwarded = normalizeCanonicalIp(last);
        if (normalizedForwarded) return normalizedForwarded;
      }
    }
    const realIpHeader = request.headers["x-real-ip"];
    const rawRealIp = Array.isArray(realIpHeader) ? realIpHeader[realIpHeader.length - 1] : realIpHeader;
    if (typeof rawRealIp === "string" && rawRealIp.trim()) {
      const normalizedReal = normalizeCanonicalIp(rawRealIp);
      if (normalizedReal) return normalizedReal;
    }
  }
  return normalizeCanonicalIp(rawRemote) ?? rawRemote;
}

function ipv4ToUint32(ip: string): number | null {
  if (isIP(ip) !== 4) return null;
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    value = ((value << 8) | n) >>> 0;
  }
  return value >>> 0;
}

function ipv6ToBigInt(ip: string): bigint | null {
  const groups = expandIpv6Groups(ip);
  if (!groups) return null;
  let value = 0n;
  for (const group of groups) {
    value = (value << 16n) | BigInt(Number.parseInt(group, 16));
  }
  return value;
}

function maskIpv4(value: number, prefix: number): number {
  if (prefix <= 0) return 0;
  if (prefix >= 32) return value >>> 0;
  const mask = (0xffffffff << (32 - prefix)) >>> 0;
  return (value & mask) >>> 0;
}

function maskIpv6(value: bigint, prefix: number): bigint {
  if (prefix <= 0) return 0n;
  if (prefix >= 128) return value;
  const shift = BigInt(128 - prefix);
  return (value >> shift) << shift;
}

function uint32ToIpv4(val: number): string {
  return `${(val >>> 24) & 0xff}.${(val >>> 16) & 0xff}.${(val >>> 8) & 0xff}.${val & 0xff}`;
}

export function normalizeIpOrCidr(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 80) return null;
  const slashIdx = trimmed.indexOf("/");
  if (slashIdx === -1) {
    return normalizeCanonicalIp(trimmed);
  }
  if (trimmed.indexOf("/", slashIdx + 1) !== -1) return null;
  const addrPart = trimmed.slice(0, slashIdx).trim();
  const prefixPart = trimmed.slice(slashIdx + 1).trim();
  if (!/^\d{1,3}$/.test(prefixPart)) return null;
  const prefix = Number(prefixPart);
  const canonicalAddr = normalizeCanonicalIp(addrPart);
  if (!canonicalAddr) return null;
  if (isIP(canonicalAddr) === 4) {
    if (prefix < 0 || prefix > 32) return null;
    if (prefix === 32) return canonicalAddr;
    const num = ipv4ToUint32(canonicalAddr);
    if (num === null) return null;
    return `${uint32ToIpv4(maskIpv4(num, prefix))}/${prefix}`;
  }
  if (prefix < 0 || prefix > 128) return null;
  if (prefix === 128) return canonicalAddr;
  const big = ipv6ToBigInt(canonicalAddr);
  if (big === null) return null;
  const masked = maskIpv6(big, prefix);
  const groups: string[] = [];
  let rem = masked;
  for (let i = 0; i < 8; i += 1) {
    groups.unshift(Number(rem & 0xffffn).toString(16).padStart(4, "0"));
    rem >>= 16n;
  }
  return `${groups.join(":")}/${prefix}`;
}

export function matchesIpOrCidr(clientIp: string, ruleEntry: string): boolean {
  const canonicalClient = normalizeCanonicalIp(clientIp);
  if (!canonicalClient) return false;
  const slashIdx = ruleEntry.indexOf("/");
  if (slashIdx === -1) {
    const canonicalRule = normalizeCanonicalIp(ruleEntry);
    return canonicalRule !== null && canonicalClient === canonicalRule;
  }
  const addrPart = ruleEntry.slice(0, slashIdx);
  const prefix = Number(ruleEntry.slice(slashIdx + 1));
  if (!Number.isInteger(prefix)) return false;
  const clientV4 = ipv4ToUint32(canonicalClient);
  const ruleV4 = ipv4ToUint32(addrPart);
  if (clientV4 !== null && ruleV4 !== null) {
    if (prefix < 0 || prefix > 32) return false;
    return maskIpv4(clientV4, prefix) === maskIpv4(ruleV4, prefix);
  }
  if (clientV4 === null && ruleV4 === null) {
    if (prefix < 0 || prefix > 128) return false;
    const clientV6 = ipv6ToBigInt(canonicalClient);
    const ruleV6 = ipv6ToBigInt(addrPart);
    if (clientV6 === null || ruleV6 === null) return false;
    return maskIpv6(clientV6, prefix) === maskIpv6(ruleV6, prefix);
  }
  return false;
}

export function matchesAllowedIps(clientIp: string, allowedIps: readonly string[]): boolean {
  if (!allowedIps.length) return false;
  for (const entry of allowedIps) {
    if (matchesIpOrCidr(clientIp, entry)) return true;
  }
  return false;
}

export function parseUserIpRestrictions<TPermission extends string>(
  value: unknown,
  supportedPermissions: readonly TPermission[],
  defaultRemotePermissions: readonly TPermission[],
): UserIpRestrictions<TPermission> | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new RequestBodyError(400, "Некорректные настройки ограничения по IP-адресу.");
  }
  const raw = value as Record<string, unknown>;
  if (typeof raw.enabled !== "boolean") {
    throw new RequestBodyError(400, "Укажите флаг включения ограничения по IP-адресу.");
  }
  const remoteReadOnly = raw.remoteReadOnly === undefined ? true : raw.remoteReadOnly;
  if (typeof remoteReadOnly !== "boolean") {
    throw new RequestBodyError(400, "Укажите режим «Только просмотр» для удалённого доступа.");
  }

  let rawEntries: string[] = [];
  if (Array.isArray(raw.allowedIps)) {
    for (const item of raw.allowedIps) {
      if (typeof item !== "string") {
        throw new RequestBodyError(400, "Список разрешённых IP-адресов должен содержать строки.");
      }
      for (const token of item.split(/[\n,;]+/)) {
        const trimmed = token.trim();
        if (trimmed) rawEntries.push(trimmed);
      }
    }
  } else if (typeof raw.allowedIps === "string") {
    rawEntries = raw.allowedIps.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean);
  } else if (raw.allowedIps !== undefined) {
    throw new RequestBodyError(400, "Укажите корректный список рабочих IP-адресов.");
  }

  if (rawEntries.length > MAX_ALLOWED_IP_ENTRIES) {
    throw new RequestBodyError(400, `Можно указать не более ${MAX_ALLOWED_IP_ENTRIES} IP-адресов или подсетей.`);
  }

  const normalizedIps: string[] = [];
  const seen = new Set<string>();
  for (const entry of rawEntries) {
    const normalized = normalizeIpOrCidr(entry);
    if (!normalized) {
      throw new RequestBodyError(400, `Некорректный IP-адрес или подсеть CIDR: «${entry.slice(0, 64)}».`);
    }
    if (!seen.has(normalized)) {
      seen.add(normalized);
      normalizedIps.push(normalized);
    }
  }

  if (raw.enabled && normalizedIps.length === 0) {
    throw new RequestBodyError(400, "При включённом ограничении по IP укажите хотя бы один рабочий IP-адрес.");
  }

  let remotePermissions: TPermission[];
  if (raw.remotePermissions === undefined) {
    remotePermissions = [...defaultRemotePermissions];
  } else {
    if (!Array.isArray(raw.remotePermissions)) {
      throw new RequestBodyError(400, "Укажите разделы, доступные вне рабочих IP-адресов.");
    }
    const permSet = new Set<TPermission>();
    for (const perm of raw.remotePermissions) {
      if (typeof perm !== "string" || !supportedPermissions.includes(perm as TPermission)) {
        throw new RequestBodyError(400, "Указан неизвестный раздел для удалённого доступа.");
      }
      permSet.add(perm as TPermission);
    }
    remotePermissions = [...permSet];
  }

  if (!raw.enabled && normalizedIps.length === 0) {
    return null;
  }

  return {
    enabled: raw.enabled,
    allowedIps: normalizedIps,
    remoteReadOnly,
    remotePermissions,
  };
}

export function parseStoredIpRestrictions<TPermission extends string>(
  rawJson: unknown,
  supportedPermissions: readonly TPermission[],
  defaultRemotePermissions: readonly TPermission[],
): UserIpRestrictions<TPermission> | undefined {
  if (typeof rawJson !== "string" || !rawJson.trim()) return undefined;
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
    const enabled = parsed.enabled === true;
    const remoteReadOnly = parsed.remoteReadOnly !== false;
    const allowedIps: string[] = [];
    if (Array.isArray(parsed.allowedIps)) {
      for (const item of parsed.allowedIps) {
        if (typeof item === "string") {
          const norm = normalizeIpOrCidr(item);
          if (norm && !allowedIps.includes(norm)) allowedIps.push(norm);
        }
      }
    }
    const remotePermissions = Array.isArray(parsed.remotePermissions)
      ? [...new Set(parsed.remotePermissions.filter((p): p is TPermission =>
        typeof p === "string" && supportedPermissions.includes(p as TPermission)))]
      : [...defaultRemotePermissions];
    if (!enabled && allowedIps.length === 0) return undefined;
    return {
      enabled,
      allowedIps,
      remoteReadOnly,
      remotePermissions,
    };
  } catch {
    return undefined;
  }
}
