import path from "node:path";

export const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_FILES_PER_REQUEST = 3;
export const MAX_NAME_LENGTH = 100;
export const MAX_DESCRIPTION_LENGTH = 2000;
export const MAX_TEXT_FIELD_SIZE_BYTES = 16 * 1024; // 16 KiB

export const ALLOWED_FILE_FIELDS = Object.freeze([
  "image",
  "certificate",
  "inspectionReport",
]);

const IMAGE_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const DOCUMENT_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
]);

const EXTENSION_TO_MIME = Object.freeze({
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".pdf": "application/pdf",
});

/**
 * Create an HTTP-aware validation error handled by the centralized error middleware.
 *
 * @param {string} message
 * @param {number} [status=400]
 * @returns {Error & { status: number }}
 */
export function createHttpError(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/**
 * Detect actual file type from magic bytes (file signature).
 *
 * Supported signatures:
 * - JPEG: FF D8 FF
 * - PNG:  89 50 4E 47 0D 0A 1A 0A
 * - WebP: RIFF .... WEBP
 * - PDF:  %PDF-
 *
 * @param {Buffer} buffer
 * @returns {"image/jpeg" | "image/png" | "image/webp" | "application/pdf" | null}
 */
export function detectFileSignature(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return null;
  }

  // JPEG: FF D8 FF
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return "image/jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return "image/png";
  }

  // WebP: RIFF <4-byte size> WEBP
  if (
    buffer.length >= 12 &&
    buffer[0] === 0x52 && // R
    buffer[1] === 0x49 && // I
    buffer[2] === 0x46 && // F
    buffer[3] === 0x46 && // F
    buffer[8] === 0x57 && // W
    buffer[9] === 0x45 && // E
    buffer[10] === 0x42 && // B
    buffer[11] === 0x50 // P
  ) {
    return "image/webp";
  }

  // PDF: %PDF-
  if (
    buffer.length >= 5 &&
    buffer[0] === 0x25 && // %
    buffer[1] === 0x50 && // P
    buffer[2] === 0x44 && // D
    buffer[3] === 0x46 && // F
    buffer[4] === 0x2d // -
  ) {
    return "application/pdf";
  }

  return null;
}

/**
 * Strip directory segments and unsafe characters from an uploaded filename.
 *
 * @param {string} originalName
 * @param {string} fallback
 * @returns {string}
 */
export function sanitizeFileName(originalName, fallback = "file") {
  if (typeof originalName !== "string") {
    return fallback;
  }
  const normalized = originalName.replace(/\\/g, "/");
  const base = path.posix.basename(normalized).replace(/[^\w.-]/g, "_").trim();
  if (!base || base === "." || base === "..") {
    return fallback;
  }
  return base.slice(0, 128);
}

/**
 * Normalize a declared MIME type by stripping optional parameters (e.g. "; charset=binary").
 *
 * @param {unknown} rawMime
 * @returns {string}
 */
function normalizeMimeType(rawMime) {
  if (typeof rawMime !== "string") {
    return "";
  }
  return rawMime.split(";")[0].trim().toLowerCase();
}

/**
 * Validate a single uploaded file against size, extension, MIME, and magic-byte rules.
 *
 * @param {object} file - Multer file object
 * @param {"image" | "certificate" | "inspectionReport"} fieldName
 * @returns {{ buffer: Buffer, fileName: string, mimeType: string }}
 */
export function validateSingleFile(file, fieldName) {
  if (!file || !Buffer.isBuffer(file.buffer)) {
    throw createHttpError(`Invalid file payload for field '${fieldName}'`, 400);
  }

  if (typeof file.originalname === "string" && file.originalname.includes("\0")) {
    throw createHttpError(`Invalid filename for field '${fieldName}'`, 400);
  }

  if (file.buffer.length === 0 || file.size === 0) {
    throw createHttpError(`File for field '${fieldName}' must not be empty`, 400);
  }

  if (file.buffer.length > MAX_FILE_SIZE_BYTES) {
    throw createHttpError(
      `File for field '${fieldName}' exceeds the maximum allowed size of 5 MB`,
      400
    );
  }

  const allowedSet =
    fieldName === "image" ? IMAGE_MIME_TYPES : DOCUMENT_MIME_TYPES;
  const allowedLabel =
    fieldName === "image"
      ? "JPEG, PNG, or WebP"
      : "JPEG, PNG, WebP, or PDF";

  const ext =
    typeof file.originalname === "string"
      ? path.extname(file.originalname).toLowerCase()
      : "";
  const extMime = EXTENSION_TO_MIME[ext] || null;
  if (!extMime || !allowedSet.has(extMime)) {
    throw createHttpError(
      `Unsupported file extension for '${fieldName}'. Allowed formats: ${allowedLabel}`,
      400
    );
  }

  const declaredMime = normalizeMimeType(file.mimetype);
  if (!allowedSet.has(declaredMime)) {
    throw createHttpError(
      `Unsupported MIME type '${declaredMime || "unknown"}' for '${fieldName}'. Allowed formats: ${allowedLabel}`,
      400
    );
  }

  if (extMime !== declaredMime) {
    throw createHttpError(
      `File extension '${ext}' does not match declared MIME type '${declaredMime}' for '${fieldName}'`,
      400
    );
  }

  const detectedMime = detectFileSignature(file.buffer);
  if (!detectedMime || !allowedSet.has(detectedMime)) {
    throw createHttpError(
      `File signature for '${fieldName}' is unrecognized or unsupported. Allowed formats: ${allowedLabel}`,
      400
    );
  }

  if (detectedMime !== declaredMime) {
    throw createHttpError(
      `File content signature ('${detectedMime}') does not match declared type ('${declaredMime}') for '${fieldName}'`,
      400
    );
  }

  return {
    buffer: file.buffer,
    fileName: sanitizeFileName(file.originalname, `${fieldName}${ext}`),
    mimeType: detectedMime,
  };
}

