// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * ProlinkEscrow.sol
 * Phase 4 — Blockchain Escrow Layer
 *
 * Responsibilities  (blockchain only handles fund settlement):
 *   - Accept ETH deposits for a named milestone (fund)
 *   - Release funds to the designated payee on approval (release)
 *   - Refund the payer if a dispute is resolved in their favour (refund)
 *
 * This contract does NOT enforce any business logic about contracts,
 * freelancers, or lifecycle states — that authority remains in the Node.js
 * backend.  The backend calls this contract AFTER its own state machine
 * permits the operation.
 *
 * Compile with Hardhat:
 *   npx hardhat compile
 * Deploy (after compiling):
 *   node backend/blockchain/deploy-contract.js
 */

contract ProlinkEscrow {

  address public owner;

  enum MilestoneState { UNFUNDED, FUNDED, RELEASED, REFUNDED }

  struct Milestone {
    string    id;
    address   payer;
    address payable payee;
    uint256   amount;
    MilestoneState state;
  }

  mapping(string => Milestone) private _milestones;

  // ── Events ──────────────────────────────────────────────────────────────────
  event Funded   (string indexed milestoneId, address indexed payer,  uint256 amount);
  event Released (string indexed milestoneId, address indexed payee,  uint256 amount);
  event Refunded (string indexed milestoneId, address indexed payer,  uint256 amount);

  // ── Modifiers ────────────────────────────────────────────────────────────────
  modifier onlyOwner() {
    require(msg.sender == owner, "ProlinkEscrow: caller is not owner");
    _;
  }

  constructor() {
    owner = msg.sender;
  }

  // ── Fund ─────────────────────────────────────────────────────────────────────
  /**
   * Producer deposits ETH for a given milestone.
   * @param milestoneId  Off-chain milestone ID (e.g. "ms_1234_abcde")
   * @param payee        Freelancer's wallet address that will receive funds on release
   */
  function fund(string calldata milestoneId, address payable payee) external payable {
    require(msg.value > 0,  "ProlinkEscrow: must send ETH");
    require(
      _milestones[milestoneId].state == MilestoneState.UNFUNDED,
      "ProlinkEscrow: milestone already funded"
    );
    require(payee != address(0), "ProlinkEscrow: invalid payee");

    _milestones[milestoneId] = Milestone({
      id:     milestoneId,
      payer:  msg.sender,
      payee:  payee,
      amount: msg.value,
      state:  MilestoneState.FUNDED
    });

    emit Funded(milestoneId, msg.sender, msg.value);
  }

  // ── Release ───────────────────────────────────────────────────────────────────
  /**
   * Owner (platform wallet) or the original payer approves release to payee.
   * Backend must have already transitioned the milestone to APPROVED before
   * calling this function.
   */
  function release(string calldata milestoneId) external {
    Milestone storage ms = _milestones[milestoneId];
    require(ms.state == MilestoneState.FUNDED,  "ProlinkEscrow: not in FUNDED state");
    require(
      msg.sender == ms.payer || msg.sender == owner,
      "ProlinkEscrow: not authorised"
    );

    ms.state = MilestoneState.RELEASED;
    ms.payee.transfer(ms.amount);

    emit Released(milestoneId, ms.payee, ms.amount);
  }

  // ── Refund ────────────────────────────────────────────────────────────────────
  /**
   * Owner (platform wallet) refunds payer — used when a dispute resolves in
   * the producer's favour.
   */
  function refund(string calldata milestoneId) external onlyOwner {
    Milestone storage ms = _milestones[milestoneId];
    require(ms.state == MilestoneState.FUNDED, "ProlinkEscrow: not in FUNDED state");

    ms.state = MilestoneState.REFUNDED;
    payable(ms.payer).transfer(ms.amount);

    emit Refunded(milestoneId, ms.payer, ms.amount);
  }

  // ── View helpers ─────────────────────────────────────────────────────────────
  function getMilestoneState(string calldata milestoneId) external view returns (uint8) {
    return uint8(_milestones[milestoneId].state);
  }

  function getMilestoneAmount(string calldata milestoneId) external view returns (uint256) {
    return _milestones[milestoneId].amount;
  }
}
