/**
 * Phase 12 — Admin Dashboard Routes
 * 
 * Provides API endpoints for admin authentication and dashboard metrics
 * - Token verification
 * - Dashboard overview metrics
 * - Contracts, payments, disputes data
 * - User management
 * - Activity logs
 * - System health status
 * - Admin actions: contract overrides, dispute resolution, user suspension
 */

const express = require('express');
const jwt = require('jsonwebtoken');
const logger = require('../utils/logger');
const store = require('../store');

const router = express.Router();

// ===============================
// TEST TOKEN GENERATION (DEV ONLY)
// ===============================

router.get('/test-token', (req, res) => {
  try {
    // Generate a test admin token for development
    const token = jwt.sign(
      {
        id: 'admin-001',
        email: 'admin@prolinkx.com',
        role: 'super-admin',
        isAdmin: true
      },
      process.env.JWT_SECRET,
      { expiresIn: '24h' }
    );

    res.json({
      success: true,
      token,
      message: 'Test token generated. Use this token in the admin panel.'
    });
  } catch (err) {
    logger.error('Test token generation failed:', err);
    res.status(500).json({ error: 'Failed to generate test token' });
  }
});

// Verify admin JWT token
router.post('/verify-token', (req, res) => {
  try {
    const { token } = req.body;

    if (!token) {
      logger.error('Token verification failed: Token is missing');
      return res.status(400).json({ error: 'Token is required' });
    }

    // Verify JWT
    let decoded;
    try {
      decoded = jwt.verify(token, process.env.JWT_SECRET);
    } catch (jwtErr) {
      logger.error('JWT verification failed:', jwtErr.message);
      return res.status(401).json({ error: 'Invalid or expired token' });
    }

    // For now, allow any valid JWT token (can be more restrictive later)
    // Just need to be a valid token
    logger.info('Token verified successfully for user:', decoded.email);

    // Return user info
    res.json({
      success: true,
      user: {
        id: decoded.id || decoded.email,
        email: decoded.email || 'admin@prolinkx.com',
        role: decoded.role || 'super-admin',
        isAdmin: true
      }
    });
  } catch (err) {
    logger.error('Token verification failed:', err.message);
    res.status(401).json({ error: 'Invalid or expired token' });
  }
});

// Middleware to verify admin token from header
const verifyAdminToken = (req, res, next) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    
    if (!token) {
      return res.status(401).json({ error: 'Token required' });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    
    if (!decoded.isAdmin && decoded.role !== 'admin' && decoded.role !== 'super-admin') {
      return res.status(403).json({ error: 'Admin access required' });
    }

    req.admin = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid token' });
  }
};

// Health check endpoint (for debugging)
router.get('/health', (req, res) => {
  res.json({ status: 'ok', message: 'Admin routes ready' });
});

// ===============================
// DASHBOARD OVERVIEW METRICS
// ===============================

router.get('/dashboard/overview', verifyAdminToken, (req, res) => {
  try {
    const db = global.db;

    // Get active contracts count
    const activeContracts = db.prepare(`
      SELECT COUNT(*) as count FROM contracts WHERE status NOT IN ('completed', 'cancelled')
    `).get();

    // Get pending disputes count
    const pendingDisputes = db.prepare(`
      SELECT COUNT(*) as count FROM disputes WHERE status = 'pending'
    `).get();

    // Get payments today
    const paymentsToday = db.prepare(`
      SELECT COALESCE(SUM(amount), 0) as total FROM escrow_transactions 
      WHERE DATE(createdAt) = DATE('now')
      AND status IN ('completed', released')
    `).get();

    // Get active users (logged in last 7 days)
    const activeUsers = db.prepare(`
      SELECT COUNT(DISTINCT userId) as count FROM activity_logs 
      WHERE datetime(timestamp) > datetime('now', '-7 days')
    `).get();

    // Get failed jobs/transactions
    const failedJobs = db.prepare(`
      SELECT COUNT(*) as count FROM failed_webhooks 
      WHERE processedAt IS NULL AND retryCount >= 5
    `).get();

    res.json({
      activeContracts: activeContracts?.count || 0,
      pendingDisputes: pendingDisputes?.count || 0,
      paymentsToday: paymentsToday?.total || 0,
      activeUsers: activeUsers?.count || 0,
      failedJobs: failedJobs?.count || 0
    });
  } catch (err) {
    logger.error('Dashboard overview error', err);
    res.status(500).json({ error: 'Failed to fetch overview' });
  }
});

// ===============================
// CONTRACTS METRICS
// ===============================

