// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import "../AuctionHouse.sol";

/// @dev Test-only adversarial ERC-721 with controllable transfer behavior.
contract EscrowTestNFT is ERC721 {
    enum TransferMode { NORMAL, REVERT, NO_OP, REENTER, REDIRECT }

    TransferMode public mode;
    error TransferBlocked();

    constructor() ERC721("Escrow Test NFT", "ETNFT") {}

    function mint(address to, uint256 tokenId) external {
        _mint(to, tokenId);
    }

    function setMode(TransferMode newMode) external {
        mode = newMode;
    }

    function transferFrom(address from, address to, uint256 tokenId) public override {
        if (mode == TransferMode.REVERT) revert TransferBlocked();
        if (mode == TransferMode.NO_OP) return;
        if (mode == TransferMode.REENTER) {
            AuctionHouse(to).createAuction(address(this), tokenId, 1, 1, 1, 1, "ipfs://nested");
        }
        if (mode == TransferMode.REDIRECT) {
            super.transferFrom(from, address(this), tokenId);
            return;
        }
        super.transferFrom(from, to, tokenId);
    }
}
