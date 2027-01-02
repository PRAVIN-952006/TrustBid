/**
 * Local Secret Vault (localStorage + JSON backup export/import)
 *
 * Bid secrets (bid amount, passphrase and commitment hash) live only in this
 * browser's localStorage and in JSON backups the bidder exports by hand.
 * Nothing in this module talks to the backend, IPFS or any other service, and
 * no bid amount or passphrase is ever logged.
 *
 * Stored entry shape:
 *   {
 *     auctionId: string,
 *     bidder: string,            // checksummed Ethereum address
 *     bidAmountWei: string,      // decimal integer string, no precision loss
 *     secret: string,            // exactly as the bidder typed it
 *     commitment: string,        // 0x + 64 hex chars, lowercase
 *     timestamp: string,         // ISO 8601, when the secret was saved
 *     chainId: number | null,    // optional network identifier
 *     auctionHouse: string | null // optional AuctionHouse contract address
 *   }
 */
import { ethers } from "ethers";
import { computeBidCommitment, parseWeiAmount } from "./contractService.js";

export const SECRET_VAULT_STORAGE_KEY = "trustbid_secret_vault_v1";
export const SECRET_VAULT_BACKUP_TYPE = "trustbid-secret-vault";
export const SECRET_VAULT_BACKUP_VERSION = 1;

const COMMITMENT_PATTERN = /^0x[0-9a-fA-F]{64}$/;
const MAX_AUCTION_ID_LENGTH = 128;

/* ------------------------------------------------------------------ */
/* Storage access                                                      */
/* ------------------------------------------------------------------ */

function getStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    // localStorage can throw in restricted or private browsing contexts.
    return null;
  }
}

function writeVault(entries) {
  const storage = getStorage();
  if (!storage) {
    return false;
  }
  try {
    storage.setItem(SECRET_VAULT_STORAGE_KEY, JSON.stringify(entries));
    return true;
  } catch {
    // Quota exceeded or storage blocked: the caller reports it, nothing is lost.
    return false;
  }
}

const STORAGE_UNAVAILABLE_MESSAGE =
  "This browser is not allowing local storage, so bid secrets cannot be saved. Disable private browsing or allow site data and try again.";

/* ------------------------------------------------------------------ */
/* Normalisation helpers                                               */
/* ------------------------------------------------------------------ */

/**
 * Returns the checksummed form of an Ethereum address, or null when invalid.
 * Addresses are always compared case-insensitively via their lowercase form.
 */
export function normalizeBidderAddress(address) {
  if (typeof address !== "string") {
    return null;
  }
  const trimmed = address.trim();
  if (!ethers.isAddress(trimmed)) {
    return null;
  }
  return ethers.getAddress(trimmed);
}

