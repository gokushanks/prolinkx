const Database = require("better-sqlite3");

const db = new Database("prolinkx.db");

// Enable foreign keys
db.pragma("foreign_keys = ON");

// Phase 4.5 — Event deduplication for preventing duplicate event processing
db.exec(`
CREATE TABLE IF NOT EXISTS processed_events (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	eventType TEXT NOT NULL,
	txHash TEXT NOT NULL UNIQUE,
	blockNumber INTEGER,
	logIndex INTEGER,
	processedAt TEXT NOT NULL
);
`);

// Phase 12 — Users table for user management
db.exec(`
CREATE TABLE IF NOT EXISTS users (
	id TEXT PRIMARY KEY,
	email TEXT UNIQUE NOT NULL,
	name TEXT,
	role TEXT DEFAULT 'user',
	suspended INTEGER DEFAULT 0,
	suspendedAt TEXT,
	suspendedReason TEXT,
	createdAt TEXT NOT NULL,
	updatedAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_suspended ON users(suspended);
`);

// Initial schema
db.exec(`
CREATE TABLE IF NOT EXISTS outcomes (
	id TEXT PRIMARY KEY,
	title TEXT,
	description TEXT,
	status TEXT,
	ownerId TEXT,
	budget INTEGER,
	deadline TEXT,
	hiredFreelancerId TEXT,
	createdAt TEXT,
	updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS outcome_history (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	outcomeId TEXT,
	fromStatus TEXT,
	toStatus TEXT,
	reason TEXT,
	changedBy TEXT,
	timestamp TEXT,
	FOREIGN KEY(outcomeId) REFERENCES outcomes(id)
);

CREATE TABLE IF NOT EXISTS messages (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	outcomeId TEXT,
	senderId TEXT,
	content TEXT,
	timestamp TEXT,
	FOREIGN KEY(outcomeId) REFERENCES outcomes(id)
);

CREATE TABLE IF NOT EXISTS contracts (
  id TEXT PRIMARY KEY,
  outcomeId TEXT NOT NULL,
  producerId TEXT NOT NULL,
  freelancerId TEXT NOT NULL,
  title TEXT,
  description TEXT,
  totalAmount INTEGER NOT NULL,
  currency TEXT DEFAULT 'USD',
  status TEXT NOT NULL,
  escrowType TEXT DEFAULT 'OFF_CHAIN',
  contractAddress TEXT,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL,
  FOREIGN KEY(outcomeId) REFERENCES outcomes(id)
);

CREATE TABLE IF NOT EXISTS milestones (
  id TEXT PRIMARY KEY,
  contractId TEXT NOT NULL,
  title TEXT,
  description TEXT,
  amount INTEGER NOT NULL,
  status TEXT NOT NULL,
  dueDate TEXT,
  submissionHash TEXT,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL,
  FOREIGN KEY(contractId) REFERENCES contracts(id)
);

CREATE TABLE IF NOT EXISTS escrow_transactions (
  id TEXT PRIMARY KEY,
  contractId TEXT NOT NULL,
  milestoneId TEXT,
  type TEXT NOT NULL,
  amount INTEGER NOT NULL,
  status TEXT NOT NULL,
  txHash TEXT,
  stripePaymentIntentId TEXT,
  createdAt TEXT NOT NULL,
  FOREIGN KEY(contractId) REFERENCES contracts(id),
  FOREIGN KEY(milestoneId) REFERENCES milestones(id)
);

CREATE TABLE IF NOT EXISTS contract_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contractId TEXT NOT NULL,
  fromStatus TEXT,
  toStatus TEXT,
  reason TEXT,
  changedBy TEXT,
  timestamp TEXT NOT NULL,
  FOREIGN KEY(contractId) REFERENCES contracts(id)
);
`);

// Migration: add stripePaymentIntentId column for existing DBs created before this schema change
try { db.exec(`ALTER TABLE escrow_transactions ADD COLUMN stripePaymentIntentId TEXT`); } catch (e) { /* column already exists */ }

