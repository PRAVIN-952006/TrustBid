import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { computeBidCommitment } from "./contractService.js";
import {
  SECRET_VAULT_STORAGE_KEY,
  buildBackupFileName,
  buildSecretBackup,
  filterBidSecretsByWallet,
  getBidSecrets,
  getBidSecretsForWallet,
  parseSecretBackup,
  readSecretVault,
  restoreSecretBackup,
  saveBidSecret,
  validateBidSecret,
} from "./secretVault.js";

const WALLET_A = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const WALLET_B = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
const AUCTION_HOUSE = "0x90F79bf6EB2c4f870365E785982E1f101E93b906";

// Verified against contracts/contracts/CommitmentHashVerifier.sol (same vector
// used by contractService.test.js).
const KNOWN_COMMITMENT = "0x4c65fead176773af5a248a41cce057e6841b8162220c128bb531af71e3e5eeef";
const SECOND_COMMITMENT = "0x71cfca0bb5d0d66179274f929fce30c4585a3e81f50119f3b573a102ca889679";

class MemoryStorage {
  #store = new Map();

  getItem(key) {
    return this.#store.has(key) ? this.#store.get(key) : null;
  }

  setItem(key, value) {
    this.#store.set(String(key), String(value));
  }

  removeItem(key) {
    this.#store.delete(key);
  }

  clear() {
    this.#store.clear();
  }

