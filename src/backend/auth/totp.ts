import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { renderQrCodeSvg } from "./qr-svg.ts";

export { renderQrCodeSvg };

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const BASE32_LOOKUP = new Map<string, number>(
  [...BASE32_ALPHABET].map((char, index) => [char, index]),
);

export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;
export const TOTP_ISSUER = "Autoservice";

export function encodeBase32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function decodeBase32(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/[\s=-]+/g, "");
  if (!cleaned) throw new Error("Empty Base32 secret");
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (const char of cleaned) {
    const digit = BASE32_LOOKUP.get(char);
    if (digit === undefined) throw new Error("Invalid Base32 character");
    value = (value << 5) | digit;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret(byteLength = 20): string {
  return encodeBase32(randomBytes(byteLength));
}

export function totpStepForTime(nowMs: number): number {
  return Math.floor(nowMs / 1000 / TOTP_PERIOD_SECONDS);
}

export function generateTotpCode(secretBase32: string, step: number): string {
  const key = decodeBase32(secretBase32);
  const counter = Buffer.alloc(8);
  const high = Math.floor(step / 0x100000000);
  const low = step >>> 0;
  counter.writeUInt32BE(high, 0);
  counter.writeUInt32BE(low, 4);
  const digest = createHmac("sha1", key).update(counter).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary = ((digest[offset]! & 0x7f) << 24)
    | ((digest[offset + 1]! & 0xff) << 16)
    | ((digest[offset + 2]! & 0xff) << 8)
    | (digest[offset + 3]! & 0xff);
  const otp = binary % (10 ** TOTP_DIGITS);
  return String(otp).padStart(TOTP_DIGITS, "0");
}

export function normalizeTotpCode(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 32) return null;
  const cleaned = value.replace(/[\s-]+/g, "");
  return /^\d{6}$/.test(cleaned) ? cleaned : null;
}

export function isValidTotpSecretBase32(secretBase32: string): boolean {
  try {
    return decodeBase32(secretBase32).length >= 10;
  } catch {
    return false;
  }
}

export function verifyTotpCode(
  secretBase32: string,
  code: string,
  nowMs: number,
  options: { window?: number; lastAcceptedStep?: number | null } = {},
): { valid: true; step: number } | { valid: false } {
  const normalized = normalizeTotpCode(code);
  if (!normalized) return { valid: false };
  const window = Math.max(0, Math.min(2, Math.trunc(options.window ?? 1)));
  const currentStep = totpStepForTime(nowMs);
  const providedBuf = Buffer.from(normalized, "utf8");
  let matchedStep: number | null = null;
  try {
    for (let delta = -window; delta <= window; delta += 1) {
      const step = currentStep + delta;
      if (step < 0) continue;
      const expected = generateTotpCode(secretBase32, step);
      const expectedBuf = Buffer.from(expected, "utf8");
      const matches = expectedBuf.length === providedBuf.length && timingSafeEqual(expectedBuf, providedBuf);
      const freshStep = options.lastAcceptedStep == null || step > options.lastAcceptedStep;
      if (matches && freshStep && matchedStep === null) {
        matchedStep = step;
      }
    }
  } catch {
    return { valid: false };
  }
  return matchedStep !== null ? { valid: true, step: matchedStep } : { valid: false };
}

export function buildOtpAuthUri(accountLabel: string, secretBase32: string, issuer = TOTP_ISSUER): string {
  const cleanAccount = accountLabel.replace(/[:\r\n]+/g, " ").trim().slice(0, 64) || "User";
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(cleanAccount)}`;
  const params = new URLSearchParams({
    secret: secretBase32,
    issuer,
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

export function formatTotpSecretForDisplay(secretBase32: string): string {
  return secretBase32.replace(/(.{4})(?=.)/g, "$1 ");
}