// DB-level uniqueness: prevent race-condition duplicate processing of same Stripe payment
db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_escrow_stripe_pi ON escrow_transactions(stripePaymentIntentId) WHERE stripePaymentIntentId IS NOT NULL;`);

// Phase 11 Step 3 — Idempotency Enforcement (DB Level)
// Prevent duplicate transactions via unique constraints on external payment identifiers
db.exec(`
CREATE UNIQUE INDEX IF NOT EXISTS idx_escrow_txhash ON escrow_transactions(txHash) WHERE txHash IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_escrow_stripe_id ON escrow_transactions(stripePaymentIntentId) WHERE stripePaymentIntentId IS NOT NULL;
`);

// Phase 11 Step 3 — Idempotency tracking table
// Track processed idempotency keys to prevent duplicate operations in flight
db.exec(`
CREATE TABLE IF NOT EXISTS idempotency_keys (
  id TEXT PRIMARY KEY,
  operationType TEXT NOT NULL,
  operationId TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PROCESSING',
  result TEXT,
  createdAt TEXT NOT NULL,
  completedAt TEXT
);
CREATE INDEX IF NOT EXISTS idx_idempotency_operation ON idempotency_keys(operationType, operationId);
`);

// Failed webhook events for retry/reconciliation
db.exec(`
CREATE TABLE IF NOT EXISTS failed_webhooks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  eventId TEXT NOT NULL,
  eventType TEXT NOT NULL,
  payload TEXT NOT NULL,
  error TEXT,
  retryCount INTEGER DEFAULT 0,
  processedAt TEXT,
  createdAt TEXT NOT NULL
);
`);

// Phase 8 — Notifications
db.exec(`
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  userId TEXT NOT NULL,
  type TEXT NOT NULL,
  message TEXT,
  read INTEGER DEFAULT 0,
  createdAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(userId, read);