  key(index) {
    return [...this.#store.keys()][index] ?? null;
  }

  get length() {
    return this.#store.size;
  }
}

function readRaw() {
  const raw = globalThis.localStorage.getItem(SECRET_VAULT_STORAGE_KEY);
  return raw === null ? null : JSON.parse(raw);
}

function baseEntry(overrides = {}) {
  return {
    auctionId: "42",
    bidder: WALLET_A,
    bidAmountWei: "1500000000000000000",
    secret: "my-secret-passphrase-2026",
    ...overrides,
  };
}

beforeEach(() => {
  globalThis.localStorage = new MemoryStorage();
});

describe("saveBidSecret and getBidSecrets", () => {
  it("saves a bid secret with a commitment hash that matches the verified vector", () => {
    const result = saveBidSecret(baseEntry());

    assert.equal(result.ok, true);
    assert.equal(result.status, "saved");
    assert.equal(result.entry.commitment, KNOWN_COMMITMENT);
    assert.equal(result.entry.bidder, WALLET_A);
    assert.equal(result.entry.bidAmountWei, "1500000000000000000");
    assert.match(result.entry.timestamp, /^\d{4}-\d{2}-\d{2}T/);

    const stored = getBidSecrets();
    assert.equal(stored.length, 1);
    assert.equal(stored[0].commitment, KNOWN_COMMITMENT);
  });

  it("keeps the passphrase exactly as entered, including spaces and unicode", () => {
    const secret = "  p@ss phrase-🔐-with spaces  ";
    const saved = saveBidSecret(baseEntry({ secret }));

    assert.equal(saved.ok, true);
    assert.equal(saved.entry.secret, secret);
    assert.equal(getBidSecrets()[0].secret, secret);
  });

  it("stores large Wei values as decimal strings without losing precision", () => {
    const bidAmountWei = "123456789012345678901234567890";
    saveBidSecret(baseEntry({ bidAmountWei }));

    const [entry] = getBidSecrets();
    assert.equal(entry.bidAmountWei, bidAmountWei);
    assert.equal(typeof entry.bidAmountWei, "string");
  });

  it("treats wallet addresses case-insensitively and stores them checksummed", () => {
    const saved = saveBidSecret(baseEntry({ bidder: WALLET_A.toLowerCase() }));
    assert.equal(saved.entry.bidder, WALLET_A);

    const repeat = saveBidSecret(baseEntry({ bidder: WALLET_A }));
    assert.equal(repeat.status, "duplicate");
    assert.equal(getBidSecrets().length, 1);

    assert.equal(getBidSecretsForWallet(WALLET_A.toLowerCase()).length, 1);
  });

  it("keeps entries for different wallets and different auctions apart", () => {
    saveBidSecret(baseEntry());
    saveBidSecret(baseEntry({ bidder: WALLET_B }));
    saveBidSecret(baseEntry({ auctionId: "43" }));

    assert.equal(getBidSecrets().length, 3);
    assert.equal(getBidSecretsForWallet(WALLET_A).length, 2);
    assert.equal(getBidSecretsForWallet(WALLET_B).length, 1);
  });

  it("separates entries by chain ID and AuctionHouse deployment when supplied", () => {
    saveBidSecret(baseEntry({ chainId: 11155111, auctionHouse: AUCTION_HOUSE }));
    saveBidSecret(baseEntry({ chainId: 31337, auctionHouse: AUCTION_HOUSE }));

    assert.equal(getBidSecrets().length, 2);

    const sepolia = getBidSecretsForWallet(WALLET_A, {
      chainId: 11155111,
      auctionHouse: AUCTION_HOUSE,
    });
    assert.equal(sepolia.length, 1);
    assert.equal(sepolia[0].chainId, 11155111);

    // A different deployment of the same auction is its own slot.
    saveBidSecret(
      baseEntry({ chainId: 11155111, auctionHouse: WALLET_B, secret: "other-deployment" })
    );
    assert.equal(getBidSecrets().length, 3);
  });

  it("reports a duplicate instead of storing the same secret twice", () => {
    saveBidSecret(baseEntry());
    const again = saveBidSecret(baseEntry());

    assert.equal(again.ok, true);
    assert.equal(again.status, "duplicate");
    assert.equal(getBidSecrets().length, 1);
  });

  it("refuses to overwrite a conflicting secret for the same auction and wallet", () => {
    saveBidSecret(baseEntry());
    const before = globalThis.localStorage.getItem(SECRET_VAULT_STORAGE_KEY);

    const conflict = saveBidSecret(baseEntry({ secret: "a-different-passphrase" }));

    assert.equal(conflict.ok, false);
    assert.equal(conflict.status, "conflict");
    assert.match(conflict.message, /already saved/i);
    assert.equal(globalThis.localStorage.getItem(SECRET_VAULT_STORAGE_KEY), before);
    assert.equal(getBidSecrets()[0].secret, "my-secret-passphrase-2026");
  });

  it("rejects invalid entries without touching stored secrets", () => {
    saveBidSecret(baseEntry());
    const before = globalThis.localStorage.getItem(SECRET_VAULT_STORAGE_KEY);

    const invalidAddress = saveBidSecret(baseEntry({ auctionId: "7", bidder: "0xnot-an-address" }));
    assert.equal(invalidAddress.ok, false);
    assert.equal(invalidAddress.status, "invalid");
    assert.ok(invalidAddress.errors.bidder);

    const invalidAmount = saveBidSecret(baseEntry({ auctionId: "8", bidAmountWei: "1.25" }));
    assert.equal(invalidAmount.status, "invalid");
    assert.ok(invalidAmount.errors.bidAmountWei);

    const emptySecret = saveBidSecret(baseEntry({ auctionId: "9", secret: "   " }));
    assert.equal(emptySecret.status, "invalid");
    assert.ok(emptySecret.errors.secret);

    assert.equal(globalThis.localStorage.getItem(SECRET_VAULT_STORAGE_KEY), before);
  });

  it("rejects an entry whose commitment does not match its inputs", () => {
    const result = saveBidSecret(baseEntry({ commitment: `0x${"11".repeat(32)}` }));

    assert.equal(result.ok, false);
    assert.equal(result.status, "invalid");
    assert.match(result.errors.commitment, /does not match/i);
    assert.equal(getBidSecrets().length, 0);
  });

  it("persists entries in localStorage so they survive a reload", () => {
    saveBidSecret(baseEntry());

    const raw = readRaw();
    assert.ok(Array.isArray(raw));
    assert.equal(raw.length, 1);
    assert.equal(raw[0].commitment, KNOWN_COMMITMENT);

    // A fresh read (what a page reload does) returns the same secret.
    const afterReload = readSecretVault();
    assert.equal(afterReload.entries.length, 1);
    assert.equal(afterReload.entries[0].secret, "my-secret-passphrase-2026");
  });
});

describe("corrupted or unreadable storage", () => {
  it("returns no secrets and blocks writes when stored data is not JSON", () => {
    globalThis.localStorage.setItem(SECRET_VAULT_STORAGE_KEY, "{not json at all");

    assert.deepEqual(getBidSecrets(), []);

    const vault = readSecretVault();
    assert.equal(vault.unreadable, true);
    assert.match(vault.message, /not valid JSON/i);

    const result = saveBidSecret(baseEntry());
    assert.equal(result.ok, false);
    assert.equal(result.status, "unreadable");

    // The unreadable payload is still there, untouched.
    assert.equal(globalThis.localStorage.getItem(SECRET_VAULT_STORAGE_KEY), "{not json at all");
  });

  it("treats a stored JSON object as unreadable instead of deleting it", () => {
    globalThis.localStorage.setItem(SECRET_VAULT_STORAGE_KEY, JSON.stringify({ entries: [] }));

    const vault = readSecretVault();
    assert.equal(vault.unreadable, true);
    assert.equal(saveBidSecret(baseEntry()).status, "unreadable");
    assert.ok(globalThis.localStorage.getItem(SECRET_VAULT_STORAGE_KEY).includes("entries"));
  });

  it("keeps unreadable records when a new secret is saved next to them", () => {
    const junk = { auctionId: "broken", bidder: "nope" };
    globalThis.localStorage.setItem(SECRET_VAULT_STORAGE_KEY, JSON.stringify([junk]));

    const vault = readSecretVault();
    assert.equal(vault.entries.length, 0);
    assert.equal(vault.invalidCount, 1);

    const result = saveBidSecret(baseEntry());
    assert.equal(result.status, "saved");

    const raw = readRaw();
    assert.equal(raw.length, 2);
    assert.deepEqual(raw[0], junk);
    assert.equal(raw[1].commitment, KNOWN_COMMITMENT);
  });

  it("reports unavailable storage instead of throwing", () => {
    globalThis.localStorage = undefined;

    const vault = readSecretVault();
    assert.equal(vault.available, false);
    assert.match(vault.message, /not allowing local storage/i);

    const result = saveBidSecret(baseEntry());
    assert.equal(result.ok, false);
    assert.equal(result.status, "write-failed");
  });
});

describe("filterBidSecretsByWallet", () => {
  it("shows entries with no network or contract for every chain", () => {
    saveBidSecret(baseEntry({ auctionId: "1" }));
    saveBidSecret(baseEntry({ auctionId: "2", chainId: 31337 }));

    const onSepolia = filterBidSecretsByWallet(getBidSecrets(), WALLET_A, { chainId: 11155111 });
    assert.deepEqual(
      onSepolia.map((entry) => entry.auctionId),
      ["1"]
    );

    const onLocal = filterBidSecretsByWallet(getBidSecrets(), WALLET_A, { chainId: 31337 });
    assert.deepEqual(
      onLocal.map((entry) => entry.auctionId).sort(),
      ["1", "2"]
    );
  });

  it("returns nothing for a wallet that has no saved secrets", () => {
    saveBidSecret(baseEntry());
    assert.deepEqual(getBidSecretsForWallet(WALLET_B), []);
  });
});

describe("buildSecretBackup", () => {
  it("exports the connected wallet's entries as a versioned JSON document", () => {
    saveBidSecret(baseEntry());
    saveBidSecret(baseEntry({ auctionId: "43", bidder: WALLET_B }));

    const result = buildSecretBackup({ bidder: WALLET_A, chainId: 11155111 });

    assert.equal(result.ok, true);
    assert.equal(result.count, 1);
    assert.match(result.filename, /^trustbid-secret-vault-0x7099-11155111-\d{8}-\d{6}\.json$/);

    const parsed = JSON.parse(result.json);
    assert.equal(parsed.type, "trustbid-secret-vault");
    assert.equal(parsed.version, 1);
    assert.equal(parsed.wallet, WALLET_A);
    assert.equal(parsed.chainId, 11155111);
    assert.equal(parsed.entries.length, 1);
    assert.equal(parsed.entries[0].commitment, KNOWN_COMMITMENT);
  });

  it("refuses to export for an invalid wallet or an empty vault", () => {
    assert.equal(buildSecretBackup({ bidder: "0xnope" }).ok, false);
    assert.equal(buildSecretBackup({ bidder: WALLET_A }).status, "empty");
  });

  it("builds a file name with an unknown network when no chain is given", () => {
    const name = buildBackupFileName(WALLET_A, null, new Date("2027-01-02T08:15:30Z"));
    assert.equal(name, "trustbid-secret-vault-0x7099-unknown-20270102-081530.json");
  });

  it("round-trips through parseSecretBackup", () => {
    saveBidSecret(baseEntry());
    const { json } = buildSecretBackup({ bidder: WALLET_A });

    const parsed = parseSecretBackup(json);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.backup.entries[0].secret, "my-secret-passphrase-2026");
  });
});

