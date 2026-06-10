const db = require('./db');

function getOutcome(id) {
  return db.prepare('SELECT * FROM outcomes WHERE id = ?').get(id) || null;
}

function getOutcomesByOwner(ownerId) {
  return db.prepare('SELECT * FROM outcomes WHERE ownerId = ?').all(ownerId);
}

function updateOutcome(id, updates) {
  const fields = Object.keys(updates);
  if (fields.length === 0) return getOutcome(id);
  const setClause = fields.map(f => `${f} = ?`).join(', ');
  const values = fields.map(f => updates[f]);
  values.push(new Date().toISOString(), id); // updatedAt, id
  db.prepare(`UPDATE outcomes SET ${setClause}, updatedAt = ? WHERE id = ?`).run(...values);
  return getOutcome(id);
}

function recordStatusChange(id, toStatus, reason, changedBy) {
  const outcome = getOutcome(id);
  if (!outcome) return null;
  const { isValidTransition } = require("./lifecycle");
  if (!isValidTransition(outcome.status, toStatus)) {
    throw new Error(`Invalid lifecycle transition: ${outcome.status} → ${toStatus}`);
  }
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO outcome_history
    (outcomeId, fromStatus, toStatus, reason, changedBy, timestamp)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, outcome.status, toStatus, reason, changedBy, now);
  db.prepare(`
    UPDATE outcomes
    SET status = ?, updatedAt = ?
    WHERE id = ?
  `).run(toStatus, now, id);
  return getOutcome(id);
}

function createOutcome(data) {
  const id = data.id || `out_${Date.now()}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO outcomes (id, title, description, status, ownerId, budget, deadline, hiredFreelancerId, createdAt, updatedAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    data.title || '',
    data.description || '',
    data.status || 'DRAFT',
    data.ownerId || '',
    data.budget || 0,
    data.deadline || '',
    data.hiredFreelancerId || null,
    now,
    now
  );
  // Initial history
  db.prepare(`
    INSERT INTO outcome_history (outcomeId, fromStatus, toStatus, reason, changedBy, timestamp)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, null, data.status || 'DRAFT', 'Initial creation', data.ownerId || '', now);
  return getOutcome(id);
}

function getMessagesForOutcome(outcomeId) {
  return db.prepare('SELECT * FROM messages WHERE outcomeId = ? ORDER BY timestamp ASC').all(outcomeId);
}

function addMessageToOutcome(outcomeId, msg) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO messages (outcomeId, senderId, content, timestamp)
    VALUES (?, ?, ?, ?)
  `).run(
    outcomeId,
    msg.from?.id || msg.senderId || '',
    msg.text || msg.content || '',
    now
  );
  return getMessagesForOutcome(outcomeId).slice(-1)[0];
}

module.exports = {
  getOutcome,
  getOutcomesByOwner,
  updateOutcome,
  recordStatusChange,
  createOutcome,
  getMessagesForOutcome,
  addMessageToOutcome,
  recordEscrowDeposit,
  getContract,
  getMilestone,
  getPayoutForMilestone,
  saveFailedWebhook,
  getUnprocessedWebhooks,
  markWebhookProcessed,
  incrementWebhookRetry,
  getProfile,
  upsertProfile,
  searchFreelancers,
  searchOutcomes,
  createReview,
  getReviewsForUser,
  getReviewByContractAndReviewer,
  updateProfileRating,
  createDispute,
  getDispute,
  getDisputesForContract,
  updateDisputeStatus,
  hasActiveDispute,
  logActivity,
  getActivityForEntity,
};

/**
 * Record escrow deposit transaction in escrow_transactions table
 * @param {Object} opts - { contractId, amount, stripePaymentIntentId, txRef, userId }
 */
function recordEscrowDeposit({ contractId, amount, stripePaymentIntentId, txRef, userId }) {
  const now = new Date().toISOString();
  const type = typeof arguments[0] === "object" && arguments[0].type ? arguments[0].type : "DEPOSIT";
  const status = typeof arguments[0] === "object" && arguments[0].status ? arguments[0].status : "CONFIRMED";
  const milestoneId = typeof arguments[0] === "object" && arguments[0].milestoneId ? arguments[0].milestoneId : null;
  const eventId = typeof arguments[0] === "object" && arguments[0].eventId ? arguments[0].eventId : null;
  const idempotencyKey = `${contractId}-${eventId || stripePaymentIntentId || txRef || Date.now()}`;
  // Check for existing record
  const exists = db.prepare(`SELECT 1 FROM escrow_transactions WHERE id = ?`).get(idempotencyKey);
  if (exists) return idempotencyKey;
  db.prepare(`
    INSERT INTO escrow_transactions
      (id, contractId, milestoneId, type, amount, status, txHash, stripePaymentIntentId, createdAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    idempotencyKey,
    contractId,
    milestoneId,
    type,
    amount,
    status,
    txRef || null,
    stripePaymentIntentId || null,
    now
  );
  return idempotencyKey;
}

function getContract(contractId) {
  return db.prepare('SELECT * FROM contracts WHERE id = ?').get(contractId) || null;
}

function getMilestone(milestoneId) {
  return db.prepare('SELECT * FROM milestones WHERE id = ?').get(milestoneId) || null;
}

function getPayoutForMilestone(milestoneId) {
  return db.prepare(
    `SELECT * FROM escrow_transactions WHERE milestoneId = ? AND type = 'RELEASE' AND status = 'CONFIRMED'`
  ).get(milestoneId) || null;
}

