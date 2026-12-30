import test, { describe, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

import app from "../src/server.js";
import {
  isValidIpfsCid,
  pinFileToIPFS,
  pinJSONToIPFS,
  unpinFromIPFS,
} from "../src/utils/pinata.js";
import {
  MAX_FILE_SIZE_BYTES,
  MAX_TEXT_FIELD_SIZE_BYTES,
  detectFileSignature,
  sanitizeFileName,
  validateSingleFile,
} from "../src/utils/fileValidation.js";

const ipfsUri = (cid) => `ipfs:${"//"}` + cid;
const localBaseUrl = (port) => `http:${"//"}127.0.0.1:${port}`;

// Realistic valid base58btc CIDv0 (46 chars) & base32 CIDv1 (59 chars) fixtures
const CID_FILE_1 = "QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG";
const CID_FILE_2 = "QmZTR5bcpQD7cFgTorqxZDYagn1Wqgfbd2ud9QqGPAkK2V";
const CID_FILE_3 = "QmSoLPppuBtQSGwKDZT2M73ULpjvfd3aZ6ha4oFGL1KrGM";
const CID_META_1 = "QmPZ9gcCEpqKTo6aq61g2nXGUhM4iCL3ewB6LDXZCtioEB";
const CID_META_V1 =
  "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";

// Valid minimal magic-byte payloads
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const WEBP_BYTES = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56,
  0x50, 0x38, 0x20,
]);
const PDF_BYTES = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n");

const TEST_JWT = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test_secret_token_xyz";

function makeJsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("fileValidation helpers", () => {
  test("detectFileSignature identifies JPEG, PNG, WebP, and PDF magic bytes", () => {
    assert.equal(detectFileSignature(JPEG_BYTES), "image/jpeg");
    assert.equal(detectFileSignature(PNG_BYTES), "image/png");
    assert.equal(detectFileSignature(WEBP_BYTES), "image/webp");
    assert.equal(detectFileSignature(PDF_BYTES), "application/pdf");
    assert.equal(detectFileSignature(Buffer.from("plain text")), null);
    assert.equal(detectFileSignature(Buffer.alloc(0)), null);
    assert.equal(
      detectFileSignature(Buffer.from("RIFF\x00\x00\x00\x00WAVEfmt ")),
      null
    );
  });

  test("sanitizeFileName strips path traversal and unsafe characters", () => {
    assert.equal(sanitizeFileName("../../etc/passwd.png"), "passwd.png");
    assert.equal(sanitizeFileName("..\\..\\Windows\\win.jpg"), "win.jpg");
    assert.equal(sanitizeFileName("my photo (1).jpg"), "my_photo__1_.jpg");
    assert.equal(sanitizeFileName("", "fallback.png"), "fallback.png");
  });

  test("validateSingleFile normalizes MIME parameters and rejects null bytes in filename", () => {
    const valid = validateSingleFile(
      {
        buffer: JPEG_BYTES,
        size: JPEG_BYTES.length,
        originalname: "photo.jpg",
        mimetype: "image/jpeg; charset=binary",
      },
      "image"
    );
    assert.equal(valid.mimeType, "image/jpeg");
    assert.equal(valid.fileName, "photo.jpg");

    assert.throws(
      () =>
        validateSingleFile(
          {
            buffer: PNG_BYTES,
            size: PNG_BYTES.length,
            originalname: "bad\0name.png",
            mimetype: "image/png",
          },
          "image"
        ),
      (err) => err.status === 400
    );
  });
});

