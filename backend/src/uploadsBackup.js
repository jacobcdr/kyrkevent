import { S3Client, ListObjectsV2Command, DeleteObjectsCommand } from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { spawn } from "node:child_process";

// Backs up the uploads volume to Cloudflare R2 as a tar.gz on a fixed interval.
// Enabled only when R2_ENDPOINT, R2_BUCKET_NAME, R2_ACCESS_KEY and R2_SECRET_KEY are set.
export function startUploadsBackup(uploadDir) {
  const { R2_ENDPOINT, R2_BUCKET_NAME, R2_ACCESS_KEY, R2_SECRET_KEY } = process.env;
  if (!R2_ENDPOINT || !R2_BUCKET_NAME || !R2_ACCESS_KEY || !R2_SECRET_KEY) {
    console.log("[uploads-backup] disabled: R2 variables missing");
    return;
  }
  if (process.env.UPLOADS_BACKUP_ENABLED === "false") return;

  const prefix = (process.env.UPLOADS_BACKUP_PREFIX || "uploads/").replace(/^\/+/, "");
  const intervalHours = Number(process.env.UPLOADS_BACKUP_INTERVAL_HOURS) || 12;
  const maxBackups = Number(process.env.UPLOADS_BACKUP_MAX) || 14;
  const client = new S3Client({
    region: process.env.S3_REGION || "auto",
    endpoint: R2_ENDPOINT,
    credentials: { accessKeyId: R2_ACCESS_KEY, secretAccessKey: R2_SECRET_KEY },
    forcePathStyle: true
  });

  let running = false;
  async function runBackup() {
    if (running) return;
    running = true;
    try {
      const key = `${prefix}uploads_${new Date().toISOString().replace(/[:.]/g, "-")}.tar.gz`;
      const proc = spawn("tar", ["-czf", "-", "-C", uploadDir, "."], { stdio: ["ignore", "pipe", "inherit"] });
      const exited = new Promise((resolve, reject) => {
        proc.on("error", reject);
        proc.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`tar exited with ${code}`))));
      });
      const upload = new Upload({ client, params: { Bucket: R2_BUCKET_NAME, Key: key, Body: proc.stdout } });
      await Promise.all([upload.done(), exited]);
      console.log(`[uploads-backup] uploaded ${key}`);

      const listed = await client.send(new ListObjectsV2Command({ Bucket: R2_BUCKET_NAME, Prefix: prefix }));
      const old = (listed.Contents || [])
        .sort((a, b) => b.LastModified - a.LastModified)
        .slice(maxBackups);
      if (old.length) {
        await client.send(new DeleteObjectsCommand({
          Bucket: R2_BUCKET_NAME,
          Delete: { Objects: old.map((o) => ({ Key: o.Key })) }
        }));
        console.log(`[uploads-backup] pruned ${old.length} old backups`);
      }
    } catch (error) {
      console.error("[uploads-backup] failed", error);
    } finally {
      running = false;
    }
  }

  setTimeout(runBackup, 5 * 60 * 1000).unref();
  setInterval(runBackup, intervalHours * 3600 * 1000).unref();
  console.log(`[uploads-backup] enabled: every ${intervalHours}h to ${R2_BUCKET_NAME}/${prefix}`);
}