describe("parseSecretBackup validation", () => {
  function backupWith(entryOverrides = {}, backupOverrides = {}) {
    return {
      type: "trustbid-secret-vault",
      version: 1,
      exportedAt: "2027-01-02T08:00:00.000Z",
      wallet: WALLET_A,
      chainId: 11155111,
      auctionHouse: AUCTION_HOUSE,
      entries: [
        {
          auctionId: "42",
          bidder: WALLET_A,
          bidAmountWei: "1500000000000000000",
          secret: "my-secret-passphrase-2026",
          commitment: KNOWN_COMMITMENT,
          timestamp: "2027-01-02T07:30:00.000Z",
          chainId: 11155111,
          auctionHouse: AUCTION_HOUSE,
          ...entryOverrides,
        },
      ],
      ...backupOverrides,
    };
  }

  it("accepts a well formed backup", () => {
    const result = parseSecretBackup(JSON.stringify(backupWith()));
    assert.equal(result.ok, true);
    assert.deepEqual(result.errors, []);
  });

  it("rejects text that is not JSON", () => {
    const result = parseSecretBackup("not a json file");
    assert.equal(result.ok, false);
    assert.match(result.errors[0], /not valid JSON/i);
  });

  it("rejects files that are not secret vault backups", () => {
    const result = parseSecretBackup(JSON.stringify({ type: "something-else", entries: [] }));
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => /not a TrustBid secret vault backup/i.test(error)));
    assert.ok(result.errors.some((error) => /non-empty entries list/i.test(error)));
  });

  it("rejects an invalid wallet address", () => {
    const result = parseSecretBackup(JSON.stringify(backupWith({ bidder: "0x1234" })));
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => /valid Ethereum address/i.test(error)));
  });

  it("rejects a bid amount that is not an integer Wei string", () => {
    const result = parseSecretBackup(JSON.stringify(backupWith({ bidAmountWei: "1.5" })));
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => /non-negative integer/i.test(error)));
  });

  it("rejects a malformed or mismatched commitment hash", () => {
    const malformed = parseSecretBackup(JSON.stringify(backupWith({ commitment: "0xdeadbeef" })));
    assert.equal(malformed.ok, false);
    assert.ok(malformed.errors.some((error) => /32-byte hex hash/i.test(error)));

    const mismatched = parseSecretBackup(
      JSON.stringify(backupWith({ bidAmountWei: "1500000000000000001" }))
    );
    assert.equal(mismatched.ok, false);
    assert.ok(mismatched.errors.some((error) => /does not match/i.test(error)));
  });

  it("rejects a newer backup version", () => {
    const result = parseSecretBackup(JSON.stringify(backupWith({}, { version: 99 })));
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => /newer than this app supports/i.test(error)));
  });
});

