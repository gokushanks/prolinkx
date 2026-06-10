const db = require('./db');

// ===============================
// Contract Data Access Layer
// Phase 3 — Contract & Escrow Engine
// ===============================

function createContract(outcomeId, producerId, freelancerId, data) {
  const id = data.id || `contract_${Date.now()}`;
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO contracts
      (id, outcomeId, producerId, freelancerId, title, description,
       totalAmount, currency, status, escrowType, contractAddress, createdAt, updatedAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    outcomeId,
    producerId,
    freelancerId,
    data.title || '',
    data.description || '',
    data.totalAmount,
    data.currency || 'USD',
    data.status || 'DRAFT',
    data.escrowType || 'OFF_CHAIN',
    data.contractAddress || null,
    now,
    now
  );

  // Record initial history
  db.prepare(`
    INSERT INTO contract_history (contractId, fromStatus, toStatus, reason, changedBy, timestamp)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, null, data.status || 'DRAFT', 'Contract created', producerId, now);

  return getContract(id);
}

function getContract(contractId) {
  return db.prepare('SELECT * FROM contracts WHERE id = ?').get(contractId) || null;
}

function getContractByOutcome(outcomeId) {
  return db.prepare('SELECT * FROM contracts WHERE outcomeId = ?').get(outcomeId) || null;
}

function updateContractStatus(contractId, newStatus, changedBy, reason) {
  const updateStatus = db.transaction(() => {
    const contract = getContract(contractId);
    if (!contract) return null;

    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO contract_history (contractId, fromStatus, toStatus, reason, changedBy, timestamp)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(contractId, contract.status, newStatus, reason || '', changedBy || '', now);

    db.prepare(`
      UPDATE contracts SET status = ?, updatedAt = ? WHERE id = ?
    `).run(newStatus, now, contractId);

    return getContract(contractId);
  });

  return updateStatus();
}

function createMilestone(contractId, milestoneData) {
  const id = milestoneData.id || `ms_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO milestones
      (id, contractId, title, description, amount, status, dueDate, submissionHash, createdAt, updatedAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    contractId,
    milestoneData.title || '',
    milestoneData.description || '',
    milestoneData.amount,
    milestoneData.status || 'PENDING',
    milestoneData.dueDate || null,
    milestoneData.submissionHash || null,
    now,
    now
  );

  return getMilestone(id);
}

function getMilestone(milestoneId) {
  return db.prepare('SELECT * FROM milestones WHERE id = ?').get(milestoneId) || null;
}

function getMilestones(contractId) {
  return db.prepare('SELECT * FROM milestones WHERE contractId = ? ORDER BY createdAt ASC').all(contractId);
}

function updateMilestoneStatus(milestoneId, status) {
  const update = db.transaction(() => {
    const now = new Date().toISOString();
    db.prepare(`
      UPDATE milestones SET status = ?, updatedAt = ? WHERE id = ?
    `).run(status, now, milestoneId);
    return getMilestone(milestoneId);
  });

  return update();
}

function updateContractAddress(contractId, address) {
  const now = new Date().toISOString();
  db.prepare('UPDATE contracts SET contractAddress = ?, escrowType = ?, updatedAt = ? WHERE id = ?')
    .run(address, 'ON_CHAIN', now, contractId);
  return getContract(contractId);
}

function recordEscrowTransaction(contractId, milestoneId, type, amount, status) {
  const id = `escrow_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO escrow_transactions (id, contractId, milestoneId, type, amount, status, txHash, createdAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    contractId,
    milestoneId || null,
    type,
    amount,
    status,
    null, // txHash: null until blockchain integration — field is blockchain-ready
    now
  );

  return db.prepare('SELECT * FROM escrow_transactions WHERE id = ?').get(id);
}

module.exports = {
  createContract,
  getContract,
  getContractByOutcome,
  updateContractStatus,
  updateContractAddress,
  createMilestone,
  getMilestone,
  getMilestones,
  updateMilestoneStatus,
  recordEscrowTransaction,
};