function normalizeAuctionId(auctionId) {
  if (typeof auctionId === "number" && Number.isFinite(auctionId)) {
    return String(auctionId);
  }
  if (typeof auctionId !== "string") {
    return null;
  }
  const trimmed = auctionId.trim();
  if (!trimmed || trimmed.length > MAX_AUCTION_ID_LENGTH || /\s/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

const UNSIGNED_INT_STRING = /^\d+$/;

/**
 * Reads an optional chain ID without coercing anything. A non-negative integer
 * number or a string of digits (the two forms this app writes) is accepted;
 * booleans, arrays, objects, floats and hex strings are rejected instead of
 * being converted, so `true` can never become chain ID 1.
 */
function readChainId(value) {
  if (value === null || value === undefined || value === "") {
    return { provided: false, value: null, error: null };
  }
  if (typeof value === "number") {
    if (!Number.isInteger(value) || value < 0) {
      return { provided: true, value: null, error: "Chain ID must be a non-negative integer" };
    }
    return { provided: true, value, error: null };
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!UNSIGNED_INT_STRING.test(trimmed)) {
      return { provided: true, value: null, error: "Chain ID must be a non-negative integer" };
    }
    return { provided: true, value: Number(trimmed), error: null };
  }
  return { provided: true, value: null, error: "Chain ID must be a non-negative integer" };
}

function normalizeChainId(value) {
  return readChainId(value).value;
}

/**
 * Reads an optional timestamp without coercing anything: only a finite number
 * (epoch milliseconds) or a string is accepted, so `true` cannot become a date.
 */
function readTimestamp(value) {
  if (value === null || value === undefined || value === "") {
    return { provided: false, value: new Date().toISOString(), error: null };
  }
  let date = null;
  if (typeof value === "number") {
    if (Number.isFinite(value)) {
      date = new Date(value);
    }
  } else if (typeof value === "string") {
    date = new Date(value);
  }
  if (!date || Number.isNaN(date.getTime())) {
    return { provided: true, value: null, error: "Timestamp must be a valid date" };
  }
  return { provided: true, value: date.toISOString(), error: null };
}

/**
 * Identity of a saved secret: bidder + auction, plus the network and the
 * AuctionHouse deployment when the caller supplies them. Two entries with the
 * same key describe the same bid slot, so they can never both be stored.
 */
export function entryKey(entry) {
  return [
    entry.bidder.toLowerCase(),
    entry.auctionId,
    entry.chainId === null || entry.chainId === undefined ? "" : entry.chainId,
    entry.auctionHouse ? entry.auctionHouse.toLowerCase() : "",
  ].join("|");
}

function isSameBidSlot(a, b) {
  return entryKey(a) === entryKey(b);
}

function isSameBidPayload(a, b) {
  return (
    isSameBidSlot(a, b) &&
    a.bidAmountWei === b.bidAmountWei &&
    a.secret === b.secret &&
    a.commitment.toLowerCase() === b.commitment.toLowerCase()
  );
}

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

/**
 * Validates and normalises one bid secret.
 *
 * Options:
 *   requireCommitment - the entry must already carry a commitment hash; it is
 *     never generated (imported backups verify an existing hash, they do not
 *     create one)
 *   requireTimestamp  - the entry must already carry a timestamp
 *
 * Returns { valid, errors, entry } where entry is the normalised copy. This
 * function never throws: values the hash helper rejects become field errors.
 */
export function validateBidSecret(input, options = {}) {
  const { requireCommitment = false, requireTimestamp = false } = options;
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { valid: false, errors: { entry: "Bid secret must be an object" }, entry: null };
  }

  const errors = {};

  const auctionId = normalizeAuctionId(input.auctionId);
  if (!auctionId) {
    errors.auctionId = "Auction ID must be a non-empty value without spaces";
  }

  const bidder = normalizeBidderAddress(input.bidder);
  if (!bidder) {
    errors.bidder = "Bidder must be a valid Ethereum address";
  }

  let bidAmountWei = null;
  try {
    bidAmountWei = parseWeiAmount(input.bidAmountWei, "Bid amount").toString();
  } catch (err) {
    errors.bidAmountWei = err.message;
  }

  // The passphrase is kept exactly as entered; only emptiness is rejected.
  if (typeof input.secret !== "string" || input.secret.trim().length === 0) {
    errors.secret = "Secret passphrase must be a non-empty string";
  }

  const chain = readChainId(input.chainId);
  if (chain.error) {
    errors.chainId = chain.error;
  }
  const chainId = chain.value;

  let auctionHouse = null;
  if (
    input.auctionHouse !== null &&
    input.auctionHouse !== undefined &&
    input.auctionHouse !== ""
  ) {
    auctionHouse = normalizeBidderAddress(input.auctionHouse);
    if (!auctionHouse) {
      errors.auctionHouse = "AuctionHouse address must be a valid Ethereum address";
    }
  }

  const stamp = readTimestamp(input.timestamp);
  if (stamp.error) {
    errors.timestamp = stamp.error;
  } else if (!stamp.provided && requireTimestamp) {
    errors.timestamp = "Timestamp is required";
  }
  const timestamp = stamp.value;

  let commitment = null;
  const hasCommitment =
    input.commitment !== null && input.commitment !== undefined && input.commitment !== "";

  if (Object.keys(errors).length === 0) {
    let expected = null;
    try {
      // Recompute from the stored inputs so a tampered or stale hash is caught.
      expected = computeBidCommitment(bidAmountWei, input.secret, bidder);
    } catch {
      errors.commitment =
        "Commitment hash could not be computed from the bid amount, secret and bidder address";
    }

    if (!errors.commitment) {
      if (!hasCommitment) {
        if (requireCommitment) {
          errors.commitment = "Commitment hash is required";
        } else {
          commitment = expected;
        }
      } else if (typeof input.commitment !== "string" || !COMMITMENT_PATTERN.test(input.commitment.trim())) {
        errors.commitment = "Commitment must be a 32-byte hex hash";
      } else if (input.commitment.trim().toLowerCase() !== expected.toLowerCase()) {
        errors.commitment =
          "Commitment does not match the bid amount, secret and bidder address";
      } else {
        commitment = expected;
      }
    }
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors, entry: null };
  }

  return {
    valid: true,
    errors: {},
    entry: {
      auctionId,
      bidder,
      bidAmountWei,
      secret: input.secret,
      commitment,
      timestamp,
      chainId,
      auctionHouse,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Reading the vault                                                   */
/* ------------------------------------------------------------------ */

/**
 * Reads the vault without changing anything.
 *
 * - entries:     the readable, normalised entries
 * - rawEntries:  every stored record, including ones that failed validation,
 *                so callers can write back without dropping data
 * - unreadable:  true when the stored payload itself is not a JSON array
 * - invalidCount: stored records that could not be normalised
 */
export function readSecretVault() {
  const storage = getStorage();
  if (!storage) {
    return {
      available: false,
      entries: [],
      rawEntries: [],
      unreadable: false,
      invalidCount: 0,
      raw: null,
      message: STORAGE_UNAVAILABLE_MESSAGE,
    };
  }

  let raw;
  try {
    raw = storage.getItem(SECRET_VAULT_STORAGE_KEY);
  } catch {
    return {
      available: false,
      entries: [],
      rawEntries: [],
      unreadable: false,
      invalidCount: 0,
      raw: null,
      message: STORAGE_UNAVAILABLE_MESSAGE,
    };
  }

  const empty = { available: true, entries: [], rawEntries: [], unreadable: false, invalidCount: 0, raw };
  if (raw === null || raw.trim() === "") {
    return empty;
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {
      ...empty,
      unreadable: true,
      message:
        "The saved vault data in this browser is not valid JSON. Nothing has been deleted.",
    };
  }

  if (!Array.isArray(parsed)) {
    return {
      ...empty,
      unreadable: true,
      message:
        "The saved vault data in this browser is not a list of bid secrets. Nothing has been deleted.",
    };
  }

  const entries = [];
  let invalidCount = 0;
  for (const item of parsed) {
    let result;
    try {
      result = validateBidSecret(item, { requireCommitment: true, requireTimestamp: true });
    } catch {
      // A malformed record must never break the vault; it is kept untouched.
      result = null;
    }
    if (result && result.valid) {
      entries.push(result.entry);
    } else {
      invalidCount += 1;
    }
  }

  return { ...empty, entries, rawEntries: parsed, invalidCount };
}

/** Returns the readable bid secrets currently stored in this browser. */
export function getBidSecrets() {
  return readSecretVault().entries;
}

/**
 * Filters entries to one wallet, and to one network / AuctionHouse deployment
 * when those are supplied. Entries saved without a chain or contract stay
 * visible everywhere, so older secrets are never hidden by this filter.
 */
export function filterBidSecretsByWallet(entries, bidder, options = {}) {
  const wallet = normalizeBidderAddress(bidder);
  if (!wallet) {
    return [];
  }
  const target = wallet.toLowerCase();

  const hasChain =
    options.chainId !== null && options.chainId !== undefined && options.chainId !== "";
  const chainId = hasChain ? normalizeChainId(options.chainId) : null;

  const house = options.auctionHouse ? normalizeBidderAddress(options.auctionHouse) : null;

  return entries
    .filter((entry) => entry.bidder.toLowerCase() === target)
    .filter((entry) => !hasChain || chainId === null || entry.chainId === null || entry.chainId === chainId)
    .filter(
      (entry) =>
        !house ||
        entry.auctionHouse === null ||
        entry.auctionHouse.toLowerCase() === house.toLowerCase()
    )
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
}

/** Reads the vault and returns the entries that belong to one wallet. */
export function getBidSecretsForWallet(bidder, options = {}) {
  return filterBidSecretsByWallet(readSecretVault().entries, bidder, options);
}

/* ------------------------------------------------------------------ */
/* Writing the vault                                                   */
/* ------------------------------------------------------------------ */

/**
 * Saves one bid secret.
 *
 * Returns { ok, status, entry, message, errors } with status one of
 * "saved" | "duplicate" | "conflict" | "invalid" | "unreadable" | "write-failed".
 * An existing secret for the same bid slot is never overwritten: an identical
 * entry is reported as a duplicate and a different one as a conflict.
 */
export function saveBidSecret(input) {
  const validated = validateBidSecret(input);
  if (!validated.valid) {
    return {
      ok: false,
      status: "invalid",
      entry: null,
      errors: validated.errors,
      message: "That bid secret is incomplete or invalid and was not saved.",
    };
  }

  const vault = readSecretVault();
  if (!vault.available) {
    return { ok: false, status: "write-failed", entry: null, errors: {}, message: vault.message };
  }
  if (vault.unreadable) {
    return {
      ok: false,
      status: "unreadable",
      entry: null,
      errors: {},
      message: `${vault.message} Nothing was saved.`,
    };
  }

  const entry = validated.entry;
  const existing = vault.entries.filter((candidate) => isSameBidSlot(candidate, entry));

  if (existing.length > 0) {
    const identical = existing.find((candidate) => isSameBidPayload(candidate, entry));
    if (identical) {
      return {
        ok: true,
        status: "duplicate",
        entry: identical,
        errors: {},
        message: "This bid secret is already saved in the vault.",
      };
    }
    return {
      ok: false,
      status: "conflict",
      entry: existing[0],
      errors: {},
      message:
        "A different secret is already saved for this auction and wallet. Nothing was overwritten.",
    };
  }

  const next = [...vault.rawEntries, entry];
  if (!writeVault(next)) {
    return {
      ok: false,
      status: "write-failed",
      entry: null,
      errors: {},
      message:
        "The bid secret could not be written to local storage. Browser storage may be full or blocked.",
    };
  }

  return {
    ok: true,
    status: "saved",
    entry,
    errors: {},
    message: "Bid secret saved in this browser.",
  };
}

/* ------------------------------------------------------------------ */
/* JSON backup export                                                  */
/* ------------------------------------------------------------------ */

function pad(value) {
  return String(value).padStart(2, "0");
}

/** File name for a downloaded backup, e.g. trustbid-secret-vault-0x7099-11155111-20270102-131500.json */
export function buildBackupFileName(wallet, chainId, now = new Date()) {
  const short = typeof wallet === "string" && wallet.length >= 6 ? wallet.slice(0, 6) : "wallet";
  const network = normalizeChainId(chainId);
  const stamp = [
    now.getUTCFullYear(),
    pad(now.getUTCMonth() + 1),
    pad(now.getUTCDate()),
    "-",
    pad(now.getUTCHours()),
    pad(now.getUTCMinutes()),
    pad(now.getUTCSeconds()),
  ].join("");
  return `trustbid-secret-vault-${short}-${network ?? "unknown"}-${stamp}.json`;
}

/**
 * Builds the JSON backup document for one wallet.
 * Returns { ok, backup, json, filename, count, status, message }.
 */
export function buildSecretBackup({ bidder, chainId, auctionHouse, entries, now } = {}) {
  const wallet = normalizeBidderAddress(bidder);
  if (!wallet) {
    return {
      ok: false,
      status: "invalid-wallet",
      message: "Connect a wallet before downloading a secret backup.",
    };
  }

  const list = Array.isArray(entries)
    ? filterBidSecretsByWallet(entries, wallet, { chainId, auctionHouse })
    : getBidSecretsForWallet(wallet, { chainId, auctionHouse });

  if (list.length === 0) {
    return {
      ok: false,
      status: "empty",
      message: "There are no saved secrets for this wallet to export yet.",
    };
  }

  const backup = {
    type: SECRET_VAULT_BACKUP_TYPE,
    version: SECRET_VAULT_BACKUP_VERSION,
    exportedAt: (now ?? new Date()).toISOString(),
    wallet,
    chainId: normalizeChainId(chainId),
    auctionHouse: auctionHouse ? normalizeBidderAddress(auctionHouse) : null,
    entries: list.map((entry) => ({ ...entry })),
  };

  return {
    ok: true,
    status: "exported",
    backup,
    json: `${JSON.stringify(backup, null, 2)}\n`,
    filename: buildBackupFileName(wallet, chainId, now ?? new Date()),
    count: list.length,
    message: `Backup prepared with ${list.length} saved secret${list.length === 1 ? "" : "s"}.`,
  };
}

/* ------------------------------------------------------------------ */
/* JSON backup restore                                                 */
/* ------------------------------------------------------------------ */

/**
 * Validates a backup document (object or raw JSON text) without writing.
 * Every entry must be well formed and its commitment must match its amount,
 * secret and bidder, otherwise the whole file is rejected.
 */
export function parseSecretBackup(input) {
  let data = input;

  if (typeof input === "string") {
    try {
      data = JSON.parse(input);
    } catch {
      return { ok: false, errors: ["Backup file is not valid JSON"], backup: null };
    }
  }

  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, errors: ["Backup file must contain a JSON object"], backup: null };
  }

  const errors = [];

  if (data.type !== SECRET_VAULT_BACKUP_TYPE) {
    errors.push(`Backup file is not a TrustBid secret vault backup (expected type "${SECRET_VAULT_BACKUP_TYPE}")`);
  }

  // Only a real integer is a version; "1" or true are not coerced into one.
  const version = typeof data.version === "number" && Number.isInteger(data.version) ? data.version : null;
  if (version === null || version < 1) {
    errors.push("Backup file is missing a valid version");
  } else if (version > SECRET_VAULT_BACKUP_VERSION) {
    errors.push(
      `Backup file version ${version} is newer than this app supports (${SECRET_VAULT_BACKUP_VERSION})`
    );
  }

  const headerWallet =
    data.wallet !== undefined && data.wallet !== null ? normalizeBidderAddress(data.wallet) : null;
  if (data.wallet !== undefined && data.wallet !== null && !headerWallet) {
    errors.push("Backup file wallet is not a valid Ethereum address");
  }

  const headerChain = readChainId(data.chainId);
  if (headerChain.error) {
    errors.push(`Backup file chain ID is invalid: ${headerChain.error}`);
  }

  const hasHeaderHouse =
    data.auctionHouse !== undefined && data.auctionHouse !== null && data.auctionHouse !== "";
  const headerHouse = hasHeaderHouse ? normalizeBidderAddress(data.auctionHouse) : null;
  if (hasHeaderHouse && !headerHouse) {
    errors.push("Backup file AuctionHouse address is not a valid Ethereum address");
  }

  if (!Array.isArray(data.entries) || data.entries.length === 0) {
    errors.push("Backup file must contain a non-empty entries list");
  }

  if (errors.length > 0) {
    return { ok: false, errors, backup: null };
  }

  const entries = [];
  const entryErrors = [];

  data.entries.forEach((raw, index) => {
    let result;
    try {
      result = validateBidSecret(raw, { requireCommitment: true, requireTimestamp: true });
    } catch {
      result = null;
    }
    if (result && result.valid) {
      entries.push(result.entry);
    } else {
      const details = result
        ? Object.values(result.errors).join("; ")
        : "the entry could not be read";
      entryErrors.push(`Entry ${index + 1}: ${details}`);
    }
  });

  if (entryErrors.length > 0) {
    return { ok: false, errors: entryErrors, backup: null };
  }

  // The header describes one wallet on one network with one AuctionHouse
  // deployment, so every entry has to agree with it. An entry that leaves a
  // field out is not a contradiction; an entry that states a different value is.
  const consistencyErrors = [];
  entries.forEach((entry, index) => {
    if (headerWallet && entry.bidder.toLowerCase() !== headerWallet.toLowerCase()) {
      consistencyErrors.push(
        `Entry ${index + 1}: bidder ${entry.bidder} does not match the backup wallet ${headerWallet}`
      );
    }
    if (headerChain.value !== null && entry.chainId !== null && entry.chainId !== headerChain.value) {
      consistencyErrors.push(
        `Entry ${index + 1}: chain ID ${entry.chainId} does not match the backup chain ID ${headerChain.value}`
      );
    }
    if (headerHouse && entry.auctionHouse && entry.auctionHouse.toLowerCase() !== headerHouse.toLowerCase()) {
      consistencyErrors.push(
        `Entry ${index + 1}: AuctionHouse ${entry.auctionHouse} does not match the backup AuctionHouse ${headerHouse}`
      );
    }
  });

  if (consistencyErrors.length > 0) {
    return { ok: false, errors: consistencyErrors, backup: null };
  }

  return {
    ok: true,
    errors: [],
    backup: {
      type: data.type,
      version,
      exportedAt: data.exportedAt ?? null,
      wallet: headerWallet,
      chainId: headerChain.value,
      auctionHouse: headerHouse,
      entries,
    },
  };
}

