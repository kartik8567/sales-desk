// Object storage (S3; MinIO locally) behind one interface. Without S3 settings an in-memory store is used (tests).
import { S3Client, CreateMultipartUploadCommand, UploadPartCommand, CompleteMultipartUploadCommand, AbortMultipartUploadCommand,
  GetObjectCommand, ListObjectsV2Command, CopyObjectCommand, DeleteObjectCommand, HeadBucketCommand, CreateBucketCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomUUID } from "node:crypto";
import { config } from "../config.js";

let impl;
export function storage() {
  if (impl) return impl;
  const c = config();
  if (!c.S3_ENDPOINT && !c.S3_ACCESS_KEY_ID) return (impl = memoryStore());
  const mk = (endpoint) => new S3Client({ region: c.S3_REGION, endpoint, forcePathStyle: c.S3_FORCE_PATH_STYLE,
    credentials: c.S3_ACCESS_KEY_ID ? { accessKeyId: c.S3_ACCESS_KEY_ID, secretAccessKey: c.S3_SECRET_ACCESS_KEY } : undefined });
  const s3 = mk(c.S3_ENDPOINT), pub = c.S3_PUBLIC_ENDPOINT ? mk(c.S3_PUBLIC_ENDPOINT) : s3, Bucket = c.S3_BUCKET;
  impl = {
    kind: "s3",
    async ensureBucket() { try { await s3.send(new HeadBucketCommand({ Bucket })); } catch { await s3.send(new CreateBucketCommand({ Bucket })).catch(() => {}); } },
    async ping() { await s3.send(new HeadBucketCommand({ Bucket })); },
    async startMultipart(Key, ContentType) { return (await s3.send(new CreateMultipartUploadCommand({ Bucket, Key, ContentType }))).UploadId; },
    async putPart(Key, UploadId, PartNumber, Body) { return (await s3.send(new UploadPartCommand({ Bucket, Key, UploadId, PartNumber, Body }))).ETag; },
    async complete(Key, UploadId, parts) { await s3.send(new CompleteMultipartUploadCommand({ Bucket, Key, UploadId, MultipartUpload: { Parts: parts } })); },
    async abort(Key, UploadId) { await s3.send(new AbortMultipartUploadCommand({ Bucket, Key, UploadId })).catch(() => {}); },
    async put(Key, Body, ContentType) { await s3.send(new PutObjectCommand({ Bucket, Key, Body, ContentType })); },
    async list(Prefix) { const r = await s3.send(new ListObjectsV2Command({ Bucket, Prefix, MaxKeys: 200 })); return (r.Contents || []).map((o) => ({ key: o.Key, size: o.Size, at: o.LastModified })); },
    async move(from, to) { await s3.send(new CopyObjectCommand({ Bucket, Key: to, CopySource: `${Bucket}/${encodeURIComponent(from)}` })); await s3.send(new DeleteObjectCommand({ Bucket, Key: from })); },
    async signedGet(Key, seconds = 600) { return getSignedUrl(pub, new GetObjectCommand({ Bucket, Key }), { expiresIn: seconds }); },
  };
  return impl;
}
export function setStorage(s) { impl = s; }

/** an S3 stand-in kept in memory (tests and runs without object storage) */
export function memoryStore() {
  const objects = new Map(), uploads = new Map();
  return {
    kind: "memory", objects,
    async ensureBucket() {}, async ping() {},
    async startMultipart(key) { const id = randomUUID(); uploads.set(id, { key, parts: new Map() }); return id; },
    async putPart(key, id, n, body) { const u = uploads.get(id); if (!u) throw new Error("NoSuchUpload"); u.parts.set(n, Buffer.from(body)); return '"etag-' + n + '"'; },
    async complete(key, id, parts) { const u = uploads.get(id); objects.set(key, Buffer.concat(parts.map((p) => u.parts.get(p.PartNumber)))); uploads.delete(id); },
    async abort(key, id) { uploads.delete(id); },
    async put(key, body) { objects.set(key, Buffer.from(body)); },
    async list(prefix) { return [...objects.entries()].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => ({ key: k, size: v.length, at: new Date() })); },
    async move(from, to) { objects.set(to, objects.get(from)); objects.delete(from); },
    async signedGet(key) { return "/__memory/" + encodeURIComponent(key); },
  };
}