function saveFailedWebhook({ eventId, eventType, payload, error }) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO failed_webhooks (eventId, eventType, payload, error, createdAt)
    VALUES (?, ?, ?, ?, ?)
  `).run(eventId, eventType, JSON.stringify(payload), error, now);
}

function getUnprocessedWebhooks() {
  return db.prepare(
    `SELECT * FROM failed_webhooks WHERE processedAt IS NULL AND retryCount < 5 ORDER BY createdAt ASC`
  ).all();
}

function markWebhookProcessed(id) {
  const now = new Date().toISOString();
  db.prepare(`UPDATE failed_webhooks SET processedAt = ? WHERE id = ?`).run(now, id);
}

function incrementWebhookRetry(id) {
  db.prepare(`UPDATE failed_webhooks SET retryCount = retryCount + 1 WHERE id = ?`).run(id);
}

function searchFreelancers(query) {
  const pattern = `%${query}%`;
  const rows = db.prepare(
    `SELECT * FROM profiles WHERE name LIKE ? OR skills LIKE ? ORDER BY rating DESC, completedJobs DESC LIMIT 50`
  ).all(pattern, pattern);
  return rows.map((row) => {
    if (typeof row.skills === 'string') {
      try { row.skills = JSON.parse(row.skills); } catch { row.skills = []; }
    }
    return row;
  });
}

function searchOutcomes(query) {
  const pattern = `%${query}%`;
  return db.prepare(
    `SELECT * FROM outcomes WHERE title LIKE ? OR description LIKE ? ORDER BY createdAt DESC LIMIT 50`
  ).all(pattern, pattern);
}

function createReview({ id, contractId, reviewerId, revieweeId, rating, comment }) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO reviews (id, contractId, reviewerId, revieweeId, rating, comment, createdAt)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, contractId, reviewerId, revieweeId, rating, comment || null, now);
  return db.prepare('SELECT * FROM reviews WHERE id = ?').get(id);
}

function getReviewsForUser(userId) {
  return db.prepare('SELECT * FROM reviews WHERE revieweeId = ? ORDER BY createdAt DESC').all(userId);
}

function getReviewByContractAndReviewer(contractId, reviewerId) {
  return db.prepare('SELECT * FROM reviews WHERE contractId = ? AND reviewerId = ?').get(contractId, reviewerId) || null;
}

function updateProfileRating(userId) {
  const result = db.prepare(
    'SELECT AVG(rating) as avg, COUNT(*) as count FROM reviews WHERE revieweeId = ?'
  ).get(userId);
  if (result && result.count > 0) {
    db.prepare('UPDATE profiles SET rating = ?, completedJobs = ? WHERE userId = ?')
      .run(Math.round(result.avg * 100) / 100, result.count, userId);
  }
}

function createDispute({ id, contractId, raisedBy, reason }) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO disputes (id, contractId, raisedBy, reason, status, createdAt)
    VALUES (?, ?, ?, ?, 'OPEN', ?)
  `).run(id, contractId, raisedBy, reason || null, now);
  return db.prepare('SELECT * FROM disputes WHERE id = ?').get(id);
}

function getDispute(id) {
  return db.prepare('SELECT * FROM disputes WHERE id = ?').get(id) || null;
}

function getDisputesForContract(contractId) {
  return db.prepare('SELECT * FROM disputes WHERE contractId = ? ORDER BY createdAt DESC').all(contractId);
}

function updateDisputeStatus(id, status) {
  const now = new Date().toISOString();
  db.prepare('UPDATE disputes SET status = ? WHERE id = ?').run(status, id);
  return getDispute(id);
}

function hasActiveDispute(contractId) {
  const row = db.prepare(
    `SELECT 1 FROM disputes WHERE contractId = ? AND status IN ('OPEN', 'UNDER_REVIEW')`
  ).get(contractId);
  return !!row;
}

function logActivity({ entityType, entityId, action, metadata }) {
  const id = `act_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const now = new Date().toISOString();
  const metaJson = JSON.stringify(metadata || {});
  db.prepare(`
    INSERT INTO activity_logs (id, entityType, entityId, action, metadata, createdAt)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, entityType, entityId, action, metaJson, now);
  return { id, entityType, entityId, action, metadata: metadata || {}, createdAt: now };
}

function getActivityForEntity(entityType, entityId) {
  const rows = db.prepare(
    'SELECT * FROM activity_logs WHERE entityType = ? AND entityId = ? ORDER BY createdAt DESC LIMIT 100'
  ).all(entityType, entityId);
  return rows.map((row) => {
    if (typeof row.metadata === 'string') {
      try { row.metadata = JSON.parse(row.metadata); } catch { row.metadata = {}; }
    }
    return row;
  });
}

function getProfile(userId) {
  const row = db.prepare('SELECT * FROM profiles WHERE userId = ?').get(userId) || null;
  if (row && typeof row.skills === 'string') {
    try { row.skills = JSON.parse(row.skills); } catch { row.skills = []; }
  }
  return row;
}

function upsertProfile(userId, { name, bio, skills }) {
  const now = new Date().toISOString();
  const skillsJson = JSON.stringify(Array.isArray(skills) ? skills : []);
  const existing = db.prepare('SELECT 1 FROM profiles WHERE userId = ?').get(userId);
  if (existing) {
    db.prepare(`
      UPDATE profiles SET name = ?, bio = ?, skills = ? WHERE userId = ?
    `).run(name || '', bio || '', skillsJson, userId);
  } else {
    db.prepare(`
      INSERT INTO profiles (userId, name, bio, skills, rating, completedJobs, createdAt)
      VALUES (?, ?, ?, ?, 0, 0, ?)
    `).run(userId, name || '', bio || '', skillsJson, now);
  }
  return getProfile(userId);
}
