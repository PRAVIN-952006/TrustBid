import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeBidCommitment,
  parseWeiAmount,
  validateSecret,
  validateBidAmount,
  validateDepositAmount,
  validateBidInputs,
} from "./contractService.js";

// Reference hashes verified on-chain via contracts/contracts/CommitmentHashVerifier.sol
// using keccak256(abi.encodePacked(uint256 bidAmountWei, string secret, address bidderAddress)).
const SOLIDITY_VERIFIED_VECTORS = [
  {
    label: "standard 1.5 ETH bid",
    bidAmountWei: 1500000000000000000n,
    bidAmountStr: "1500000000000000000",
    secret: "my-secret-passphrase-2026",
    bidderAddress: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
    expectedHash: "0x4c65fead176773af5a248a41cce057e6841b8162220c128bb531af71e3e5eeef",
  },
  {
    label: "high-precision Wei exceeding Number.MAX_SAFE_INTEGER",
    bidAmountWei: 12345678901234567890123456789n,
    bidAmountStr: "12345678901234567890123456789",
    secret: "ultra-precise-bid!",
    bidderAddress: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
    expectedHash: "0xd6f193c47a3855d5764b41820ff637f54c88343cfc39dab320d4700150255551",
  },
  {
    label: "zero Wei edge case",
    bidAmountWei: 0n,
    bidAmountStr: "0",
    secret: "zero-bid-secret",
    bidderAddress: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
    expectedHash: "0xfa15c6ce00657b35a6bd821550d9b548aa88fc6b8cf13c619473109524b981f1",
  },
  {
    label: "unicode and special characters in secret",
    bidAmountWei: 500000000000000000n,
    bidAmountStr: "500000000000000000",
    secret: "s3cr3t-🚀-p@ssphrase!",
    bidderAddress: "0x90F79bf6EB2c4f870365E785982E1f101E93b906",
    expectedHash: "0x160dc4a38fad1ec417bbd0e70fff87e219c95cbe67017e4b2b3639cbe94d6345",
  },
];

describe("computeBidCommitment", () => {
  for (const vector of SOLIDITY_VERIFIED_VECTORS) {
    it(`matches Solidity keccak256(abi.encodePacked(...)) byte-for-byte for ${vector.label}`, () => {
      const fromBigInt = computeBidCommitment(
        vector.bidAmountWei,
        vector.secret,
        vector.bidderAddress
      );
      const fromString = computeBidCommitment(
        vector.bidAmountStr,
        vector.secret,
        vector.bidderAddress
      );

      assert.equal(fromBigInt, vector.expectedHash);
      assert.equal(fromString, vector.expectedHash);
      assert.match(fromBigInt, /^0x[0-9a-f]{64}$/);
    });
  }

  it("is deterministic across repeated calls with identical inputs", () => {
    const v = SOLIDITY_VERIFIED_VECTORS[0];
    const hash1 = computeBidCommitment(v.bidAmountWei, v.secret, v.bidderAddress);
    const hash2 = computeBidCommitment(v.bidAmountWei, v.secret, v.bidderAddress);
    assert.equal(hash1, hash2);
  });

  it("produces identical hashes for checksummed and lowercase bidder addresses", () => {
    const v = SOLIDITY_VERIFIED_VECTORS[0];
    const checksummed = computeBidCommitment(v.bidAmountWei, v.secret, v.bidderAddress);
    const lowercase = computeBidCommitment(v.bidAmountWei, v.secret, v.bidderAddress.toLowerCase());
    assert.equal(checksummed, lowercase);
  });

  it("produces different hashes when bid amount, secret, or bidder changes", () => {
    const v = SOLIDITY_VERIFIED_VECTORS[0];
    const base = computeBidCommitment(v.bidAmountWei, v.secret, v.bidderAddress);

    assert.notEqual(computeBidCommitment(v.bidAmountWei + 1n, v.secret, v.bidderAddress), base);
    assert.notEqual(computeBidCommitment(v.bidAmountWei, `${v.secret}!`, v.bidderAddress), base);
    assert.notEqual(
      computeBidCommitment(v.bidAmountWei, v.secret, "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC"),
      base
    );
  });

  it("rejects unsafe JS numbers that would lose Wei precision", () => {
    const unsafeNumber = 1500000000000000000; // > Number.MAX_SAFE_INTEGER
    assert.throws(
      () => computeBidCommitment(unsafeNumber, "secret", "0x70997970C51812dc3A010C7d01b50e0d17dc79C8"),
      /MAX_SAFE_INTEGER/
    );
  });

  it("rejects empty secret, negative amounts, floats, and invalid addresses", () => {
    const validAddr = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
    assert.throws(() => computeBidCommitment(1000n, "", validAddr), /Secret passphrase/);
    assert.throws(() => computeBidCommitment(1000n, "   ", validAddr), /Secret passphrase/);
    assert.throws(() => computeBidCommitment(-1n, "secret", validAddr), /cannot be negative/);
    assert.throws(() => computeBidCommitment(1.5, "secret", validAddr), /whole integer/);
    assert.throws(() => computeBidCommitment(1000n, "secret", "0xinvalid"), /valid Ethereum address/);
  });
});

