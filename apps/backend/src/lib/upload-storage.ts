import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { getStorage as firebaseGetStorage } from "firebase-admin/storage";
import { firebaseAuth } from "../modules/onboarding/firebase.js";
import { AppError } from "./errors.js";
import { ErrorCode } from "@siskop/types";
import { sniffFileType } from "./file-sniff.js";

const contentTypes = { jpg: "image/jpeg", png: "image/png", pdf: "application/pdf" };

export async function uploadBucket(): Promise<ReturnType<ReturnType<typeof firebaseGetStorage>["bucket"]>> {
  if (process.env.STORAGE_BUCKET !== "siskop-d0f8c-staging-uploads") {
    throw new Error("Unexpected SISKOP upload bucket");
  }
  const bucket = process.env.STORAGE_BUCKET;
  const [auth, { getStorage }] = await Promise.all([firebaseAuth(), import("firebase-admin/storage")]);
  return getStorage(auth.app).bucket(bucket);
}

export async function deleteTenantUploads(tenantId: string): Promise<void> {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(tenantId)) throw new Error("Invalid tenant upload directory");
  const driver = process.env.STORAGE_DRIVER ?? "local";
  if (driver === "gcs") {
    await (await uploadBucket()).deleteFiles({ prefix: `ktp/${tenantId}/` });
  } else if (driver === "local") {
    await rm(path.resolve(process.env.STORAGE_PATH ?? "./uploads", "ktp", tenantId), { recursive: true, force: true });
  } else {
    throw new Error("Unsupported upload storage driver");
  }
}

/** Retain existing object keys and URLs; acknowledge only durable writes. */
export async function saveKtp(tenantId: string, buffer: Buffer): Promise<string> {
  const type = sniffFileType(buffer);
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(tenantId) || !type || buffer.length > 2 * 1024 * 1024) {
    throw new AppError(ErrorCode.INVALID_FILE_TYPE, "File KTP tidak valid");
  }
  const key = `ktp/${tenantId}/${randomUUID()}.${type}`;
  const driver = process.env.STORAGE_DRIVER ?? "local";
  if (driver === "gcs") {
    await (await uploadBucket()).file(key).save(buffer, {
      resumable: false,
      validation: "crc32c",
      preconditionOpts: { ifGenerationMatch: 0 },
      metadata: { contentType: contentTypes[type], cacheControl: "private, no-store" }
    });
  } else if (driver === "local") {
    const destination = path.resolve(process.env.STORAGE_PATH ?? "./uploads", key);
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, buffer, { flag: "wx", mode: 0o600 });
  } else {
    throw new Error("Unsupported upload storage driver");
  }
  return `/uploads/${key}`;
}