describe("restoreSecretBackup", () => {
  function validBackup(entries) {
    return {
      type: "trustbid-secret-vault",
      version: 1,
      exportedAt: "2027-01-02T08:00:00.000Z",
      wallet: WALLET_A,
      chainId: 11155111,
      entries,
    };
  }

  function entry(overrides = {}) {
    return {
      auctionId: "42",
      bidder: WALLET_A,
      bidAmountWei: "1500000000000000000",
      secret: "my-secret-passphrase-2026",
      commitment: KNOWN_COMMITMENT,
      timestamp: "2027-01-02T07:30:00.000Z",
      chainId: 11155111,
      ...overrides,
    };
  }

  it("restores entries from a valid backup", () => {
    const result = restoreSecretBackup(JSON.stringify(validBackup([entry()])));

    assert.equal(result.ok, true);
    assert.equal(result.added, 1);
    assert.equal(result.duplicates, 0);
    assert.deepEqual(result.conflicts, []);
    assert.equal(getBidSecrets().length, 1);
    assert.equal(getBidSecrets()[0].secret, "my-secret-passphrase-2026");
  });

  it("skips entries that are already saved", () => {
    saveBidSecret(baseEntry({ chainId: 11155111 }));

    const result = restoreSecretBackup(JSON.stringify(validBackup([entry()])));

    assert.equal(result.ok, true);
    assert.equal(result.added, 0);
    assert.equal(result.duplicates, 1);
    assert.equal(getBidSecrets().length, 1);
  });

  it("leaves a conflicting existing secret untouched", () => {
    saveBidSecret(baseEntry({ chainId: 11155111, secret: "the-secret-i-typed" }));

    const result = restoreSecretBackup(JSON.stringify(validBackup([entry()])));

    assert.equal(result.ok, true);
    assert.equal(result.added, 0);
    assert.equal(result.conflicts.length, 1);
    assert.match(result.message, /left untouched/i);
    assert.equal(getBidSecrets()[0].secret, "the-secret-i-typed");
  });

  it("deduplicates and flags conflicts inside a single backup file", () => {
    const result = restoreSecretBackup(
      JSON.stringify(
        validBackup([
          entry(),
          entry(),
          entry({ secret: "second-secret", commitment: SECOND_COMMITMENT }),
        ])
      )
    );

    assert.equal(result.added, 1);
    assert.equal(result.duplicates, 1);
    assert.equal(result.conflicts.length, 1);
    assert.equal(getBidSecrets().length, 1);
  });

  it("preserves the vault when an invalid backup is imported", () => {
    saveBidSecret(baseEntry({ auctionId: "keep-me" }));
    const before = globalThis.localStorage.getItem(SECRET_VAULT_STORAGE_KEY);

    const result = restoreSecretBackup(
      JSON.stringify(validBackup([entry(), entry({ auctionId: "bad", bidder: "0xzzz" })]))
    );

    assert.equal(result.ok, false);
    assert.equal(result.status, "invalid-backup");
    assert.equal(globalThis.localStorage.getItem(SECRET_VAULT_STORAGE_KEY), before);
    assert.equal(getBidSecrets().length, 1);
    assert.equal(getBidSecrets()[0].auctionId, "keep-me");
  });

  it("does not write anything when the stored vault is unreadable", () => {
    globalThis.localStorage.setItem(SECRET_VAULT_STORAGE_KEY, "corrupt!");

    const result = restoreSecretBackup(JSON.stringify(validBackup([entry()])));

    assert.equal(result.ok, false);
    assert.equal(result.status, "unreadable");
    assert.equal(globalThis.localStorage.getItem(SECRET_VAULT_STORAGE_KEY), "corrupt!");
  });

  it("keeps unreadable stored records when restoring", () => {
    const junk = { auctionId: 1 };
    globalThis.localStorage.setItem(SECRET_VAULT_STORAGE_KEY, JSON.stringify([junk]));

    const result = restoreSecretBackup(JSON.stringify(validBackup([entry()])));

    assert.equal(result.added, 1);
    const raw = readRaw();
    assert.equal(raw.length, 2);
    assert.deepEqual(raw[0], junk);
  });
});

