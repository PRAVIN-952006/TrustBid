import { createHttpError, sanitizeFileName } from "./fileValidation.js";

const PINATA_PIN_FILE_URL = "https://api.pinata.cloud/pinning/pinFileToIPFS";
const PINATA_PIN_JSON_URL = "https://api.pinata.cloud/pinning/pinJSONToIPFS";
const PINATA_UNPIN_BASE_URL = "https://api.pinata.cloud/pinning/unpin";

const DEFAULT_TIMEOUT_MS = 15_000;
const PLACEHOLDER_JWT = "your_pinata_jwt_token_here";

function getPinataJwt() {
  const jwt =
    typeof process.env.PINATA_JWT === "string"
      ? process.env.PINATA_JWT.trim()
      : "";
  if (!jwt || jwt === PLACEHOLDER_JWT) {
    throw createHttpError(
      "Pinata service is not configured: PINATA_JWT environment variable is missing",
      500
    );
  }
  return jwt;
}

function getTimeoutMs(overrideMs) {
  if (Number.isFinite(overrideMs) && overrideMs > 0) {
    return overrideMs;
  }
  const envMs = Number(process.env.PINATA_TIMEOUT_MS);
  if (Number.isFinite(envMs) && envMs > 0) {
    return envMs;
  }
  return DEFAULT_TIMEOUT_MS;
}

function sanitizeMessage(text, jwt) {
  let clean = typeof text === "string" ? text : "";
  if (jwt) {
    clean = clean.split(jwt).join("[REDACTED]");
  }
  return clean.replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]").trim();
}

async function performPinataRequest(url, init, { jwt, timeoutMs, fetchImpl }) {
  const fetchFn = fetchImpl || globalThis.fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  try {
    response = await fetchFn(url, {
      ...init,
      headers: {
        ...(init.headers || {}),
        Authorization: `Bearer ${jwt}`,
      },
      signal: controller.signal,
    });
  } catch (err) {
    if (err && (err.name === "AbortError" || err.name === "TimeoutError")) {
      throw createHttpError("Pinata API request timed out", 504);
    }
    const safeDetail = sanitizeMessage(err?.message || "Network error", jwt);
    throw createHttpError(
      `Failed to communicate with Pinata API: ${safeDetail}`,
      502
    );
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw createHttpError("Pinata authentication failed: invalid credentials", 502);
    }
    if (response.status === 429) {
      throw createHttpError("Pinata API rate limit exceeded", 503);
    }

    let detail = "";
    try {
      const text = await response.text();
      if (text) {
        try {
          const parsed = JSON.parse(text);
          detail =
            parsed?.error?.reason ||
            parsed?.error?.details ||
            (typeof parsed?.error === "string" ? parsed.error : "") ||
            parsed?.message ||
            text;
        } catch {
          detail = text;
        }
      }
    } catch {
      detail = "";
    }

    const safeDetail = sanitizeMessage(detail, jwt).slice(0, 200);
    const suffix = safeDetail ? `: ${safeDetail}` : "";
    throw createHttpError(
      `Pinata upload failed with status ${response.status}${suffix}`,
      502
    );
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw createHttpError("Pinata API returned an invalid JSON response", 502);
  }

  const cid = typeof data?.IpfsHash === "string" ? data.IpfsHash.trim() : "";
  if (!cid) {
    throw createHttpError("Pinata API response did not include a valid CID", 502);
  }

  return cid;
}

/**
 * Pin a file buffer to IPFS via Pinata and return its CID (IpfsHash).
 *
 * @param {Buffer} buffer
 * @param {string} fileName
 * @param {{ mimeType?: string, timeoutMs?: number, fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<string>}
 */
export async function pinFileToIPFS(buffer, fileName, options = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw createHttpError("Cannot pin an empty or invalid file buffer", 400);
  }

  const jwt = getPinataJwt();
  const safeName = sanitizeFileName(fileName, "file");
  const mimeType = options.mimeType || "application/octet-stream";

  const formData = new FormData();
  const blob = new Blob([buffer], { type: mimeType });
  formData.append("file", blob, safeName);
  formData.append("pinataMetadata", JSON.stringify({ name: safeName }));

  return performPinataRequest(
    PINATA_PIN_FILE_URL,
    {
      method: "POST",
      body: formData,
    },
    {
      jwt,
      timeoutMs: getTimeoutMs(options.timeoutMs),
      fetchImpl: options.fetchImpl,
    }
  );
}

/**
 * Pin a JSON object to IPFS via Pinata and return its CID (IpfsHash).
 *
 * @param {Record<string, unknown>} jsonBody
 * @param {{ name?: string, timeoutMs?: number, fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<string>}
 */
export async function pinJSONToIPFS(jsonBody, options = {}) {
  if (!jsonBody || typeof jsonBody !== "object" || Array.isArray(jsonBody)) {
    throw createHttpError("Metadata JSON body must be a plain object", 400);
  }

  const jwt = getPinataJwt();
  const payload = {
    pinataMetadata: {
      name: sanitizeFileName(
        options.name ||
          (typeof jsonBody.name === "string"
            ? `${jsonBody.name}-metadata.json`
            : "metadata.json"),
        "metadata.json"
      ),
    },
    pinataContent: jsonBody,
  };

  return performPinataRequest(
    PINATA_PIN_JSON_URL,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    },
    {
      jwt,
      timeoutMs: getTimeoutMs(options.timeoutMs),
      fetchImpl: options.fetchImpl,
    }
  );
}

/**
 * Best-effort unpin of an already-pinned CID when a multi-file upload fails mid-way.
 * Never throws; swallows cleanup errors so the primary error is preserved.
 *
 * @param {string} cid
 * @param {{ timeoutMs?: number, fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<boolean>}
 */
export async function unpinFromIPFS(cid, options = {}) {
  if (typeof cid !== "string" || !cid.trim()) {
    return false;
  }

  let jwt;
  try {
    jwt = getPinataJwt();
  } catch {
    return false;
  }

  const fetchFn = options.fetchImpl || globalThis.fetch;
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    Math.min(getTimeoutMs(options.timeoutMs), 5_000)
  );

  try {
    const res = await fetchFn(
      `${PINATA_UNPIN_BASE_URL}/${encodeURIComponent(cid.trim())}`,
      {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${jwt}`,
        },
        signal: controller.signal,
      }
    );
    return Boolean(res?.ok);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