describe("parseWeiAmount", () => {
  it("parses bigint, integer strings, and safe integers accurately", () => {
    assert.equal(parseWeiAmount(0), 0n);
    assert.equal(parseWeiAmount(1000), 1000n);
    assert.equal(parseWeiAmount("  999999999999999999999  "), 999999999999999999999n);
    assert.equal(parseWeiAmount(42n), 42n);
  });

  it("rejects negative, fractional, non-numeric, and overflow values", () => {
    assert.throws(() => parseWeiAmount(-5n), /cannot be negative/);
    assert.throws(() => parseWeiAmount("-5"), /non-negative integer/);
    assert.throws(() => parseWeiAmount("1.25"), /non-negative integer/);
    assert.throws(() => parseWeiAmount(NaN), /whole integer/);
    assert.throws(() => parseWeiAmount((1n << 256n)), /uint256 maximum/);
  });
});

describe("validation helpers", () => {
  it("validateSecret accepts non-empty strings and rejects empty or non-string values", () => {
    assert.equal(validateSecret("my-passphrase").valid, true);
    assert.equal(validateSecret("").valid, false);
    assert.equal(validateSecret("   \t\n ").valid, false);
    assert.equal(validateSecret(null).valid, false);
    assert.equal(validateSecret(12345).valid, false);
  });

  it("validateBidAmount enforces bidAmountWei >= startingPriceWei in Wei", () => {
    assert.equal(validateBidAmount(1000000000000000000n, 1000000000000000000n).valid, true);
    assert.equal(validateBidAmount("2000000000000000000", "1000000000000000000").valid, true);

    const tooLow = validateBidAmount("999999999999999999", "1000000000000000000");
    assert.equal(tooLow.valid, false);
    assert.match(tooLow.error, /starting price/i);

    assert.equal(validateBidAmount(-1n, 0n).valid, false);
    assert.equal(validateBidAmount(100n, "bad").valid, false);
  });

  it("validateDepositAmount enforces depositAmountWei >= minDepositWei in Wei", () => {
    assert.equal(validateDepositAmount(100000000000000000n, 100000000000000000n).valid, true);
    assert.equal(validateDepositAmount("250000000000000000", "100000000000000000").valid, true);

    const tooLow = validateDepositAmount("99999999999999999", "100000000000000000");
    assert.equal(tooLow.valid, false);
    assert.match(tooLow.error, /minimum required deposit/i);

    assert.equal(validateDepositAmount("abc", 0n).valid, false);
  });

  it("validateBidInputs aggregates all checks cleanly", () => {
    const validResult = validateBidInputs({
      bidAmountWei: "1500000000000000000",
      startingPriceWei: "1000000000000000000",
      depositAmountWei: "200000000000000000",
      minDepositWei: "100000000000000000",
      secret: "valid-secret",
      bidderAddress: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
    });
    assert.equal(validResult.valid, true);
    assert.deepEqual(validResult.errors, {});

    const invalidResult = validateBidInputs({
      bidAmountWei: "500",
      startingPriceWei: "1000",
      depositAmountWei: "50",
      minDepositWei: "100",
      secret: "   ",
      bidderAddress: "not-an-address",
    });
    assert.equal(invalidResult.valid, false);
    assert.ok(invalidResult.errors.secret);
    assert.ok(invalidResult.errors.bidAmountWei);
    assert.ok(invalidResult.errors.depositAmountWei);
    assert.ok(invalidResult.errors.bidderAddress);
  });
});
