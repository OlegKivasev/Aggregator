import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { BarcodeFormat, EncodeHintType, QRCodeWriter } from "@zxing/library";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const BASE32_LOOKUP = new Map<string, number>(
  [...BASE32_ALPHABET].map((char, index) => [char, index]),
);

export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;
export const TOTP_ISSUER = "Автосервис Агрегатор";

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
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\s-]+/g, "");
  return /^\d{6}$/.test(cleaned) ? cleaned : null;
}

export function verifyTotpCode(
  secretBase32: string,
  code: string,
  nowMs: number,
  options: { window?: number; lastAcceptedStep?: number | null } = {},
): { valid: true; step: number } | { valid: false } {
  const normalized = normalizeTotpCode(code);
  if (!normalized) return { valid: false };
  const window = options.window ?? 1;
  const currentStep = totpStepForTime(nowMs);
  const providedBuf = Buffer.from(normalized, "utf8");
  for (let delta = -window; delta <= window; delta += 1) {
    const step = currentStep + delta;
    if (step < 0) continue;
    if (options.lastAcceptedStep != null && step <= options.lastAcceptedStep) continue;
    const expected = generateTotpCode(secretBase32, step);
    const expectedBuf = Buffer.from(expected, "utf8");
    if (expectedBuf.length === providedBuf.length && timingSafeEqual(expectedBuf, providedBuf)) {
      return { valid: true, step };
    }
  }
  return { valid: false };
}

export function buildOtpAuthUri(accountLabel: string, secretBase32: string, issuer = TOTP_ISSUER): string {
  const cleanAccount = accountLabel.replace(/[:\r\n]+/g, " ").trim() || "Пользователь";
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(cleanAccount)}`;
  const params = new URLSearchParams({
    secret: secretBase32,
    issuer,
    algorithm: "SHA1",
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

export function formatTotpSecretForDisplay(secretBase32: string): string {
  return secretBase32.replace(/(.{4})(?=.)/g, "$1 ");
}

export function renderQrCodeSvg(content: string): string {
  const writer = new QRCodeWriter();
  const hints = new Map<EncodeHintType, unknown>();
  hints.set(EncodeHintType.MARGIN, 2);
  const matrix = writer.encode(content, BarcodeFormat.QR_CODE, 0, 0, hints);
  const width = matrix.getWidth();
  const height = matrix.getHeight();
  const pathParts: string[] = [];
  for (let y = 0; y < height; y += 1) {
    let runStart = -1;
    for (let x = 0; x <= width; x += 1) {
      const dark = x < width && matrix.get(x, y);
      if (dark && runStart < 0) {
        runStart = x;
      } else if (!dark && runStart >= 0) {
        pathParts.push(`M${runStart} ${y}h${x - runStart}v1h-${x - runStart}z`);
        runStart = -1;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" shape-rendering="crispEdges" role="img" aria-label="QR-код для Google Authenticator"><rect width="${width}" height="${height}" fill="#ffffff"/><path d="${pathParts.join("")}" fill="#0f172a"/></svg>`;
}
