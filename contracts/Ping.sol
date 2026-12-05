// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

/// @notice Deneme kontratı: Monad testnet deploy + verify hattını doğrulamak için.
contract Ping {
    uint256 public count;
    event Pinged(address indexed by, uint256 count);

    function ping() external {
        count += 1;
        emit Pinged(msg.sender, count);
    }
}