/**
 * Validate required text fields (`name`, `description`) from multipart form data.
 *
 * @param {Record<string, unknown> | undefined} body
 * @returns {{ name: string, description: string }}
 */
const ALLOWED_TEXT_FIELDS = new Set(["name", "description"]);

export function validateAssetTextFields(body) {
  const payload = body && typeof body === "object" ? body : {};

  for (const key of Object.keys(payload)) {
    if (!ALLOWED_TEXT_FIELDS.has(key)) {
      throw createHttpError(`Unexpected text field '${key}'`, 400);
    }
  }

  if (Array.isArray(payload.name)) {
    throw createHttpError("Duplicate 'name' field is not allowed", 400);
  }
  if (typeof payload.name !== "string") {
    throw createHttpError("Asset name is required and must be a string", 400);
  }
  if (payload.name.includes("\0")) {
    throw createHttpError("Asset name contains invalid null characters", 400);
  }
  const name = payload.name.trim();
  if (name.length === 0) {
    throw createHttpError("Asset name must not be empty or whitespace only", 400);
  }
  if (name.length > MAX_NAME_LENGTH) {
    throw createHttpError(
      `Asset name must not exceed ${MAX_NAME_LENGTH} characters`,
      400
    );
  }

  if (Array.isArray(payload.description)) {
    throw createHttpError("Duplicate 'description' field is not allowed", 400);
  }
  if (typeof payload.description !== "string") {
    throw createHttpError(
      "Asset description is required and must be a string",
      400
    );
  }
  if (payload.description.includes("\0")) {
    throw createHttpError(
      "Asset description contains invalid null characters",
      400
    );
  }
  const description = payload.description.trim();
  if (description.length === 0) {
    throw createHttpError(
      "Asset description must not be empty or whitespace only",
      400
    );
  }
  if (description.length > MAX_DESCRIPTION_LENGTH) {
    throw createHttpError(
      `Asset description must not exceed ${MAX_DESCRIPTION_LENGTH} characters`,
      400
    );
  }

  return { name, description };
}

/**
 * Validate uploaded files map from multer (`req.files`).
 *
 * @param {Record<string, Array<object>> | undefined} files
 * @returns {{
 *   image: { buffer: Buffer, fileName: string, mimeType: string },
 *   certificate: { buffer: Buffer, fileName: string, mimeType: string } | null,
 *   inspectionReport: { buffer: Buffer, fileName: string, mimeType: string } | null
 * }}
 */
export function validateUploadedFiles(files) {
  if (!files || typeof files !== "object" || Array.isArray(files)) {
    throw createHttpError("Asset photo ('image') is required", 400);
  }

  const allowedFieldsSet = new Set(ALLOWED_FILE_FIELDS);
  let totalFiles = 0;

  for (const [fieldName, entries] of Object.entries(files)) {
    if (!allowedFieldsSet.has(fieldName)) {
      throw createHttpError(`Unexpected file field '${fieldName}'`, 400);
    }
    if (!Array.isArray(entries)) {
      throw createHttpError(`Invalid file list for field '${fieldName}'`, 400);
    }
    if (entries.length > 1) {
      throw createHttpError(
        `Only one file is allowed for field '${fieldName}'`,
        400
      );
    }
    totalFiles += entries.length;
  }

  if (totalFiles > MAX_FILES_PER_REQUEST) {
    throw createHttpError(
      `Maximum of ${MAX_FILES_PER_REQUEST} files allowed per request`,
      400
    );
  }

  const imageEntries = files.image || [];
  if (imageEntries.length !== 1) {
    throw createHttpError("Asset photo ('image') is required", 400);
  }

  const image = validateSingleFile(imageEntries[0], "image");
  const certificate =
    files.certificate && files.certificate.length === 1
      ? validateSingleFile(files.certificate[0], "certificate")
      : null;
  const inspectionReport =
    files.inspectionReport && files.inspectionReport.length === 1
      ? validateSingleFile(files.inspectionReport[0], "inspectionReport")
      : null;

  return { image, certificate, inspectionReport };
}
