// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title CommitmentHashVerifier
 * @notice Minimal on-chain helper used in Hardhat tests to verify that
 *         client-side commitment hashes match Solidity's
 *         keccak256(abi.encodePacked(bidAmountWei, secret, bidderAddress)) byte-for-byte.
 */
contract CommitmentHashVerifier {
    function computeCommitment(
        uint256 bidAmountWei,
        string calldata secret,
        address bidderAddress
    ) external pure returns (bytes32) {
        return keccak256(abi.encodePacked(bidAmountWei, secret, bidderAddress));
    }
}