/**
 * Restores a backup into the vault.
 *
 * Nothing is written unless the whole file validates. Existing entries are
 * never overwritten: identical ones count as duplicates, differing ones as
 * conflicts and are left untouched. Unreadable stored records are preserved.
 *
 * Returns { ok, status, added, duplicates, conflicts, errors, message }.
 */
export function restoreSecretBackup(input) {
  const parsed = parseSecretBackup(input);

  if (!parsed.ok) {
    return {
      ok: false,
      status: "invalid-backup",
      added: 0,
      duplicates: 0,
      conflicts: [],
      errors: parsed.errors,
      message: "That backup was rejected. Nothing in the vault was changed.",
    };
  }

  const vault = readSecretVault();
  if (!vault.available) {
    return {
      ok: false,
      status: "write-failed",
      added: 0,
      duplicates: 0,
      conflicts: [],
      errors: [vault.message],
      message: vault.message,
    };
  }
  if (vault.unreadable) {
    return {
      ok: false,
      status: "unreadable",
      added: 0,
      duplicates: 0,
      conflicts: [],
      errors: [vault.message],
      message: `${vault.message} The backup was not restored.`,
    };
  }

  const next = [...vault.rawEntries];
  const known = [...vault.entries];
  let added = 0;
  let duplicates = 0;
  const conflicts = [];

  for (const entry of parsed.backup.entries) {
    const matches = known.filter((candidate) => isSameBidSlot(candidate, entry));
    if (matches.length > 0) {
      if (matches.some((candidate) => isSameBidPayload(candidate, entry))) {
        duplicates += 1;
      } else {
        conflicts.push({
          auctionId: entry.auctionId,
          bidder: entry.bidder,
          message: "A different secret is already saved for this auction and wallet",
        });
      }
      continue;
    }
    next.push(entry);
    known.push(entry);
    added += 1;
  }

  if (added > 0 && !writeVault(next)) {
    return {
      ok: false,
      status: "write-failed",
      added: 0,
      duplicates: 0,
      conflicts: [],
      errors: ["The restored secrets could not be written to local storage"],
      message:
        "Restored secrets could not be written to local storage. Browser storage may be full or blocked.",
    };
  }

  const parts = [];
  parts.push(`${added} secret${added === 1 ? "" : "s"} restored`);
  if (duplicates > 0) {
    parts.push(`${duplicates} already in the vault`);
  }
  if (conflicts.length > 0) {
    parts.push(`${conflicts.length} left untouched because the vault already holds a different secret for that auction`);
  }

  return {
    ok: true,
    status: added > 0 ? "restored" : "unchanged",
    added,
    duplicates,
    conflicts,
    errors: [],
    message: `${parts.join(", ")}.`,
  };
}
