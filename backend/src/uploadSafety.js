import fs from "node:fs/promises";
import path from "node:path";

export const INVALID_IMAGE_ERROR = "Filen är inte en giltig bild. SVG och HTML kan inte användas.";
export const HEIC_IMAGE_ERROR = "HEIC-bilden kunde inte läsas. Spara den som JPG eller PNG och försök igen.";
export const INVALID_VIDEO_ERROR = "Filen är inte en giltig video. Använd MP4, WebM eller MOV.";

export const SAFE_UPLOAD_CONTENT_TYPES = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime"
};

const SAFE_IMAGE_FORMATS = new Set(["jpeg", "png", "webp", "gif", "tiff", "heif", "avif"]);

function invalidUploadError(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

function looksLikeMarkup(buffer) {
  const text = buffer.toString("utf8").replace(/^\uFEFF/, "").trimStart().slice(0, 256).toLowerCase();
  return text.startsWith("<") || text.startsWith("<?xml");
}

function hasPrefix(buffer, bytes) {
  if (buffer.length < bytes.length) return false;
  return bytes.every((value, index) => buffer[index] === value);
}

function sniffRasterImage(buffer) {
  if (hasPrefix(buffer, [0xff, 0xd8, 0xff])) return "jpeg";
  if (hasPrefix(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (buffer.subarray(0, 6).toString("ascii") === "GIF87a" || buffer.subarray(0, 6).toString("ascii") === "GIF89a") {
    return "gif";
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "webp";
  }
  if (buffer.subarray(0, 2).toString("ascii") === "BM") return "bmp";
  if (buffer.length >= 12 && buffer.subarray(4, 8).toString("ascii") === "ftyp") {
    const brand = buffer.subarray(8, 12).toString("ascii").toLowerCase();
    if (brand.startsWith("avi") || brand.includes("avif") || brand.includes("avis")) return "avif";
    return "heif";
  }
  return "";
}

async function readFileHead(filePath, length = 512) {
  const handle = await fs.open(filePath, "r");
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

export async function assertSafeRasterImage(filePath) {
  const head = await readFileHead(filePath);
  const kind = sniffRasterImage(head);
  if (!head.length || looksLikeMarkup(head) || !kind) {
    throw invalidUploadError(INVALID_IMAGE_ERROR);
  }
  return kind;
}

export function assertSafeImageFormat(format) {
  const normalized = String(format || "").toLowerCase();
  if (!SAFE_IMAGE_FORMATS.has(normalized)) {
    throw invalidUploadError(INVALID_IMAGE_ERROR);
  }
}

export async function assertSafeVideoFile(filePath, originalExt = "") {
  const head = await readFileHead(filePath, 64);
  if (!head.length || looksLikeMarkup(head)) {
    throw invalidUploadError(INVALID_VIDEO_ERROR);
  }
  const isWebm = hasPrefix(head, [0x1a, 0x45, 0xdf, 0xa3]);
  const isFtyp = head.length >= 8 && head.subarray(4, 8).toString("ascii") === "ftyp";
  if (isWebm) return ".webm";
  if (isFtyp) {
    return String(originalExt || "").toLowerCase() === ".mov" ? ".mov" : ".mp4";
  }
  throw invalidUploadError(INVALID_VIDEO_ERROR);
}

export function isSafeUploadRequestPath(requestPath) {
  let decoded = String(requestPath || "");
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    return false;
  }
  if (!decoded || decoded.includes("\0") || decoded.includes("..")) return false;
  const ext = path.extname(decoded).toLowerCase();
  return Boolean(SAFE_UPLOAD_CONTENT_TYPES[ext]);
}

export function setSafeUploadHeaders(res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = SAFE_UPLOAD_CONTENT_TYPES[ext] || "application/octet-stream";
  const safeName = path.basename(filePath).replace(/["\\\r\n]/g, "");
  res.setHeader("Content-Type", contentType);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Disposition", `inline; filename="${safeName}"`);
  res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
  res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
}

export function isInvalidUploadError(error) {
  return error?.status === 400;
}