describe("pinata utility unit tests", () => {
  const originalJwt = process.env.PINATA_JWT;

  beforeEach(() => {
    process.env.PINATA_JWT = TEST_JWT;
  });

  afterEach(() => {
    if (originalJwt === undefined) {
      delete process.env.PINATA_JWT;
    } else {
      process.env.PINATA_JWT = originalJwt;
    }
  });

  test("isValidIpfsCid accepts valid CIDv0/CIDv1 and rejects malformed CIDs", () => {
    assert.equal(isValidIpfsCid(CID_FILE_1), true);
    assert.equal(isValidIpfsCid(CID_META_V1), true);
    assert.equal(isValidIpfsCid("QmShort"), false);
    assert.equal(isValidIpfsCid("../evil"), false);
    assert.equal(isValidIpfsCid(""), false);
    assert.equal(isValidIpfsCid(null), false);
  });

  test("pinFileToIPFS pins file with Bearer JWT and returns CID", async () => {
    let capturedUrl = "";
    let capturedAuth = "";
    let capturedBody = null;

    const mockFetch = async (url, init) => {
      capturedUrl = String(url);
      capturedAuth = init.headers.Authorization;
      capturedBody = init.body;
      return makeJsonResponse({ IpfsHash: CID_FILE_1 });
    };

    const cid = await pinFileToIPFS(PNG_BYTES, "watch.png", {
      mimeType: "image/png",
      fetchImpl: mockFetch,
    });

    assert.equal(cid, CID_FILE_1);
    assert.equal(new URL(capturedUrl).hostname, "api.pinata.cloud");
    assert.equal(new URL(capturedUrl).pathname, "/pinning/pinFileToIPFS");
    assert.equal(capturedAuth, `Bearer ${TEST_JWT}`);
    assert.ok(capturedBody instanceof FormData);
  });

  test("pinJSONToIPFS pins metadata JSON and returns CIDv1", async () => {
    let capturedPayload = null;
    const mockFetch = async (_url, init) => {
      capturedPayload = JSON.parse(init.body);
      return makeJsonResponse({ IpfsHash: CID_META_V1 });
    };

    const metadata = {
      name: "Rolex Submariner",
      description: "Certified vintage diver watch",
      image: ipfsUri(CID_FILE_1),
      certificate: null,
      inspectionReport: null,
    };

    const cid = await pinJSONToIPFS(metadata, { fetchImpl: mockFetch });
    assert.equal(cid, CID_META_V1);
    assert.deepEqual(capturedPayload.pinataContent, metadata);
  });

  test("rejects malformed CID returned by Pinata with 502", async () => {
    const mockFetch = async () =>
      makeJsonResponse({ IpfsHash: "not-a-valid-cid" });

    await assert.rejects(
      () => pinFileToIPFS(PNG_BYTES, "a.png", { fetchImpl: mockFetch }),
      (err) => err.status === 502 && err.message.includes("valid CID")
    );
  });

  test("rejects missing or placeholder PINATA_JWT with 500", async () => {
    delete process.env.PINATA_JWT;
    await assert.rejects(
      () => pinFileToIPFS(PNG_BYTES, "a.png"),
      (err) => err.status === 500 && !err.message.includes(TEST_JWT)
    );

    process.env.PINATA_JWT = "your_pinata_jwt_token_here";
    await assert.rejects(
      () => pinJSONToIPFS({ name: "x" }),
      (err) => err.status === 500
    );
  });

  test("handles 401/403 invalid credentials without leaking JWT", async () => {
    const mockFetch = async () =>
      makeJsonResponse({ error: `Invalid token ${TEST_JWT}` }, 401);

    await assert.rejects(
      () => pinFileToIPFS(PNG_BYTES, "a.png", { fetchImpl: mockFetch }),
      (err) =>
        err.status === 502 &&
        err.message.includes("authentication failed") &&
        !err.message.includes(TEST_JWT)
    );
  });

  test("handles Pinata API timeout during headers and during stalled body read with 504", async () => {
    const stalledHeadersFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => {
          const abortErr = new Error("Aborted");
          abortErr.name = "AbortError";
          reject(abortErr);
        });
      });

    await assert.rejects(
      () =>
        pinJSONToIPFS(
          { name: "SlowHeaders" },
          { timeoutMs: 25, fetchImpl: stalledHeadersFetch }
        ),
      (err) => err.status === 504 && err.message.includes("timed out")
    );

    const stalledBodyFetch = async (_url, init) => ({
      ok: true,
      status: 200,
      json: () =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () => {
            const abortErr = new Error("Body read aborted");
            abortErr.name = "AbortError";
            reject(abortErr);
          });
        }),
    });

    await assert.rejects(
      () =>
        pinJSONToIPFS(
          { name: "SlowBody" },
          { timeoutMs: 25, fetchImpl: stalledBodyFetch }
        ),
      (err) => err.status === 504 && err.message.includes("timed out")
    );
  });

  test("redacts JWT from network error messages", async () => {
    const mockFetch = async () => {
      throw new Error(`Request failed with Bearer ${TEST_JWT}`);
    };

    await assert.rejects(
      () => pinFileToIPFS(JPEG_BYTES, "a.jpg", { fetchImpl: mockFetch }),
      (err) => err.status === 502 && !err.message.includes(TEST_JWT)
    );
  });

  test("unpinFromIPFS sends DELETE for valid CIDs and swallows errors safely", async () => {
    let method = "";
    const ok = await unpinFromIPFS(CID_FILE_1, {
      fetchImpl: async (_url, init) => {
        method = init.method;
        return new Response(null, { status: 200 });
      },
    });
    assert.equal(ok, true);
    assert.equal(method, "DELETE");

    const invalidOk = await unpinFromIPFS("invalid-cid");
    assert.equal(invalidOk, false);

    const failOk = await unpinFromIPFS(CID_FILE_1, {
      fetchImpl: async () => {
        throw new Error("network down");
      },
    });
    assert.equal(failOk, false);
  });
});