describe("backup validation requires an existing commitment and timestamp", () => {
  function backup(entryOverrides = {}) {
    return {
      type: "trustbid-secret-vault",
      version: 1,
      exportedAt: "2027-01-02T08:00:00.000Z",
      wallet: WALLET_A,
      entries: [
        {
          auctionId: "42",
          bidder: WALLET_A,
          bidAmountWei: "1500000000000000000",
          secret: "my-secret-passphrase-2026",
          commitment: KNOWN_COMMITMENT,
          timestamp: "2027-01-02T07:30:00.000Z",
          ...entryOverrides,
        },
      ],
    };
  }

  it("rejects an entry with no commitment hash instead of generating one", () => {
    saveBidSecret(baseEntry({ auctionId: "keep-me" }));
    const before = globalThis.localStorage.getItem(SECRET_VAULT_STORAGE_KEY);

    const result = restoreSecretBackup(JSON.stringify(backup({ commitment: undefined })));

    assert.equal(result.ok, false);
    assert.equal(result.status, "invalid-backup");
    assert.ok(result.errors.some((error) => /Commitment hash is required/i.test(error)));
    assert.equal(globalThis.localStorage.getItem(SECRET_VAULT_STORAGE_KEY), before);
    assert.equal(getBidSecrets().length, 1);
  });

  it("rejects an entry with no timestamp", () => {
    const result = restoreSecretBackup(JSON.stringify(backup({ timestamp: undefined })));

    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => /Timestamp is required/i.test(error)));
    assert.equal(getBidSecrets().length, 0);
  });

  it("still fills commitment and timestamp when a secret is saved locally", () => {
    const saved = saveBidSecret({
      auctionId: "9",
      bidder: WALLET_A,
      bidAmountWei: "1000",
      secret: "no-hash-supplied",
    });

    assert.equal(saved.status, "saved");
    assert.match(saved.entry.commitment, /^0x[0-9a-f]{64}$/);
    assert.match(saved.entry.timestamp, /^\d{4}-\d{2}-\d{2}T/);
  });
});