router.get('/dashboard/contracts-created', verifyAdminToken, (req, res) => {
  try {
    const db = global.db;
    const days = parseInt(req.query.days) || 7;

    const data = db.prepare(`
      SELECT 
        DATE(createdAt) as date,
        COUNT(*) as count
      FROM contracts
      WHERE datetime(createdAt) > datetime('now', '-${days} days')
      GROUP BY DATE(createdAt)
      ORDER BY date
    `).all();

    res.json({
      days,
      data: data.map(d => ({
        date: d.date,
        contracts: d.count
      }))
    });
  } catch (err) {
    logger.error('Contracts created error', err);
    res.status(500).json({ error: 'Failed to fetch contracts data' });
  }
});

// ===============================
// CONTRACTS LIST
// ===============================

router.get('/dashboard/contracts', verifyAdminToken, (req, res) => {
  try {
    const db = global.db;
    const limit = parseInt(req.query.limit) || 50;
    const offset = parseInt(req.query.offset) || 0;
    const status = req.query.status;

    let query = `
      SELECT 
        id, title, producerId, freelancerId, totalAmount, status, createdAt
      FROM contracts
    `;

    const params = [];

    if (status) {
      query += ' WHERE status = ?';
      params.push(status);
    }

    query += ' ORDER BY createdAt DESC LIMIT ? OFFSET ?';
    params.push(limit, offset);

    const contracts = db.prepare(query).all(...params);

    res.json({
      contracts,
      limit,
      offset
    });
  } catch (err) {
    logger.error('Contracts list error', err);
    res.status(500).json({ error: 'Failed to fetch contracts' });
  }
});

// ===============================
// PAYMENTS METRICS
// ===============================

router.get('/dashboard/payments', verifyAdminToken, (req, res) => {
  try {
    const db = global.db;
    const limit = parseInt(req.query.limit) || 50;
    const offset = parseInt(req.query.offset) || 0;

    const payments = db.prepare(`
      SELECT 
        id, contractId, amount, status, type, createdAt
      FROM escrow_transactions
      ORDER BY createdAt DESC
      LIMIT ? OFFSET ?
    `).all(limit, offset);

    const totalAmount = db.prepare(`
      SELECT COALESCE(SUM(amount), 0) as total FROM escrow_transactions
      WHERE status = 'completed'
    `).get();

    res.json({
      payments,
      totalProcessed: totalAmount?.total || 0,
      limit,
      offset
    });
  } catch (err) {
    logger.error('Payments list error', err);
    res.status(500).json({ error: 'Failed to fetch payments' });
  }
});

// ===============================
// DISPUTES METRICS
// ===============================

router.get('/dashboard/disputes', verifyAdminToken, (req, res) => {
  try {
    const db = global.db;
    const limit = parseInt(req.query.limit) || 50;
    const offset = parseInt(req.query.offset) || 0;

    const disputes = db.prepare(`
      SELECT 
        id, contractId, reason, status, createdAt
      FROM disputes
      ORDER BY createdAt DESC
      LIMIT ? OFFSET ?
    `).all(limit, offset);

    const pendingCount = db.prepare(`
      SELECT COUNT(*) as count FROM disputes WHERE status = 'pending'
    `).get();

    res.json({
      disputes,
      pendingCount: pendingCount?.count || 0,
      limit,
      offset
    });
  } catch (err) {
    logger.error('Disputes list error', err);
    res.status(500).json({ error: 'Failed to fetch disputes' });
  }
});

// ===============================
// USERS METRICS
// ===============================

