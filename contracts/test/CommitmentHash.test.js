const { expect } = require("chai");
const { ethers } = require("hardhat");
const fs = require("fs");
const path = require("path");

describe("CommitmentHashVerifier — Client/Solidity Hash Parity", function () {
  let verifier;
  let clientComputeBidCommitment = null;

  const TEST_VECTORS = [
    {
      label: "standard 1.5 ETH bid",
      bidAmountWei: 1500000000000000000n,
      secret: "my-secret-passphrase-2026",
      bidderAddress: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
    },
    {
      label: "high-precision Wei exceeding Number.MAX_SAFE_INTEGER",
      bidAmountWei: 12345678901234567890123456789n,
      secret: "ultra-precise-bid!",
      bidderAddress: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
    },
    {
      label: "zero Wei edge case",
      bidAmountWei: 0n,
      secret: "zero-bid-secret",
      bidderAddress: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
    },
    {
      label: "unicode and special characters in secret",
      bidAmountWei: 500000000000000000n,
      secret: "s3cr3t-🚀-p@ssphrase!",
      bidderAddress: "0x90F79bf6EB2c4f870365E785982E1f101E93b906",
    },
  ];

  before(async function () {
    const Verifier = await ethers.getContractFactory("CommitmentHashVerifier");
    verifier = await Verifier.deploy();
    await verifier.waitForDeployment();

    // Load the frontend helper directly when frontend dependencies are installed locally.
    const frontendEthersPath = path.resolve(__dirname, "../../frontend/node_modules/ethers");
    if (fs.existsSync(frontendEthersPath)) {
      const mod = await import("../../frontend/src/services/contractService.js");
      clientComputeBidCommitment = mod.computeBidCommitment;
    }
  });

  for (const vector of TEST_VECTORS) {
    it(`matches Solidity keccak256(abi.encodePacked(...)) byte-for-byte for ${vector.label}`, async function () {
      const solidityHash = await verifier.computeCommitment(
        vector.bidAmountWei,
        vector.secret,
        vector.bidderAddress
      );

      const ethersHash = ethers.solidityPackedKeccak256(
        ["uint256", "string", "address"],
        [vector.bidAmountWei, vector.secret, vector.bidderAddress]
      );

      expect(ethersHash).to.equal(solidityHash);

      if (clientComputeBidCommitment) {
        const clientHash = clientComputeBidCommitment(
          vector.bidAmountWei,
          vector.secret,
          vector.bidderAddress
        );
        expect(clientHash).to.equal(solidityHash);
      }
    });
  }

  it("produces identical hashes for checksummed and lowercase bidder addresses", async function () {
    const bidAmountWei = 2500000000000000000n;
    const secret = "case-check";
    const checksummed = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
    const lowercase = checksummed.toLowerCase();

    const solidityHash = await verifier.computeCommitment(bidAmountWei, secret, checksummed);
    const clientLowerHash = ethers.solidityPackedKeccak256(
      ["uint256", "string", "address"],
      [bidAmountWei, secret, lowercase]
    );

    expect(clientLowerHash).to.equal(solidityHash);
  });

  it("changes hash when any single input changes", async function () {
    const base = TEST_VECTORS[0];
    const baseHash = await verifier.computeCommitment(
      base.bidAmountWei,
      base.secret,
      base.bidderAddress
    );

    const diffAmount = await verifier.computeCommitment(
      base.bidAmountWei + 1n,
      base.secret,
      base.bidderAddress
    );
    const diffSecret = await verifier.computeCommitment(
      base.bidAmountWei,
      `${base.secret}-x`,
      base.bidderAddress
    );
    const diffBidder = await verifier.computeCommitment(
      base.bidAmountWei,
      base.secret,
      "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC"
    );

    expect(diffAmount).to.not.equal(baseHash);
    expect(diffSecret).to.not.equal(baseHash);
    expect(diffBidder).to.not.equal(baseHash);
  });
});