describe("malformed stored values never throw", () => {
  const LONE_SURROGATE = "\uD800";

  it("skips a stored record whose secret cannot be hashed and keeps it untouched", () => {
    const broken = {
      auctionId: "1",
      bidder: WALLET_A,
      bidAmountWei: "1000",
      secret: LONE_SURROGATE,
      commitment: KNOWN_COMMITMENT,
      timestamp: "2027-01-02T07:30:00.000Z",
    };
    globalThis.localStorage.setItem(SECRET_VAULT_STORAGE_KEY, JSON.stringify([broken]));

    let vault;
    assert.doesNotThrow(() => {
      vault = readSecretVault();
    });
    assert.equal(vault.entries.length, 0);
    assert.equal(vault.invalidCount, 1);

    const saved = saveBidSecret(baseEntry());
    assert.equal(saved.status, "saved");

    const raw = readRaw();
    assert.equal(raw.length, 2);
    assert.equal(raw[0].secret, LONE_SURROGATE);
  });

  it("rejects a backup entry whose value cannot be hashed, without throwing", () => {
    const broken = {
      type: "trustbid-secret-vault",
      version: 1,
      wallet: WALLET_A,
      entries: [
        {
          auctionId: "1",
          bidder: WALLET_A,
          bidAmountWei: "1000",
          secret: LONE_SURROGATE,
          commitment: KNOWN_COMMITMENT,
          timestamp: "2027-01-02T07:30:00.000Z",
        },
      ],
    };

    let result;
    assert.doesNotThrow(() => {
      result = restoreSecretBackup(JSON.stringify(broken));
    });
    assert.equal(result.ok, false);
    assert.equal(getBidSecrets().length, 0);
  });

  it("reports a field error instead of throwing when validating that value", () => {
    let result;
    assert.doesNotThrow(() => {
      result = validateBidSecret({
        auctionId: "1",
        bidder: WALLET_A,
        bidAmountWei: "1000",
        secret: LONE_SURROGATE,
      });
    });
    assert.equal(result.valid, false);
    assert.match(result.errors.commitment, /could not be computed/i);
  });
});

describe("wallet scoping", () => {
  it("returns no entries when no wallet is connected", () => {
    saveBidSecret(baseEntry());

    assert.deepEqual(filterBidSecretsByWallet(getBidSecrets(), null), []);
    assert.deepEqual(filterBidSecretsByWallet(getBidSecrets(), undefined), []);
    assert.deepEqual(getBidSecretsForWallet(undefined), []);
  });
});

