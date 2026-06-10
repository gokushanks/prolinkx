// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * Escrow.sol
 * Phase 4 — Blockchain Escrow Layer
 *
 * Minimal escrow contract.  Business logic lives in the Node.js backend;
 * this contract only handles fund custody and settlement.
 *
 * Flow:
 *   1. Deploy with freelancer address and per-milestone amounts.
 *   2. Producer calls deposit() sending exactly the sum of all milestone amounts.
 *   3. Producer calls approveMilestone(id) when work is verified off-chain.
 *   4. Producer calls releasePayment(id) to transfer that milestone's ETH to freelancer.
 *   5. Producer calls refund() at any time to reclaim remaining (unreleased) balance.
 *
 * Compile:  npx hardhat compile
 * Deploy:   node backend/blockchain/deploy-contract.js
 */

contract Escrow {

    address public producer;
    address payable public freelancer;
    bool public funded;

    enum MilestoneStatus { PENDING, APPROVED, PAID }

    struct Milestone {
        uint256       amount;
        MilestoneStatus status;
    }

    Milestone[] public milestones;

    // ── Events ────────────────────────────────────────────────────────────────
    event EscrowFunded  (address indexed payer,      uint256 amount);
    event MilestonePaid (uint256 indexed milestoneId, address indexed freelancer, uint256 amount);
    event RefundIssued  (address indexed producer,   uint256 amount);

    // ── Modifiers ─────────────────────────────────────────────────────────────
    modifier onlyProducer() {
        require(msg.sender == producer, "Escrow: caller is not producer");
        _;
    }

    /**
     * @param _freelancer  Wallet address that receives milestone payments.
     * @param _amounts     Array of per-milestone amounts in wei.
     *                     deposit() must match their exact sum.
     */
    constructor(address payable _freelancer, uint256[] memory _amounts) {
        require(_freelancer != address(0), "Escrow: invalid freelancer address");
        require(_amounts.length > 0,       "Escrow: need at least one milestone");

        producer   = msg.sender;
        freelancer = _freelancer;

        for (uint256 i = 0; i < _amounts.length; i++) {
            require(_amounts[i] > 0, "Escrow: milestone amount must be > 0");
            milestones.push(Milestone({ amount: _amounts[i], status: MilestoneStatus.PENDING }));
        }
    }

    // ── deposit ───────────────────────────────────────────────────────────────
    /**
     * Producer funds the contract in a single deposit equal to the sum of
     * all milestone amounts.  Can only be called once.
     */
    function deposit() external payable onlyProducer {
        require(!funded, "Escrow: already funded");

        uint256 total = 0;
        for (uint256 i = 0; i < milestones.length; i++) {
            total += milestones[i].amount;
        }
        require(msg.value == total, "Escrow: deposit must equal total milestone amounts");

        funded = true;
        emit EscrowFunded(msg.sender, msg.value);
    }

    // ── approveMilestone ──────────────────────────────────────────────────────
    /**
     * Producer marks a milestone as approved after verifying the deliverable
     * off-chain.  Only the producer can call this.
     */
    function approveMilestone(uint256 milestoneId) external onlyProducer {
        require(milestoneId < milestones.length,                           "Escrow: invalid milestone");
        require(milestones[milestoneId].status == MilestoneStatus.PENDING, "Escrow: not in PENDING state");

        milestones[milestoneId].status = MilestoneStatus.APPROVED;
    }

    // ── releasePayment ────────────────────────────────────────────────────────
    /**
     * Transfers the milestone's ETH to the freelancer.
     * Milestone must have been approved first.
     */
    function releasePayment(uint256 milestoneId) external onlyProducer {
        require(milestoneId < milestones.length,                             "Escrow: invalid milestone");
        Milestone storage ms = milestones[milestoneId];
        require(ms.status == MilestoneStatus.APPROVED, "Escrow: not in APPROVED state");

        ms.status = MilestoneStatus.PAID;
        freelancer.transfer(ms.amount);

        emit MilestonePaid(milestoneId, freelancer, ms.amount);
    }

    // ── refund ────────────────────────────────────────────────────────────────
    /**
     * Returns the remaining contract balance (all unreleased milestone funds)
     * to the producer.  Any already-paid milestone amounts are not affected.
     */
    function refund() external onlyProducer {
        uint256 balance = address(this).balance;
        require(balance > 0, "Escrow: nothing to refund");

        payable(producer).transfer(balance);
        emit RefundIssued(producer, balance);
    }

    // ── View helpers ──────────────────────────────────────────────────────────
    function milestoneCount() external view returns (uint256) {
        return milestones.length;
    }

    function milestoneStatus(uint256 milestoneId) external view returns (uint8) {
        require(milestoneId < milestones.length, "Escrow: invalid milestone");
        return uint8(milestones[milestoneId].status);
    }
}
