// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// @title Sandviç Kalkanı – frequent batch auction, matched fully on-chain
/// @notice Orders collected during a batch (`batchBlocks` blocks) all clear at ONE uniform price.
///         Tokens are deposited beforehand; `placeOrder` moves no tokens and only writes the
///         caller's own balance/order slots plus the per-tick total of the chosen price tick.
contract BatchAuction {
    using SafeERC20 for IERC20;

    uint8 public constant NUM_TICKS = 21;
    uint256 public constant BASE_PRICE = 0.90e18;
    uint256 public constant TICK_SIZE = 0.01e18;

    IERC20 public immutable base; // tMON
    IERC20 public immutable quote; // tUSD
    uint256 public immutable batchBlocks;

    struct Order {
        uint128 amount; // tMON
        uint8 tick;
        bool exists;
        bool claimed;
    }

    struct Result {
        bool settled;
        uint8 tick;
        uint256 volume;
        uint256 demand; // D(tick)
        uint256 supply; // S(tick)
    }

    mapping(uint256 => mapping(address => mapping(bool => Order))) internal _orders; // batch → user → isBuy
    mapping(uint256 => mapping(uint8 => uint256)) public buyAt; // batch → tick → total tMON
    mapping(uint256 => mapping(uint8 => uint256)) public sellAt;
    mapping(uint256 => Result) public results;
    mapping(address => uint256) public baseBal;
    mapping(address => uint256) public quoteBal;

    event Deposited(address indexed user, uint256 baseAmt, uint256 quoteAmt);
    event Withdrawn(address indexed user, uint256 baseAmt, uint256 quoteAmt);
    event OrderPlaced(uint256 indexed batch, address indexed user, bool isBuy, uint8 tick, uint256 amount);
    event BatchSettled(uint256 indexed batch, uint8 tick, uint256 price, uint256 volume);
    event Claimed(
        uint256 indexed batch, address indexed user, bool isBuy, uint256 filled, uint256 quoteAmount, uint256 refund
    );

    error BadTick();
    error ZeroAmount();
    error OrderExists();
    error NoOrder();
    error AlreadyClaimed();
    error BatchNotOver();
    error AlreadySettled();
    error InsufficientBalance();

    constructor(IERC20 base_, IERC20 quote_, uint256 batchBlocks_) {
        base = base_;
        quote = quote_;
        batchBlocks = batchBlocks_;
    }

    // ───────────────────────── views ─────────────────────────

    function currentBatch() public view returns (uint256) {
        return block.number / batchBlocks;
    }

    /// @notice first block of the next batch (for UI countdowns)
    function batchEndBlock(uint256 batch) external view returns (uint256) {
        return (batch + 1) * batchBlocks;
    }

    function price(uint8 tick) public pure returns (uint256) {
        if (tick >= NUM_TICKS) revert BadTick();
        return BASE_PRICE + uint256(tick) * TICK_SIZE;
    }

    function getOrder(uint256 batch, address user, bool isBuy) external view returns (Order memory) {
        return _orders[batch][user][isBuy];
    }

    function getDepth(uint256 batch) external view returns (uint256[21] memory buys, uint256[21] memory sells) {
        for (uint8 i = 0; i < NUM_TICKS; i++) {
            buys[i] = buyAt[batch][i];
            sells[i] = sellAt[batch][i];
        }
    }

    // ───────────────────────── balances ─────────────────────────

    function deposit(uint256 baseAmt, uint256 quoteAmt) external {
        if (baseAmt > 0) {
            base.safeTransferFrom(msg.sender, address(this), baseAmt);
            baseBal[msg.sender] += baseAmt;
        }
        if (quoteAmt > 0) {
            quote.safeTransferFrom(msg.sender, address(this), quoteAmt);
            quoteBal[msg.sender] += quoteAmt;
        }
        emit Deposited(msg.sender, baseAmt, quoteAmt);
    }

    function withdraw(uint256 baseAmt, uint256 quoteAmt) external {
        if (baseBal[msg.sender] < baseAmt || quoteBal[msg.sender] < quoteAmt) revert InsufficientBalance();
        baseBal[msg.sender] -= baseAmt;
        quoteBal[msg.sender] -= quoteAmt;
        if (baseAmt > 0) base.safeTransfer(msg.sender, baseAmt);
        if (quoteAmt > 0) quote.safeTransfer(msg.sender, quoteAmt);
        emit Withdrawn(msg.sender, baseAmt, quoteAmt);
    }

    // ───────────────────────── orders ─────────────────────────

    /// @notice No token transfer here: only the caller's internal balance, the caller's order slot
    ///         and the per-tick total are written.
    function placeOrder(bool isBuy, uint8 tick, uint128 amount) external {
        if (tick >= NUM_TICKS) revert BadTick();
        if (amount == 0) revert ZeroAmount();
        uint256 batch = currentBatch();
        Order storage o = _orders[batch][msg.sender][isBuy];
        if (o.exists) revert OrderExists();

        if (isBuy) {
            uint256 lock = _lockedQuote(amount, tick);
            if (quoteBal[msg.sender] < lock) revert InsufficientBalance();
            quoteBal[msg.sender] -= lock;
            buyAt[batch][tick] += amount;
        } else {
            if (baseBal[msg.sender] < amount) revert InsufficientBalance();
            baseBal[msg.sender] -= amount;
            sellAt[batch][tick] += amount;
        }
        o.amount = amount;
        o.tick = tick;
        o.exists = true;
        emit OrderPlaced(batch, msg.sender, isBuy, tick, amount);
    }

    // ───────────────────────── settlement ─────────────────────────

    /// @notice Anyone can settle a finished batch. Scans all 21 ticks on-chain and picks the uniform price.
    function settle(uint256 batch) public {
        if (batch >= currentBatch()) revert BatchNotOver();
        Result storage r = results[batch];
        if (r.settled) revert AlreadySettled();

        uint256[21] memory D;
        uint256[21] memory S;
        uint256 acc;
        for (uint8 i = NUM_TICKS; i > 0; i--) {
            acc += buyAt[batch][i - 1];
            D[i - 1] = acc;
        }
        acc = 0;
        for (uint8 i = 0; i < NUM_TICKS; i++) {
            acc += sellAt[batch][i];
            S[i] = acc;
        }

        uint256 bestV;
        uint256 bestImb = type(uint256).max;
        uint8 bestTick;
        for (uint8 i = 0; i < NUM_TICKS; i++) {
            uint256 v = D[i] < S[i] ? D[i] : S[i];
            if (v == 0) continue;
            uint256 imb = D[i] > S[i] ? D[i] - S[i] : S[i] - D[i];
            // ascending scan, update only on strict improvement → ties go to the lowest tick
            if (v > bestV || (v == bestV && imb < bestImb)) {
                bestV = v;
                bestImb = imb;
                bestTick = i;
            }
        }

        r.settled = true;
        r.tick = bestTick;
        r.volume = bestV;
        if (bestV > 0) {
            r.demand = D[bestTick];
            r.supply = S[bestTick];
        }
        emit BatchSettled(batch, bestTick, bestV > 0 ? price(bestTick) : 0, bestV);
    }

    /// @notice Credits fill + refund to the caller's internal balance. Settles first if needed.
    function claim(uint256 batch, bool isBuy) external {
        if (!results[batch].settled) settle(batch);
        Order storage o = _orders[batch][msg.sender][isBuy];
        if (!o.exists) revert NoOrder();
        if (o.claimed) revert AlreadyClaimed();
        o.claimed = true;

        Result memory r = results[batch];
        uint256 amount = o.amount;
        uint256 filled;
        uint256 quoteAmount;
        uint256 refund;

        if (isBuy) {
            uint256 locked = _lockedQuote(amount, o.tick);
            if (r.volume > 0 && o.tick >= r.tick) {
                filled = Math.mulDiv(amount, r.volume, r.demand);
                quoteAmount = Math.mulDiv(filled, price(r.tick), 1e18, Math.Rounding.Ceil);
            }
            refund = locked - quoteAmount;
            baseBal[msg.sender] += filled;
            quoteBal[msg.sender] += refund;
        } else {
            if (r.volume > 0 && o.tick <= r.tick) {
                filled = Math.mulDiv(amount, r.volume, r.supply);
                quoteAmount = Math.mulDiv(filled, price(r.tick), 1e18);
            }
            refund = amount - filled;
            quoteBal[msg.sender] += quoteAmount;
            baseBal[msg.sender] += refund;
        }
        emit Claimed(batch, msg.sender, isBuy, filled, quoteAmount, refund);
    }

    function _lockedQuote(uint256 amount, uint8 tick) internal pure returns (uint256) {
        return Math.mulDiv(amount, price(tick), 1e18, Math.Rounding.Ceil);
    }
}
