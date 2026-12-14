import "server-only";
import {
  CompleteMultipartUploadCommand, CopyObjectCommand, CreateMultipartUploadCommand, DeleteObjectCommand,
  GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client, UploadPartCopyCommand,
} from "@aws-sdk/client-s3";
import { fromIni } from "@aws-sdk/credential-providers";

// Swerve's Wasabi bucket (S3-compatible), where every title's video, captions and art live.
// Credentials: WASABI_ACCESS_KEY_ID / WASABI_SECRET_ACCESS_KEY (.env locally, Vercel env vars live).
// In development, without those, the local AWS profile "wasabi" (~/.aws/credentials) is used, as Swerve's scripts do.

export const BUCKET = process.env.WASABI_BUCKET || "swerve-titles";
const REGION = process.env.WASABI_REGION || "us-west-1";

export type WasabiObject = { key: string; size: number };

let client: S3Client | null = null;

export const wasabiConfigured = () =>
  !!(process.env.WASABI_ACCESS_KEY_ID && process.env.WASABI_SECRET_ACCESS_KEY) || process.env.NODE_ENV !== "production";

export function s3(): S3Client {
  client ??= new S3Client({
    region: REGION,
    endpoint: `https://s3.${REGION}.wasabisys.com`,
    credentials: process.env.WASABI_ACCESS_KEY_ID && process.env.WASABI_SECRET_ACCESS_KEY
      ? { accessKeyId: process.env.WASABI_ACCESS_KEY_ID, secretAccessKey: process.env.WASABI_SECRET_ACCESS_KEY }
      : fromIni({ profile: "wasabi" }),
  });
  return client;
}

// The object's size, or null when there's no such key.
export async function head(key: string): Promise<number | null> {
  try {
    const r = await s3().send(new HeadObjectCommand({ Bucket: BUCKET, Key: key }));
    return r.ContentLength ?? 0;
  } catch (e) {
    const status = (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    if (status === 404 || (e as { name?: string }).name === "NotFound") return null;
    throw e;
  }
}

// Every object under a prefix (recursive). Stops after `max` objects so a huge folder can't stall a request.
export async function list(prefix: string, max = 50_000): Promise<{ objects: WasabiObject[]; truncated: boolean }> {
  const objects: WasabiObject[] = [];
  let token: string | undefined;
  do {
    const r = await s3().send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: prefix, ContinuationToken: token }));
    for (const o of r.Contents ?? []) if (o.Key) objects.push({ key: o.Key, size: o.Size ?? 0 });
    token = r.NextContinuationToken;
  } while (token && objects.length < max);
  return { objects, truncated: !!token };
}

const copySource = (key: string) => `${BUCKET}/${key.split("/").map(encodeURIComponent).join("/")}`;
const MAX_SINGLE_COPY = 5 * 1024 ** 3; // S3/Wasabi limit for a one-shot copy
const PART = 1024 ** 3;

// Server-side copy, in parts for objects over 5 GB. Exported for pipeline titles, whose published keys
// must never move (wiki ingest, "Archive keys"): Studio copies them into its own path and leaves the originals.
export async function copy(from: WasabiObject, to: string) {
  if (from.size <= MAX_SINGLE_COPY) {
    await s3().send(new CopyObjectCommand({ Bucket: BUCKET, Key: to, CopySource: copySource(from.key) }));
    return;
  }
  const { UploadId } = await s3().send(new CreateMultipartUploadCommand({ Bucket: BUCKET, Key: to }));
  const parts = [];
  for (let start = 0, n = 1; start < from.size; start += PART, n++) {
    const end = Math.min(start + PART, from.size) - 1;
    const r = await s3().send(new UploadPartCopyCommand({
      Bucket: BUCKET, Key: to, UploadId, PartNumber: n, CopySource: copySource(from.key), CopySourceRange: `bytes=${start}-${end}`,
    }));
    parts.push({ PartNumber: n, ETag: r.CopyPartResult?.ETag });
  }
  await s3().send(new CompleteMultipartUploadCommand({ Bucket: BUCKET, Key: to, UploadId, MultipartUpload: { Parts: parts } }));
}

// Moves an object to a new key (copy, then delete the original), like Ingest-Sync's renames.
export async function move(from: WasabiObject, to: string) {
  if (from.key === to) return;
  await copy(from, to);
  await s3().send(new DeleteObjectCommand({ Bucket: BUCKET, Key: from.key }));
}

// Reads an object fully (only used for images).
export async function read(key: string): Promise<Buffer> {
  const r = await s3().send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
  return Buffer.from(await r.Body!.transformToByteArray());
}

export async function write(key: string, body: Buffer, contentType: string) {
  await s3().send(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: body, ContentType: contentType }));
}

export async function remove(key: string) {
  await s3().send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
}