describe("POST /api/v1/ipfs/upload integration tests", () => {
  let server;
  let baseUrl;
  const originalFetch = globalThis.fetch;
  const originalJwt = process.env.PINATA_JWT;

  before(async () => {
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    baseUrl = localBaseUrl(port);
  });

  after(async () => {
    globalThis.fetch = originalFetch;
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    process.env.PINATA_JWT = TEST_JWT;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalJwt === undefined) {
      delete process.env.PINATA_JWT;
    } else {
      process.env.PINATA_JWT = originalJwt;
    }
  });

  function installPinataMock(handler) {
    globalThis.fetch = (url, init) => {
      const parsed = new URL(String(url));
      if (parsed.hostname === "api.pinata.cloud") {
        return handler(parsed.pathname, init);
      }
      return originalFetch(url, init);
    };
  }

  test("uploads image + certificate + inspectionReport concurrently and pins ERC-721 metadata", async () => {
    const cidsByFilename = {
      "watch.jpg": CID_FILE_1,
      "cert.pdf": CID_FILE_2,
      "report.webp": CID_FILE_3,
    };
    let pinnedMetadata = null;

    installPinataMock(async (pathname, init) => {
      if (pathname.endsWith("/pinFileToIPFS")) {
        const meta = JSON.parse(init.body.get("pinataMetadata"));
        return makeJsonResponse({ IpfsHash: cidsByFilename[meta.name] });
      }
      if (pathname.endsWith("/pinJSONToIPFS")) {
        pinnedMetadata = JSON.parse(init.body).pinataContent;
        return makeJsonResponse({ IpfsHash: CID_META_1 });
      }
      throw new Error(`Unexpected Pinata path: ${pathname}`);
    });

    const form = new FormData();
    form.append("name", "  Vintage Omega Seamaster  ");
    form.append("description", "  1968 stainless steel watch in mint condition.  ");
    form.append("image", new Blob([JPEG_BYTES], { type: "image/jpeg" }), "watch.jpg");
    form.append("certificate", new Blob([PDF_BYTES], { type: "application/pdf" }), "cert.pdf");
    form.append(
      "inspectionReport",
      new Blob([WEBP_BYTES], { type: "image/webp" }),
      "report.webp"
    );

    const res = await originalFetch(`${baseUrl}/api/v1/ipfs/upload`, {
      method: "POST",
      body: form,
    });
    const body = await res.json();

    assert.equal(res.status, 201);
    assert.deepEqual(body, {
      status: "success",
      metadataCID: CID_META_1,
      metadataURI: ipfsUri(CID_META_1),
    });
    assert.deepEqual(pinnedMetadata, {
      name: "Vintage Omega Seamaster",
      description: "1968 stainless steel watch in mint condition.",
      image: ipfsUri(CID_FILE_1),
      certificate: ipfsUri(CID_FILE_2),
      inspectionReport: ipfsUri(CID_FILE_3),
    });
  });

  test("uploads image-only bundle with null optional documents in ERC-721 metadata", async () => {
    let pinnedMetadata = null;

    installPinataMock(async (pathname, init) => {
      if (pathname.endsWith("/pinFileToIPFS")) {
        return makeJsonResponse({ IpfsHash: CID_FILE_1 });
      }
      if (pathname.endsWith("/pinJSONToIPFS")) {
        pinnedMetadata = JSON.parse(init.body).pinataContent;
        return makeJsonResponse({ IpfsHash: CID_META_V1 });
      }
      throw new Error(`Unexpected Pinata path: ${pathname}`);
    });

    const form = new FormData();
    form.append("name", "A".repeat(100));
    form.append("description", "B".repeat(2000));
    form.append("image", new Blob([PNG_BYTES], { type: "image/png" }), "asset.png");

    const res = await originalFetch(`${baseUrl}/api/v1/ipfs/upload`, {
      method: "POST",
      body: form,
    });
    const body = await res.json();

    assert.equal(res.status, 201);
    assert.equal(body.metadataCID, CID_META_V1);
    assert.equal(body.metadataURI, ipfsUri(CID_META_V1));
    assert.equal(pinnedMetadata.certificate, null);
    assert.equal(pinnedMetadata.inspectionReport, null);
  });

  test("rejects non-multipart request with 400", async () => {
    const res = await originalFetch(`${baseUrl}/api/v1/ipfs/upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Item", description: "Desc" }),
    });
    assert.equal(res.status, 400);
  });

  test("rejects missing image, whitespace, over-length, duplicate, null-byte, and oversized text fields with 400", async () => {
    const missingImg = new FormData();
    missingImg.append("name", "Watch");
    missingImg.append("description", "Authentic watch");
    const r1 = await originalFetch(`${baseUrl}/api/v1/ipfs/upload`, {
      method: "POST",
      body: missingImg,
    });
    assert.equal(r1.status, 400);

    const blankName = new FormData();
    blankName.append("name", "    ");
    blankName.append("description", "Valid description");
    blankName.append("image", new Blob([PNG_BYTES], { type: "image/png" }), "a.png");
    const r2 = await originalFetch(`${baseUrl}/api/v1/ipfs/upload`, {
      method: "POST",
      body: blankName,
    });
    assert.equal(r2.status, 400);

    const longName = new FormData();
    longName.append("name", "X".repeat(101));
    longName.append("description", "Valid description");
    longName.append("image", new Blob([PNG_BYTES], { type: "image/png" }), "a.png");
    const r3 = await originalFetch(`${baseUrl}/api/v1/ipfs/upload`, {
      method: "POST",
      body: longName,
    });
    assert.equal(r3.status, 400);

    const longDesc = new FormData();
    longDesc.append("name", "Valid Name");
    longDesc.append("description", "Y".repeat(2001));
    longDesc.append("image", new Blob([PNG_BYTES], { type: "image/png" }), "a.png");
    const r4 = await originalFetch(`${baseUrl}/api/v1/ipfs/upload`, {
      method: "POST",
      body: longDesc,
    });
    assert.equal(r4.status, 400);

    const dupName = new FormData();
    dupName.append("name", "Watch 1");
    dupName.append("name", "Watch 2");
    dupName.append("description", "Valid description");
    dupName.append("image", new Blob([PNG_BYTES], { type: "image/png" }), "a.png");
    const r5 = await originalFetch(`${baseUrl}/api/v1/ipfs/upload`, {
      method: "POST",
      body: dupName,
    });
    assert.equal(r5.status, 400);
    const r5Body = await r5.json();
    assert.match(r5Body.message, /Duplicate 'name'/);

    const nullByte = new FormData();
    nullByte.append("name", "Watch\0Spoof");
    nullByte.append("description", "Valid description");
    nullByte.append("image", new Blob([PNG_BYTES], { type: "image/png" }), "a.png");
    const r6 = await originalFetch(`${baseUrl}/api/v1/ipfs/upload`, {
      method: "POST",
      body: nullByte,
    });
    assert.equal(r6.status, 400);

    const hugeText = new FormData();
    hugeText.append("name", "Watch");
    hugeText.append("description", "Z".repeat(MAX_TEXT_FIELD_SIZE_BYTES + 10));
    hugeText.append("image", new Blob([PNG_BYTES], { type: "image/png" }), "a.png");
    const r7 = await originalFetch(`${baseUrl}/api/v1/ipfs/upload`, {
      method: "POST",
      body: hugeText,
    });
    assert.equal(r7.status, 400);

    const extraText = new FormData();
    extraText.append("name", "Watch");
    extraText.append("description", "Valid description");
    extraText.append("certificate", "not-a-file-string");
    extraText.append("image", new Blob([PNG_BYTES], { type: "image/png" }), "a.png");
    const r8 = await originalFetch(`${baseUrl}/api/v1/ipfs/upload`, {
      method: "POST",
      body: extraText,
    });
    assert.equal(r8.status, 400);
    const r8Body = await r8.json();
    assert.match(r8Body.message, /Unexpected text field 'certificate'/);
  });

  test("rejects spoofed magic bytes, PDF in image field, empty files, and oversized files with 400", async () => {
    const spoofed = new FormData();
    spoofed.append("name", "Watch");
    spoofed.append("description", "Desc");
    spoofed.append(
      "image",
      new Blob([Buffer.from("not actually a png")], { type: "image/png" }),
      "fake.png"
    );
    const r1 = await originalFetch(`${baseUrl}/api/v1/ipfs/upload`, {
      method: "POST",
      body: spoofed,
    });
    assert.equal(r1.status, 400);

    const pdfAsImg = new FormData();
    pdfAsImg.append("name", "Watch");
    pdfAsImg.append("description", "Desc");
    pdfAsImg.append("image", new Blob([PDF_BYTES], { type: "application/pdf" }), "doc.pdf");
    const r2 = await originalFetch(`${baseUrl}/api/v1/ipfs/upload`, {
      method: "POST",
      body: pdfAsImg,
    });
    assert.equal(r2.status, 400);

    const emptyFile = new FormData();
    emptyFile.append("name", "Watch");
    emptyFile.append("description", "Desc");
    emptyFile.append("image", new Blob([Buffer.alloc(0)], { type: "image/png" }), "empty.png");
    const r3 = await originalFetch(`${baseUrl}/api/v1/ipfs/upload`, {
      method: "POST",
      body: emptyFile,
    });
    assert.equal(r3.status, 400);

    const oversized = Buffer.alloc(MAX_FILE_SIZE_BYTES + 1, 0x00);
    PNG_BYTES.copy(oversized, 0);
    const bigForm = new FormData();
    bigForm.append("name", "Watch");
    bigForm.append("description", "Desc");
    bigForm.append("image", new Blob([oversized], { type: "image/png" }), "huge.png");
    const r4 = await originalFetch(`${baseUrl}/api/v1/ipfs/upload`, {
      method: "POST",
      body: bigForm,
    });
    assert.equal(r4.status, 400);
  });

  test("rejects unexpected file fields and duplicate file fields with 400", async () => {
    const unexpected = new FormData();
    unexpected.append("name", "Watch");
    unexpected.append("description", "Desc");
    unexpected.append("image", new Blob([PNG_BYTES], { type: "image/png" }), "a.png");
    unexpected.append("extraDoc", new Blob([PDF_BYTES], { type: "application/pdf" }), "x.pdf");
    const r1 = await originalFetch(`${baseUrl}/api/v1/ipfs/upload`, {
      method: "POST",
      body: unexpected,
    });
    assert.equal(r1.status, 400);

    const dup = new FormData();
    dup.append("name", "Watch");
    dup.append("description", "Desc");
    dup.append("image", new Blob([PNG_BYTES], { type: "image/png" }), "a.png");
    dup.append("image", new Blob([JPEG_BYTES], { type: "image/jpeg" }), "b.jpg");
    const r2 = await originalFetch(`${baseUrl}/api/v1/ipfs/upload`, {
      method: "POST",
      body: dup,
    });
    assert.equal(r2.status, 400);
  });

  test("rolls back ALL succeeded sibling pins when one parallel file pin fails", async () => {
    const unpinnedCids = [];

    installPinataMock(async (pathname, init) => {
      if (pathname.endsWith("/pinFileToIPFS")) {
        const meta = JSON.parse(init.body.get("pinataMetadata"));
        if (meta.name === "a.png") {
          return makeJsonResponse({ IpfsHash: CID_FILE_1 });
        }
        if (meta.name === "r.webp") {
          return makeJsonResponse({ IpfsHash: CID_FILE_3 });
        }
        return makeJsonResponse({ error: `Pinata failure for ${TEST_JWT}` }, 500);
      }
      if (pathname.includes("/pinning/unpin/") && init.method === "DELETE") {
        unpinnedCids.push(pathname.split("/").pop());
        return new Response(null, { status: 200 });
      }
      throw new Error(`Unexpected Pinata path: ${pathname}`);
    });

    const form = new FormData();
    form.append("name", "Watch");
    form.append("description", "Desc");
    form.append("image", new Blob([PNG_BYTES], { type: "image/png" }), "a.png");
    form.append("certificate", new Blob([PDF_BYTES], { type: "application/pdf" }), "c.pdf");
    form.append(
      "inspectionReport",
      new Blob([WEBP_BYTES], { type: "image/webp" }),
      "r.webp"
    );

    const res = await originalFetch(`${baseUrl}/api/v1/ipfs/upload`, {
      method: "POST",
      body: form,
    });
    const body = await res.json();

    assert.equal(res.status, 502);
    assert.equal(body.status, "error");
    assert.ok(!JSON.stringify(body).includes(TEST_JWT));
    assert.deepEqual(unpinnedCids.sort(), [CID_FILE_1, CID_FILE_3].sort());

    const health = await originalFetch(`${baseUrl}/api/v1/health`);
    assert.equal(health.status, 200);
  });

  test("rolls back all 3 pinned file CIDs when metadata JSON pinning fails", async () => {
    const unpinnedCids = [];
    const cidsByFilename = {
      "a.png": CID_FILE_1,
      "c.pdf": CID_FILE_2,
      "r.webp": CID_FILE_3,
    };

    installPinataMock(async (pathname, init) => {
      if (pathname.endsWith("/pinFileToIPFS")) {
        const meta = JSON.parse(init.body.get("pinataMetadata"));
        return makeJsonResponse({ IpfsHash: cidsByFilename[meta.name] });
      }
      if (pathname.endsWith("/pinJSONToIPFS")) {
        return makeJsonResponse({ error: "Metadata pin failed" }, 500);
      }
      if (pathname.includes("/pinning/unpin/") && init.method === "DELETE") {
        unpinnedCids.push(pathname.split("/").pop());
        return new Response(null, { status: 200 });
      }
      throw new Error(`Unexpected Pinata path: ${pathname}`);
    });

    const form = new FormData();
    form.append("name", "Watch");
    form.append("description", "Desc");
    form.append("image", new Blob([PNG_BYTES], { type: "image/png" }), "a.png");
    form.append("certificate", new Blob([PDF_BYTES], { type: "application/pdf" }), "c.pdf");
    form.append(
      "inspectionReport",
      new Blob([WEBP_BYTES], { type: "image/webp" }),
      "r.webp"
    );

    const res = await originalFetch(`${baseUrl}/api/v1/ipfs/upload`, {
      method: "POST",
      body: form,
    });
    const body = await res.json();

    assert.equal(res.status, 502);
    assert.equal(body.status, "error");
    assert.deepEqual(
      unpinnedCids.sort(),
      [CID_FILE_1, CID_FILE_2, CID_FILE_3].sort()
    );
  });
});
