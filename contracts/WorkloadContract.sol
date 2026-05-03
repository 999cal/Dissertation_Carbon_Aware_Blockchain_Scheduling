// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title WorkloadContract
 * @notice Provides three transaction workload tiers for scheduler experiments.
 *         Each function emits an event recording execution details so results
 *         can be traced on-chain.
 */
contract WorkloadContract {

    // -----------------------------------------------------------------------
    // Events
    // -----------------------------------------------------------------------

    event SimpleExecuted(
        uint256 indexed logicalTxId,
        uint256 input,
        uint256 result,
        uint256 gasStart,
        uint256 blockNumber,
        uint256 timestamp
    );

    event MediumExecuted(
        uint256 indexed logicalTxId,
        uint256 iterations,
        uint256 result,
        uint256 gasStart,
        uint256 blockNumber,
        uint256 timestamp
    );

    event HeavyExecuted(
        uint256 indexed logicalTxId,
        uint256 hashRounds,
        bytes32 result,
        uint256 gasStart,
        uint256 blockNumber,
        uint256 timestamp
    );

    // -----------------------------------------------------------------------
    // State
    // -----------------------------------------------------------------------

    uint256 public lastSimpleResult;
    uint256 public lastMediumResult;
    bytes32 public lastHeavyResult;
    uint256 public totalTransactions;

    // -----------------------------------------------------------------------
    // Workload functions
    // -----------------------------------------------------------------------

    /**
     * @notice Light workload — basic arithmetic and a state write.
     * @param logicalTxId  Off-chain tracking ID.
     * @param input        Value to square.
     */
    function submitSimple(uint256 logicalTxId, uint256 input) external {
        uint256 gasStart = gasleft();
        uint256 result = (input * input) % 1_000_000_007;
        lastSimpleResult = result;
        totalTransactions++;
        emit SimpleExecuted(
            logicalTxId,
            input,
            result,
            gasStart,
            block.number,
            block.timestamp
        );
    }

    /**
     * @notice Medium workload — summation loop, more gas than simple.
     * @param logicalTxId  Off-chain tracking ID.
     * @param iterations   Number of loop iterations (recommended: 50–200).
     */
    function submitMedium(uint256 logicalTxId, uint256 iterations) external {
        uint256 gasStart = gasleft();
        uint256 sum = 0;
        for (uint256 i = 0; i < iterations; i++) {
            sum += (i * i) % 1_000_000_007;
        }
        lastMediumResult = sum;
        totalTransactions++;
        emit MediumExecuted(
            logicalTxId,
            iterations,
            sum,
            gasStart,
            block.number,
            block.timestamp
        );
    }

    /**
     * @notice Heavy workload — repeated keccak256 hashing, most gas-intensive.
     * @param logicalTxId  Off-chain tracking ID.
     * @param hashRounds   Number of hash rounds (recommended: 20–100).
     */
    function submitHeavy(uint256 logicalTxId, uint256 hashRounds) external {
        uint256 gasStart = gasleft();
        bytes32 acc = keccak256(abi.encodePacked(logicalTxId));
        for (uint256 i = 0; i < hashRounds; i++) {
            acc = keccak256(abi.encodePacked(acc, i));
        }
        lastHeavyResult = acc;
        totalTransactions++;
        emit HeavyExecuted(
            logicalTxId,
            hashRounds,
            acc,
            gasStart,
            block.number,
            block.timestamp
        );
    }

    // -----------------------------------------------------------------------
    // View helpers
    // -----------------------------------------------------------------------

    function getStats() external view returns (
        uint256 _totalTransactions,
        uint256 _lastSimpleResult,
        uint256 _lastMediumResult,
        bytes32 _lastHeavyResult
    ) {
        return (totalTransactions, lastSimpleResult, lastMediumResult, lastHeavyResult);
    }
}
