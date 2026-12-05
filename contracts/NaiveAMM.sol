// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @notice Plain x*y=k pool with no fee. Only for comparison with BatchAuction.
contract NaiveAMM {
    using SafeERC20 for IERC20;

    IERC20 public immutable base; // tMON
    IERC20 public immutable quote; // tUSD
    uint256 public reserveBase;
    uint256 public reserveQuote;

    event Swap(address indexed user, bool isBuy, uint256 amountIn, uint256 amountOut);
    event LiquidityAdded(address indexed provider, uint256 baseAmt, uint256 quoteAmt);

    error AlreadySeeded();
    error ZeroAmount();
    error Slippage(uint256 out, uint256 minOut);

    constructor(IERC20 base_, IERC20 quote_) {
        base = base_;
        quote = quote_;
    }

    function addLiquidity(uint256 baseAmt, uint256 quoteAmt) external {
        if (reserveBase != 0 || reserveQuote != 0) revert AlreadySeeded();
        if (baseAmt == 0 || quoteAmt == 0) revert ZeroAmount();
        base.safeTransferFrom(msg.sender, address(this), baseAmt);
        quote.safeTransferFrom(msg.sender, address(this), quoteAmt);
        reserveBase = baseAmt;
        reserveQuote = quoteAmt;
        emit LiquidityAdded(msg.sender, baseAmt, quoteAmt);
    }

    function quoteBuy(uint256 quoteIn) public view returns (uint256) {
        return (reserveBase * quoteIn) / (reserveQuote + quoteIn);
    }

    function quoteSell(uint256 baseIn) public view returns (uint256) {
        return (reserveQuote * baseIn) / (reserveBase + baseIn);
    }

    /// @return price tUSD per tMON, 1e18 scaled
    function getPrice() external view returns (uint256) {
        return (reserveQuote * 1e18) / reserveBase;
    }

    function buyBase(uint256 quoteIn, uint256 minBaseOut) external returns (uint256 out) {
        if (quoteIn == 0) revert ZeroAmount();
        out = quoteBuy(quoteIn);
        if (out < minBaseOut) revert Slippage(out, minBaseOut);
        reserveQuote += quoteIn;
        reserveBase -= out;
        quote.safeTransferFrom(msg.sender, address(this), quoteIn);
        base.safeTransfer(msg.sender, out);
        emit Swap(msg.sender, true, quoteIn, out);
    }

    function sellBase(uint256 baseIn, uint256 minQuoteOut) external returns (uint256 out) {
        if (baseIn == 0) revert ZeroAmount();
        out = quoteSell(baseIn);
        if (out < minQuoteOut) revert Slippage(out, minQuoteOut);
        reserveBase += baseIn;
        reserveQuote -= out;
        base.safeTransferFrom(msg.sender, address(this), baseIn);
        quote.safeTransfer(msg.sender, out);
        emit Swap(msg.sender, false, baseIn, out);
    }
}