describe("backup header must agree with its entries", () => {
  function backup(overrides = {}, entryOverrides = {}) {
    return {
      type: "trustbid-secret-vault",
      version: 1,
      exportedAt: "2027-01-02T08:00:00.000Z",
      wallet: WALLET_A,
      chainId: 11155111,
      auctionHouse: AUCTION_HOUSE,
      entries: [
        {
          auctionId: "42",
          bidder: WALLET_A,
          bidAmountWei: "1500000000000000000",
          secret: "my-secret-passphrase-2026",
          commitment: KNOWN_COMMITMENT,
          timestamp: "2027-01-02T07:30:00.000Z",
          chainId: 11155111,
          auctionHouse: AUCTION_HOUSE,
          ...entryOverrides,
        },
      ],
      ...overrides,
    };
  }

  it("rejects a backup whose entry belongs to another wallet", () => {
    saveBidSecret(baseEntry({ auctionId: "keep-me" }));
    const before = globalThis.localStorage.getItem(SECRET_VAULT_STORAGE_KEY);

    const otherWallet = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
    const otherCommitment = computeBidCommitment(
      "1500000000000000000",
      "my-secret-passphrase-2026",
      otherWallet
    );
    const result = restoreSecretBackup(
      JSON.stringify(backup({}, { bidder: otherWallet, commitment: otherCommitment }))
    );

    assert.equal(result.ok, false);
    assert.equal(result.status, "invalid-backup");
    assert.ok(result.errors.some((error) => /does not match the backup wallet/i.test(error)));
    assert.equal(globalThis.localStorage.getItem(SECRET_VAULT_STORAGE_KEY), before);
  });

  it("rejects a backup whose entry is on another chain", () => {
    const result = restoreSecretBackup(JSON.stringify(backup({}, { chainId: 31337 })));

    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => /does not match the backup chain ID/i.test(error)));
    assert.equal(getBidSecrets().length, 0);
  });

  it("rejects a backup whose entry uses another AuctionHouse", () => {
    const result = restoreSecretBackup(JSON.stringify(backup({}, { auctionHouse: WALLET_B })));

    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => /does not match the backup AuctionHouse/i.test(error)));
  });

  it("accepts a consistent backup", () => {
    const result = restoreSecretBackup(JSON.stringify(backup()));

    assert.equal(result.ok, true);
    assert.equal(result.added, 1);
  });

  it("accepts an entry that leaves the optional network fields out", () => {
    const result = restoreSecretBackup(
      JSON.stringify(backup({}, { chainId: null, auctionHouse: null }))
    );

    assert.equal(result.ok, true);
    assert.equal(result.added, 1);
  });
});

describe("values are rejected rather than coerced", () => {
  it("does not accept a boolean as a chain ID", () => {
    const saved = saveBidSecret(baseEntry({ chainId: true }));
    assert.equal(saved.status, "invalid");
    assert.match(saved.errors.chainId, /non-negative integer/i);

    const backup = {
      type: "trustbid-secret-vault",
      version: 1,
      wallet: WALLET_A,
      entries: [
        {
          auctionId: "1",
          bidder: WALLET_A,
          bidAmountWei: "1000",
          secret: "s",
          commitment: computeBidCommitment("1000", "s", WALLET_A),
          timestamp: "2027-01-02T07:30:00.000Z",
          chainId: true,
        },
      ],
    };
    const result = restoreSecretBackup(JSON.stringify(backup));
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => /Chain ID must be a non-negative integer/i.test(error)));
  });

  it("rejects floats, hex strings and other chain ID shapes but keeps digit strings", () => {
    assert.equal(saveBidSecret(baseEntry({ auctionId: "a", chainId: 1.5 })).status, "invalid");
    assert.equal(saveBidSecret(baseEntry({ auctionId: "b", chainId: "0x1" })).status, "invalid");
    assert.equal(saveBidSecret(baseEntry({ auctionId: "c", chainId: [1] })).status, "invalid");

    const saved = saveBidSecret(baseEntry({ auctionId: "d", chainId: "11155111" }));
    assert.equal(saved.status, "saved");
    assert.equal(saved.entry.chainId, 11155111);
  });

  it("does not accept a boolean as a timestamp", () => {
    const saved = saveBidSecret(baseEntry({ timestamp: true }));
    assert.equal(saved.status, "invalid");
    assert.match(saved.errors.timestamp, /valid date/i);
  });

  it("does not accept a string or boolean as the backup version", () => {
    const base = {
      type: "trustbid-secret-vault",
      wallet: WALLET_A,
      entries: [
        {
          auctionId: "1",
          bidder: WALLET_A,
          bidAmountWei: "1000",
          secret: "s",
          commitment: computeBidCommitment("1000", "s", WALLET_A),
          timestamp: "2027-01-02T07:30:00.000Z",
        },
      ],
    };

    assert.equal(restoreSecretBackup(JSON.stringify({ ...base, version: "1" })).ok, false);
    assert.equal(restoreSecretBackup(JSON.stringify({ ...base, version: true })).ok, false);
    assert.equal(restoreSecretBackup(JSON.stringify({ ...base, version: 1 })).ok, true);
  });
});

