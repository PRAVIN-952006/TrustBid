import { ethers } from "ethers";

const MAX_UINT256 = (1n << 256n) - 1n;
const UNSIGNED_INT_PATTERN = /^\d+$/;

/**
 * Safely converts a Wei input (bigint, decimal integer string, or safe integer number)
 * into a non-negative uint256 bigint without losing numerical precision.
 */
export function parseWeiAmount(value, fieldName = "amount") {
  let parsed;

  if (typeof value === "bigint") {
    parsed = value;
  } else if (typeof value === "string") {
    const trimmed = value.trim();
    if (!UNSIGNED_INT_PATTERN.test(trimmed)) {
      throw new Error(`${fieldName} must be a non-negative integer value in Wei`);
    }
    parsed = BigInt(trimmed);
  } else if (typeof value === "number") {
    if (!Number.isFinite(value) || !Number.isInteger(value)) {
      throw new Error(`${fieldName} must be a whole integer value in Wei`);
    }
    if (!Number.isSafeInteger(value)) {
      throw new Error(
        `${fieldName} exceeds Number.MAX_SAFE_INTEGER; pass a bigint or string to preserve Wei precision`
      );
    }
    parsed = BigInt(value);
  } else {
    throw new Error(`${fieldName} must be a bigint, integer string, or safe integer in Wei`);
  }

  if (parsed < 0n) {
    throw new Error(`${fieldName} cannot be negative`);
  }
  if (parsed > MAX_UINT256) {
    throw new Error(`${fieldName} exceeds uint256 maximum`);
  }

  return parsed;
}

/**
 * Validates that the secret passphrase is a non-empty string.
 */
export function validateSecret(secret) {
  if (typeof secret !== "string" || secret.trim().length === 0) {
    return { valid: false, error: "Secret passphrase must be a non-empty string" };
  }
  return { valid: true, error: null };
}

/**
 * Validates that the bid amount in Wei is greater than or equal to the starting price.
 */
export function validateBidAmount(bidAmountWei, startingPriceWei) {
  let bid;
  let startingPrice;

  try {
    bid = parseWeiAmount(bidAmountWei, "Bid amount");
  } catch (err) {
    return { valid: false, error: err.message };
  }

  try {
    startingPrice = parseWeiAmount(startingPriceWei, "Starting price");
  } catch (err) {
    return { valid: false, error: err.message };
  }

  if (bid < startingPrice) {
    return {
      valid: false,
      error: "Bid amount must be greater than or equal to the starting price",
    };
  }

  return { valid: true, error: null, bidAmountWei: bid, startingPriceWei: startingPrice };
}

/**
 * Validates that the deposit amount in Wei is greater than or equal to the minimum deposit.
 */
export function validateDepositAmount(depositAmountWei, minDepositWei) {
  let deposit;
  let minDeposit;

  try {
    deposit = parseWeiAmount(depositAmountWei, "Deposit amount");
  } catch (err) {
    return { valid: false, error: err.message };
  }

  try {
    minDeposit = parseWeiAmount(minDepositWei, "Minimum deposit");
  } catch (err) {
    return { valid: false, error: err.message };
  }

  if (deposit < minDeposit) {
    return {
      valid: false,
      error: "Deposit amount must be greater than or equal to the minimum required deposit",
    };
  }

  return { valid: true, error: null, depositAmountWei: deposit, minDepositWei: minDeposit };
}

/**
 * Runs all bid commit validations together and returns structured field errors.
 */
export function validateBidInputs({
  bidAmountWei,
  startingPriceWei,
  depositAmountWei,
  minDepositWei,
  secret,
  bidderAddress,
}) {
  const errors = {};

  const secretCheck = validateSecret(secret);
  if (!secretCheck.valid) {
    errors.secret = secretCheck.error;
  }

  const bidCheck = validateBidAmount(bidAmountWei, startingPriceWei);
  if (!bidCheck.valid) {
    errors.bidAmountWei = bidCheck.error;
  }

  const depositCheck = validateDepositAmount(depositAmountWei, minDepositWei);
  if (!depositCheck.valid) {
    errors.depositAmountWei = depositCheck.error;
  }

  if (bidderAddress !== undefined) {
    if (typeof bidderAddress !== "string" || !ethers.isAddress(bidderAddress)) {
      errors.bidderAddress = "Bidder address must be a valid Ethereum address";
    }
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

/**
 * Client-side deterministic commitment hash helper.
 * Matches Solidity: keccak256(abi.encodePacked(bidAmountWei, secret, bidderAddress))
 */
export function computeBidCommitment(bidAmountWei, secret, bidderAddress) {
  const normalizedBidAmount = parseWeiAmount(bidAmountWei, "bidAmountWei");

  const secretCheck = validateSecret(secret);
  if (!secretCheck.valid) {
    throw new Error(secretCheck.error);
  }

  if (typeof bidderAddress !== "string" || !ethers.isAddress(bidderAddress)) {
    throw new Error("bidderAddress must be a valid Ethereum address");
  }

  const normalizedAddress = ethers.getAddress(bidderAddress);

  return ethers.solidityPackedKeccak256(
    ["uint256", "string", "address"],
    [normalizedBidAmount, secret, normalizedAddress]
  );
}