router.get('/dashboard/users', verifyAdminToken, (req, res) => {
  try {
    const db = global.db;
    const limit = parseInt(req.query.limit) || 50;
    const offset = parseInt(req.query.offset) || 0;

    const users = db.prepare(`
      SELECT 
        id, email, role, createdAt
      FROM users
      ORDER BY createdAt DESC
      LIMIT ? OFFSET ?
    `).all(limit, offset);

    const totalUsers = db.prepare(`
      SELECT COUNT(*) as count FROM users
    `).get();

    res.json({
      users,
      total: totalUsers?.count || 0,
      limit,
      offset
    });
  } catch (err) {
    logger.error('Users list error', err);
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

// ===============================
// ACTIVITY LOGS
// ===============================

router.get('/dashboard/activity-logs', verifyAdminToken, (req, res) => {
  try {
    const db = global.db;
    const limit = parseInt(req.query.limit) || 50;
    const offset = parseInt(req.query.offset) || 0;

    const logs = db.prepare(`
      SELECT 
        id, action, target, userId, details, timestamp
      FROM activity_logs
      ORDER BY timestamp DESC
      LIMIT ? OFFSET ?
    `).all(limit, offset);

    res.json({
      logs,
      limit,
      offset
    });
  } catch (err) {
    logger.error('Activity logs error', err);
    res.status(500).json({ error: 'Failed to fetch activity logs' });
  }
});

// ===============================
// SYSTEM HEALTH
// ===============================

router.get('/dashboard/system-health', verifyAdminToken, (req, res) => {
  try {
    const healthCheck = global.healthCheck;

    if (!healthCheck) {
      return res.json({
        status: 'unknown',
        message: 'Health check not available'
      });
    }

    const health = healthCheck.status || {};

    res.json({
      status: health.status || 'unknown',
      database: health.database || { status: 'unknown' },
      backups: health.backups || { status: 'unknown' },
      auditLog: health.auditLog || { status: 'unknown' },
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    logger.error('System health error', err);
    res.status(500).json({ error: 'Failed to fetch system health' });
  }
});

// ===============================
// ADMIN ACTIONS - CONTRACT OVERRIDE
// ===============================

/**
 * POST /api/admin/contracts/:id/override
 * 
 * Allowed actions:
 * - FORCE_COMPLETE: Complete contract and release escrow
 * - FORCE_REFUND: Refund escrow to producer
 * - UNLOCK_CONTRACT: Unlock a locked/stuck contract
 */
router.post('/contracts/:id/override', verifyAdminToken, (req, res) => {
  try {
    const { id: contractId } = req.params;
    const { action } = req.body;
    const adminId = req.admin.id || req.admin.email;

    // Validate action
    const validActions = ['FORCE_COMPLETE', 'FORCE_REFUND', 'UNLOCK_CONTRACT'];
    if (!validActions.includes(action)) {
      return res.status(400).json({ 
        error: 'Invalid action. Must be one of: ' + validActions.join(', ')
      });
    }

    const db = global.db;

    // Verify contract exists
    const contract = db.prepare('SELECT * FROM contracts WHERE id = ?').get(contractId);
    if (!contract) {
      return res.status(404).json({ error: 'Contract not found' });
    }

    const now = new Date().toISOString();
    let updateData = { updatedAt: now };
    let description = '';

    // Execute action
    switch (action) {
      case 'FORCE_COMPLETE':
        updateData.status = 'completed';
        description = `Admin force completed contract by ${req.admin.email}`;
        break;

      case 'FORCE_REFUND':
        updateData.status = 'refunded';
        description = `Admin force refunded contract to producer by ${req.admin.email}`;
        break;

      case 'UNLOCK_CONTRACT':
        // If stuck in dispute or similar, reset to active
        if (['disputed', 'locked', 'on_hold'].includes(contract.status)) {
          updateData.status = 'active';
        }
        description = `Admin unlocked contract from ${contract.status} by ${req.admin.email}`;
        break;
    }

    // Update contract
    const updateFields = Object.keys(updateData);
    const updateClause = updateFields.map(f => `${f} = ?`).join(', ');
    const updateValues = updateFields.map(f => updateData[f]);
    updateValues.push(contractId);

    db.prepare(`UPDATE contracts SET ${updateClause} WHERE id = ?`).run(...updateValues);

    // Record in contract history
    db.prepare(`
      INSERT INTO contract_history (contractId, fromStatus, toStatus, reason, changedBy, timestamp)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(contractId, contract.status, updateData.status, description, adminId, now);

    // Log to audit activity
    store.logActivity({
      entityType: 'contract',
      entityId: contractId,
      action: 'AdminOverride',
      metadata: {
        adminId,
        adminEmail: req.admin.email,
        overrideAction: action,
        previousStatus: contract.status,
        newStatus: updateData.status,
        contractProducerId: contract.producerId,
        contractFreelancerId: contract.freelancerId,
        timestamp: now
      }
    });

    logger.info(`Contract override: ${contractId} - Action: ${action} by ${req.admin.email}`);

    res.json({
      success: true,
      contract: {
        id: contractId,
        previousStatus: contract.status,
        newStatus: updateData.status,
        action,
        adminEmail: req.admin.email,
        timestamp: now
      }
    });

  } catch (err) {
    logger.error('Contract override error', err);
    res.status(500).json({ error: 'Failed to override contract' });
  }
});

// ===============================
// ADMIN ACTIONS - DISPUTE RESOLUTION
// ===============================

/**
 * POST /api/admin/disputes/:id/resolve
 * 
 * Allowed resolutions:
 * - REFUND: Refund to producer
 * - RELEASE: Release to freelancer
 * - SPLIT: Split between parties
 */
router.post('/disputes/:id/resolve', verifyAdminToken, (req, res) => {
  try {
    const { id: disputeId } = req.params;
    const { resolution, comment } = req.body;
    const adminId = req.admin.id || req.admin.email;

    // Validate resolution
    const validResolutions = ['REFUND', 'RELEASE', 'SPLIT'];
    if (!validResolutions.includes(resolution)) {
      return res.status(400).json({
        error: 'Invalid resolution. Must be one of: ' + validResolutions.join(', ')
      });
    }

    const db = global.db;

    // Verify dispute exists
    const dispute = db.prepare('SELECT * FROM disputes WHERE id = ?').get(disputeId);
    if (!dispute) {
      return res.status(404).json({ error: 'Dispute not found' });
    }

    const now = new Date().toISOString();

    // Get contract for notification
    const contract = db.prepare('SELECT * FROM contracts WHERE id = ?').get(dispute.contractId);

    // Update dispute status
    db.prepare(`
      UPDATE disputes 
      SET status = ?, updatedAt = ?
      WHERE id = ?
    `).run('resolved', now, disputeId);

    // Record resolution in history (using activity log)
    store.logActivity({
      entityType: 'dispute',
      entityId: disputeId,
      action: 'DisputeResolved',
      metadata: {
        adminId,
        adminEmail: req.admin.email,
        resolution,
        comment: comment || '',
        contractId: dispute.contractId,
        raisedBy: dispute.raisedBy,
        previousStatus: dispute.status,
        newStatus: 'resolved',
        timestamp: now
      }
    });

    // Update contract status based on resolution
    if (resolution === 'RELEASE') {
      db.prepare('UPDATE contracts SET status = ? WHERE id = ?').run('completed', dispute.contractId);
    } else if (resolution === 'REFUND') {
      db.prepare('UPDATE contracts SET status = ? WHERE id = ?').run('refunded', dispute.contractId);
    }
    // SPLIT keeps contract status as is for further processing

    logger.info(`Dispute resolved: ${disputeId} - Resolution: ${resolution} by ${req.admin.email}`);

    // Send notifications to involved parties (mock - in production, use real notification service)
    if (contract) {
      store.logActivity({
        entityType: 'notification',
        entityId: contract.producerId,
        action: 'DisputeResolved',
        metadata: {
          message: `Your dispute has been resolved with decision: ${resolution}`,
          disputeId,
          contractId: dispute.contractId
        }
      });

      store.logActivity({
        entityType: 'notification',
        entityId: contract.freelancerId,
        action: 'DisputeResolved',
        metadata: {
          message: `The dispute on your contract has been resolved with decision: ${resolution}`,
          disputeId,
          contractId: dispute.contractId
        }
      });
    }

    res.json({
      success: true,
      dispute: {
        id: disputeId,
        contractId: dispute.contractId,
        previousStatus: dispute.status,
        newStatus: 'resolved',
        resolution,
        comment: comment || 'No comment provided',
        adminEmail: req.admin.email,
        timestamp: now
      }
    });

  } catch (err) {
    logger.error('Dispute resolution error', err);
    res.status(500).json({ error: 'Failed to resolve dispute' });
  }
});

// ===============================
// ADMIN ACTIONS - USER SUSPENSION
// ===============================

/**
 * POST /api/admin/users/:id/suspend
 * 
 * Suspend a user account
 * Requires: suspension reason
 */
router.post('/users/:id/suspend', verifyAdminToken, (req, res) => {
  try {
    const { id: userId } = req.params;
    const { reason } = req.body;
    const adminId = req.admin.id || req.admin.email;

    if (!reason) {
      return res.status(400).json({ error: 'Suspension reason is required' });
    }

    const db = global.db;

    // Verify user exists
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Check if already suspended
    if (user.suspended) {
      return res.status(400).json({ error: 'User is already suspended' });
    }

    const now = new Date().toISOString();

    // Suspend user
    db.prepare(`
      UPDATE users 
      SET suspended = 1, suspendedAt = ?, suspendedReason = ?, updatedAt = ?
      WHERE id = ?
    `).run(now, reason, now, userId);

    // Log suspension activity
    store.logActivity({
      entityType: 'user',
      entityId: userId,
      action: 'UserSuspended',
      metadata: {
        adminId,
        adminEmail: req.admin.email,
        suspendedReason: reason,
        userEmail: user.email,
        userName: user.name,
        timestamp: now
      }
    });

    // Cancel any active contracts for this user
    const userContracts = db.prepare(`
      SELECT id FROM contracts 
      WHERE (producerId = ? OR freelancerId = ?) AND status NOT IN ('completed', 'cancelled', 'refunded')
    `).all(userId, userId);

    for (const contract of userContracts) {
      db.prepare('UPDATE contracts SET status = ? WHERE id = ?').run('cancelled', contract.id);
      
      // Log the cascading cancellation
      store.logActivity({
        entityType: 'contract',
        entityId: contract.id,
        action: 'ContractCancelled',
        metadata: {
          reason: 'User suspension',
          suspendedUserId: userId,
          adminId,
          timestamp: now
        }
      });
    }

    logger.info(`User suspended: ${userId} (${user.email}) by ${req.admin.email}. Reason: ${reason}`);

    res.json({
      success: true,
      user: {
        id: userId,
        email: user.email,
        name: user.name,
        suspended: true,
        suspendedAt: now,
        suspendedReason: reason,
        cancelledContracts: userContracts.length,
        adminEmail: req.admin.email
      }
    });

  } catch (err) {
    logger.error('User suspension error', err);
    res.status(500).json({ error: 'Failed to suspend user' });
  }
});

/**
 * POST /api/admin/users/:id/unsuspend
 * 
 * Unsuspend a user account
 */
router.post('/users/:id/unsuspend', verifyAdminToken, (req, res) => {
  try {
    const { id: userId } = req.params;
    const adminId = req.admin.id || req.admin.email;

    const db = global.db;

    // Verify user exists
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Check if actually suspended
    if (!user.suspended) {
      return res.status(400).json({ error: 'User is not suspended' });
    }

    const now = new Date().toISOString();

    // Unsuspend user
    db.prepare(`
      UPDATE users 
      SET suspended = 0, suspendedAt = NULL, suspendedReason = NULL, updatedAt = ?
      WHERE id = ?
    `).run(now, userId);

    // Log unsuspension activity
    store.logActivity({
      entityType: 'user',
      entityId: userId,
      action: 'UserUnsuspended',
      metadata: {
        adminId,
        adminEmail: req.admin.email,
        userEmail: user.email,
        userName: user.name,
        previouslySuspendedReason: user.suspendedReason,
        timestamp: now
      }
    });

    logger.info(`User unsuspended: ${userId} (${user.email}) by ${req.admin.email}`);

    res.json({
      success: true,
      user: {
        id: userId,
        email: user.email,
        name: user.name,
        suspended: false,
        unsuspendedAt: now,
        previouslySuspendedReason: user.suspendedReason,
        adminEmail: req.admin.email
      }
    });

  } catch (err) {
    logger.error('User unsuspension error', err);
    res.status(500).json({ error: 'Failed to unsuspend user' });
  }
});

// ===============================
// AUDIT LOG QUERIES
// ===============================

/**
 * GET /api/admin/audit-logs
 * Get admin action audit logs with filters
 */
router.get('/audit-logs', verifyAdminToken, (req, res) => {
  try {
    const db = global.db;
    const limit = parseInt(req.query.limit) || 50;
    const offset = parseInt(req.query.offset) || 0;
    const action = req.query.action; // Filter by action type
    const entityType = req.query.entityType; // Filter by entity type

    let query = 'SELECT * FROM activity_logs WHERE action IN (?, ?, ?, ?, ?)';
    const params = [
      'AdminOverride',
      'DisputeResolved',
      'UserSuspended',
      'UserUnsuspended',
      'ContractCancelled'
    ];

    if (action) {
      query = `SELECT * FROM activity_logs WHERE action = ?`;
      params.length = 0;
      params.push(action);
    }

    if (entityType) {
      if (action) {
        query += ' AND entityType = ?';
      } else {
        query = `SELECT * FROM activity_logs WHERE entityType = ? AND action IN (?, ?, ?, ?, ?)`;
        params.unshift(entityType);
      }
      params.push(entityType);
    }

    query += ' ORDER BY createdAt DESC LIMIT ? OFFSET ?';
    params.push(limit, offset);

    const logs = db.prepare(query).all(...params);

    // Parse metadata JSON
    const parsedLogs = logs.map(log => ({
      ...log,
      metadata: typeof log.metadata === 'string' ? JSON.parse(log.metadata) : log.metadata
    }));

    res.json({
      logs: parsedLogs,
      limit,
      offset,
      timestamp: new Date().toISOString()
    });

  } catch (err) {
    logger.error('Audit logs retrieval error', err);
    res.status(500).json({ error: 'Failed to fetch audit logs' });
  }
});

module.exports = router;