describe("stored records missing required fields are reported, not repaired", () => {
  const storedEntry = {
    auctionId: "42",
    bidder: WALLET_A,
    bidAmountWei: "1500000000000000000",
    secret: "my-secret-passphrase-2026",
    commitment: KNOWN_COMMITMENT,
    timestamp: "2027-01-02T07:30:00.000Z",
  };

  it("keeps a record with no commitment hash and reports it as invalid", () => {
    const withoutCommitment = { ...storedEntry };
    delete withoutCommitment.commitment;
    globalThis.localStorage.setItem(SECRET_VAULT_STORAGE_KEY, JSON.stringify([withoutCommitment]));

    const vault = readSecretVault();
    assert.equal(vault.entries.length, 0);
    assert.equal(vault.invalidCount, 1);

    // Nothing was regenerated in storage.
    const raw = readRaw();
    assert.equal(raw.length, 1);
    assert.equal("commitment" in raw[0], false);
    assert.equal(raw[0].secret, "my-secret-passphrase-2026");
  });

  it("keeps a record with no timestamp and reports it as invalid", () => {
    const withoutTimestamp = { ...storedEntry };
    delete withoutTimestamp.timestamp;
    globalThis.localStorage.setItem(SECRET_VAULT_STORAGE_KEY, JSON.stringify([withoutTimestamp]));

    const vault = readSecretVault();
    assert.equal(vault.entries.length, 0);
    assert.equal(vault.invalidCount, 1);

    const raw = readRaw();
    assert.equal("timestamp" in raw[0], false);
  });

  it("still generates both fields when a new secret is saved", () => {
    const saved = saveBidSecret({
      auctionId: "7",
      bidder: WALLET_A,
      bidAmountWei: "1000",
      secret: "fresh-secret",
    });

    assert.equal(saved.status, "saved");
    assert.match(saved.entry.commitment, /^0x[0-9a-f]{64}$/);
    assert.match(saved.entry.timestamp, /^\d{4}-\d{2}-\d{2}T/);
    assert.equal(getBidSecrets().length, 1);
  });
});

describe("validateBidSecret", () => {
  it("normalises a complete entry", () => {
    const result = validateBidSecret(
      baseEntry({ bidder: WALLET_A.toLowerCase(), bidAmountWei: 1500000000000000000n, chainId: "11155111" })
    );

    assert.equal(result.valid, true);
    assert.equal(result.entry.bidder, WALLET_A);
    assert.equal(result.entry.bidAmountWei, "1500000000000000000");
    assert.equal(result.entry.chainId, 11155111);
    assert.equal(result.entry.commitment, KNOWN_COMMITMENT);
  });

  it("reports every invalid field at once", () => {
    const result = validateBidSecret({
      auctionId: "  ",
      bidder: "nope",
      bidAmountWei: "-1",
      secret: "",
      chainId: "abc",
      auctionHouse: "0x123",
      timestamp: "not-a-date",
    });

    assert.equal(result.valid, false);
    for (const field of [
      "auctionId",
      "bidder",
      "bidAmountWei",
      "secret",
      "chainId",
      "auctionHouse",
      "timestamp",
    ]) {
      assert.ok(result.errors[field], `expected an error for ${field}`);
    }
  });
});