`);

// Phase 8 — Search indexes
db.exec(`
CREATE INDEX IF NOT EXISTS idx_profiles_name ON profiles(name);
CREATE INDEX IF NOT EXISTS idx_outcomes_title ON outcomes(title);
`);

// Phase 8 — User Profiles
db.exec(`
CREATE TABLE IF NOT EXISTS profiles (
  userId TEXT PRIMARY KEY,
  name TEXT,
  bio TEXT,
  skills TEXT DEFAULT '[]',
  rating REAL DEFAULT 0,
  completedJobs INTEGER DEFAULT 0,
  createdAt TEXT NOT NULL
);
`);

// Phase 8 — Reviews / Reputation
db.exec(`
CREATE TABLE IF NOT EXISTS reviews (
  id TEXT PRIMARY KEY,
  contractId TEXT NOT NULL,
  reviewerId TEXT NOT NULL,
  revieweeId TEXT NOT NULL,
  rating INTEGER NOT NULL,
  comment TEXT,
  createdAt TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_reviews_unique ON reviews(contractId, reviewerId);
CREATE INDEX IF NOT EXISTS idx_reviews_reviewee ON reviews(revieweeId);
`);

// Phase 8 — Disputes
db.exec(`
CREATE TABLE IF NOT EXISTS disputes (
  id TEXT PRIMARY KEY,
  contractId TEXT NOT NULL,
  raisedBy TEXT NOT NULL,
  reason TEXT,
  status TEXT NOT NULL,
  createdAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_disputes_contract ON disputes(contractId);
`);

// Phase 8 — Activity Timeline
db.exec(`
CREATE TABLE IF NOT EXISTS activity_logs (
  id TEXT PRIMARY KEY,
  entityType TEXT NOT NULL,
  entityId TEXT NOT NULL,
  action TEXT NOT NULL,
  metadata TEXT DEFAULT '{}',
  createdAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_activity_entity ON activity_logs(entityType, entityId);
`);

// Phase 9 — Database performance indexes
db.exec(`
CREATE INDEX IF NOT EXISTS idx_contracts_status ON contracts(status);
CREATE INDEX IF NOT EXISTS idx_messages_outcomeId ON messages(outcomeId);
CREATE INDEX IF NOT EXISTS idx_activity_entity ON activity_logs(entityType, entityId);
`);

// Phase 13 — Compliance & Governance Layer
db.exec(`
CREATE TABLE IF NOT EXISTS kyc_profiles (
  id TEXT PRIMARY KEY,
  userId TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'NOT_STARTED',
  provider TEXT,
  verificationLevel TEXT DEFAULT 'LEVEL_0',
  documentType TEXT,
  country TEXT,
  verificationId TEXT,
  riskScore REAL DEFAULT 0,
  rejectionReason TEXT,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL,
  verifiedAt TEXT,
  FOREIGN KEY(userId) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_kyc_user ON kyc_profiles(userId);
CREATE INDEX IF NOT EXISTS idx_kyc_status ON kyc_profiles(status);
`);

// Compliance reports for audit and governance
db.exec(`
CREATE TABLE IF NOT EXISTS compliance_reports (
  id TEXT PRIMARY KEY,
  reportType TEXT NOT NULL,
  entityType TEXT NOT NULL,
  entityId TEXT NOT NULL,
  status TEXT DEFAULT 'PENDING',
  description TEXT,
  findings TEXT,
  recommendations TEXT,
  createdBy TEXT,
  reviewedBy TEXT,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL,
  reviewedAt TEXT
);
CREATE INDEX IF NOT EXISTS idx_compliance_entity ON compliance_reports(entityType, entityId);
CREATE INDEX IF NOT EXISTS idx_compliance_status ON compliance_reports(status);
`);

// Detailed audit trail for compliance actions
db.exec(`
CREATE TABLE IF NOT EXISTS compliance_audit (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  entityType TEXT NOT NULL,
  entityId TEXT NOT NULL,
  userId TEXT,
  adminId TEXT,
  changes TEXT,
  reason TEXT,
  status TEXT,
  ipAddress TEXT,
  userAgent TEXT,
  createdAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_action ON compliance_audit(action);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON compliance_audit(entityType, entityId);
CREATE INDEX IF NOT EXISTS idx_audit_user ON compliance_audit(userId);
CREATE INDEX IF NOT EXISTS idx_audit_admin ON compliance_audit(adminId);
`);

// Phase 13 Step 2 — Risk Scoring System
db.exec(`
CREATE TABLE IF NOT EXISTS risk_scores (
  userId TEXT PRIMARY KEY,
  score INTEGER NOT NULL DEFAULT 25,
  riskLevel TEXT DEFAULT 'LOW',
  flags TEXT DEFAULT '[]',
  largeTransactionCount INTEGER DEFAULT 0,
  disputeFrequency REAL DEFAULT 0,
  newAccountPayoutAge INTEGER DEFAULT 999,
  rapidWithdrawalCount INTEGER DEFAULT 0,
  lastScoreUpdate TEXT NOT NULL,
  nextReviewDate TEXT,
  reviewedBy TEXT,
  reviewNotes TEXT,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL,
  FOREIGN KEY(userId) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_risk_score ON risk_scores(score);
CREATE INDEX IF NOT EXISTS idx_risk_level ON risk_scores(riskLevel);
CREATE INDEX IF NOT EXISTS idx_risk_update ON risk_scores(lastScoreUpdate);
`);

// Phase 13 Step 3 — Financial Audit Logging
db.exec(`
CREATE TABLE IF NOT EXISTS financial_audit_logs (
  id TEXT PRIMARY KEY,
  contractId TEXT,
  transactionType TEXT NOT NULL,
  amount INTEGER NOT NULL,
  currency TEXT DEFAULT 'USD',
  userId TEXT NOT NULL,
  adminId TEXT,
  action TEXT NOT NULL,
  sourceSystem TEXT,
  stripePaymentIntentId TEXT,
  txHash TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING',
  reason TEXT,
  metadata TEXT DEFAULT '{}',
  ipAddress TEXT,
  userAgent TEXT,
  createdAt TEXT NOT NULL,
  FOREIGN KEY(contractId) REFERENCES contracts(id),
  FOREIGN KEY(userId) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_contract ON financial_audit_logs(contractId);
CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON financial_audit_logs(userId);
CREATE INDEX IF NOT EXISTS idx_audit_logs_type ON financial_audit_logs(transactionType);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON financial_audit_logs(action);
CREATE INDEX IF NOT EXISTS idx_audit_logs_date ON financial_audit_logs(createdAt);
CREATE INDEX IF NOT EXISTS idx_audit_logs_stripe ON financial_audit_logs(stripePaymentIntentId);
`);

// Phase 13 Step 4 — Contract Versioning System
db.exec(`
CREATE TABLE IF NOT EXISTS contract_versions (
  id TEXT PRIMARY KEY,
  contractId TEXT NOT NULL,
  version INTEGER NOT NULL,
  terms TEXT,
  metadata TEXT DEFAULT '{}',
  createdBy TEXT NOT NULL,
  createdAt TEXT NOT NULL,
  FOREIGN KEY(contractId) REFERENCES contracts(id)
);
CREATE INDEX IF NOT EXISTS idx_contract_versions_id ON contract_versions(contractId);
CREATE INDEX IF NOT EXISTS idx_contract_versions_version ON contract_versions(contractId, version);
`);

// Phase 13 Step 5 — Invoice System
db.exec(`
CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  contractId TEXT NOT NULL,
  payerId TEXT NOT NULL,
  payeeId TEXT NOT NULL,
  amount INTEGER NOT NULL,
  currency TEXT DEFAULT 'USD',
  status TEXT DEFAULT 'PENDING',
  metadata TEXT DEFAULT '{}',
  createdBy TEXT NOT NULL,
  createdAt TEXT NOT NULL,
  updatedAt TEXT,
  FOREIGN KEY(contractId) REFERENCES contracts(id),
  FOREIGN KEY(payerId) REFERENCES users(id),
  FOREIGN KEY(payeeId) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_invoices_contract ON invoices(contractId);
CREATE INDEX IF NOT EXISTS idx_invoices_payer ON invoices(payerId);
CREATE INDEX IF NOT EXISTS idx_invoices_payee ON invoices(payeeId);
CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices(status);
CREATE INDEX IF NOT EXISTS idx_invoices_date ON invoices(createdAt);
`);

// Phase 13 Step 6 — GDPR / Data Governance
db.exec(`
CREATE TABLE IF NOT EXISTS gdpr_exports (
  id TEXT PRIMARY KEY,
  userId TEXT NOT NULL,
  exportType TEXT NOT NULL,
  recordCount INTEGER DEFAULT 0,
  status TEXT DEFAULT 'PENDING',
  exportedAt TEXT NOT NULL,
  expiresAt TEXT,
  FOREIGN KEY(userId) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_exports_user ON gdpr_exports(userId);
CREATE INDEX IF NOT EXISTS idx_exports_date ON gdpr_exports(exportedAt);
`);

db.exec(`
CREATE TABLE IF NOT EXISTS gdpr_deletions (
  id TEXT PRIMARY KEY,
  userId TEXT NOT NULL,
  deletionType TEXT NOT NULL,
  recordsAffected INTEGER DEFAULT 0,
  preservedFinancialRecords INTEGER DEFAULT 1,
  status TEXT DEFAULT 'PENDING',
  deletedAt TEXT NOT NULL,
  FOREIGN KEY(userId) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_deletions_user ON gdpr_deletions(userId);
CREATE INDEX IF NOT EXISTS idx_deletions_date ON gdpr_deletions(deletedAt);
`);

// Seed data for development: only if table is empty and not in production
if (process.env.NODE_ENV !== 'production') {
	const count = db.prepare('SELECT COUNT(*) as n FROM outcomes').get().n;
	if (count === 0) {
		const now = new Date().toISOString();
		const outcomes = [
			{
				id: 'out_001',
				title: 'ML Model to 90% Accuracy',
				description: 'Sentiment analysis for DeFi social signals',
				status: 'DRAFT',
				ownerId: 'producer_123',
				budget: 12000,
				deadline: '2026-02-15',
				hiredFreelancerId: null,
				createdAt: now,
				updatedAt: now
			},
			{
				id: 'out_002',
				title: 'Smart Contract Audit',
				description: 'Full security audit for NFT marketplace',
				status: 'FEASIBLE',
				ownerId: 'producer_123',
				budget: 8200,
				deadline: '2026-02-10',
				hiredFreelancerId: null,
				createdAt: now,
				updatedAt: now
			},
			{
				id: 'out_003',
				title: 'API Integration Suite',
				description: 'Connect 5 blockchain data providers',
				status: 'SHORTLIST_READY',
				ownerId: 'producer_123',
				budget: 6800,
				deadline: '2026-02-20',
				hiredFreelancerId: null,
				createdAt: now,
				updatedAt: now
			}
		];
		const insertOutcome = db.prepare(`INSERT INTO outcomes (id, title, description, status, ownerId, budget, deadline, hiredFreelancerId, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
		const insertHistory = db.prepare(`INSERT INTO outcome_history (outcomeId, fromStatus, toStatus, reason, changedBy, timestamp) VALUES (?, ?, ?, ?, ?, ?)`);
		for (const o of outcomes) {
			insertOutcome.run(o.id, o.title, o.description, o.status, o.ownerId, o.budget, o.deadline, o.hiredFreelancerId, o.createdAt, o.updatedAt);
			insertHistory.run(o.id, null, o.status, 'Initial creation', o.ownerId, o.createdAt);
		}
		// Add extra history for out_002 and out_003 to match legacy
		insertHistory.run('out_002', 'DRAFT', 'FEASIBILITY_RUNNING', 'Analysis started', 'producer_123', now);
		insertHistory.run('out_002', 'FEASIBILITY_RUNNING', 'FEASIBLE', 'Analysis complete', 'producer_123', now);
		insertHistory.run('out_003', 'DRAFT', 'FEASIBILITY_RUNNING', 'Analysis started', 'producer_123', now);
		insertHistory.run('out_003', 'FEASIBILITY_RUNNING', 'FEASIBLE', 'Analysis complete', 'producer_123', now);
		insertHistory.run('out_003', 'FEASIBLE', 'SHORTLIST_READY', 'Candidates shortlisted', 'producer_123', now);
		console.log('[db] Seeded initial outcomes (dev only)');
	}
}

module.exports = db;
