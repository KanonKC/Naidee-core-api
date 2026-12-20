import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * Secrets in app_configs are stored as "v1:" + base64(nonce | ciphertext | tag),
 * AES-256-GCM with a 12-byte nonce. Ingestion-Service decrypts the same layout
 * in internal/config/crypto.go; keep the two in step.
 */
const PREFIX = "v1:";
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

function decodeKey(encoded: string): Buffer {
    const key = Buffer.from(encoded.trim(), "base64");
    if (key.length !== 32) {
        throw new Error(`CONFIG_ENCRYPTION_KEY must decode to 32 bytes, got ${key.length}`);
    }
    return key;
}

export function isValidEncryptionKey(encoded: string): boolean {
    try {
        decodeKey(encoded);
        return true;
    } catch {
        return false;
    }
}

export function encryptValue(encodedKey: string, plain: string): string {
    const key = decodeKey(encodedKey);
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    const sealed = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return PREFIX + Buffer.concat([nonce, sealed, tag]).toString("base64");
}

export function decryptValue(encodedKey: string, stored: string): string {
    const key = decodeKey(encodedKey);
    if (!stored.startsWith(PREFIX)) {
        throw new Error("unknown encryption format");
    }
    const blob = Buffer.from(stored.slice(PREFIX.length), "base64");
    if (blob.length < NONCE_BYTES + TAG_BYTES) {
        throw new Error("ciphertext too short");
    }
    const nonce = blob.subarray(0, NONCE_BYTES);
    const tag = blob.subarray(blob.length - TAG_BYTES);
    const sealed = blob.subarray(NONCE_BYTES, blob.length - TAG_BYTES);
    const decipher = createDecipheriv("aes-256-gcm", key, nonce);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(sealed), decipher.final()]).toString("utf8");
}

/** Last 8 hex chars of SHA-256: tells two values apart in the audit log without revealing either. */
export function fingerprint(value: string): string {
    return createHash("sha256").update(value).digest("hex").slice(-8);
}

/** Last 4 characters only, and nothing for short values. Mirrors config.Mask in Ingestion-Service. */
export function mask(value: string): string {
    if (!value) return "";
    if (value.length <= 8) return "••••";
    return "••••" + value.slice(-4);
}
