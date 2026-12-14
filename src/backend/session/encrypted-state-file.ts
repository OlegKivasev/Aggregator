import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { writeJsonStateFileAtomic } from "./state-file.ts";

interface EncryptedStateEnvelope {
  encryptedStateVersion: 1;
  algorithm: "aes-256-gcm";
  iv: string;
  ciphertext: string;
  authTag: string;
}

function isEncryptedEnvelope(value: unknown): value is EncryptedStateEnvelope {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Partial<EncryptedStateEnvelope>;
  return candidate.encryptedStateVersion === 1
    && candidate.algorithm === "aes-256-gcm"
    && typeof candidate.iv === "string"
    && typeof candidate.ciphertext === "string"
    && typeof candidate.authTag === "string";
}

export function writeProtectedJsonStateFileAtomic(
  filePath: string,
  value: unknown,
  encryptionKey: Buffer | null,
  aadContext: string,
  canCommit: () => boolean = () => true,
): void {
  if (!encryptionKey) {
    writeJsonStateFileAtomic(filePath, value, canCommit);
    return;
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey, iv);
  cipher.setAAD(Buffer.from(aadContext, "utf8"));
  const plaintext = Buffer.from(JSON.stringify(value), "utf8");
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const envelope: EncryptedStateEnvelope = {
    encryptedStateVersion: 1,
    algorithm: "aes-256-gcm",
    iv: iv.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
  };
  writeJsonStateFileAtomic(filePath, envelope, canCommit);
}

export function readProtectedJsonStateFile<T>(
  filePath: string,
  encryptionKey: Buffer | null,
  aadContext: string,
): T | null {
  if (!existsSync(filePath)) return null;
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
    if (isEncryptedEnvelope(raw)) {
      if (!encryptionKey) return null;
      const iv = Buffer.from(raw.iv, "base64");
      const ciphertext = Buffer.from(raw.ciphertext, "base64");
      const authTag = Buffer.from(raw.authTag, "base64");
      if (iv.length !== 12 || authTag.length !== 16) return null;
      const decipher = createDecipheriv("aes-256-gcm", encryptionKey, iv);
      decipher.setAAD(Buffer.from(aadContext, "utf8"));
      decipher.setAuthTag(authTag);
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
      return JSON.parse(plaintext) as T;
    }
    return raw as T;
  } catch {
    return null;
  }
}
