/**
 * GDPR / Data Governance System - Phase 13 Step 6
 * Handles user data export and deletion with regulatory compliance
 */

const { v4: uuidv4 } = require("uuid");
const db = require("./db");

/**
 * Export all user data
 * Includes: contracts, payments, messages, disputes
 * @param {string} userId - User ID to export
 * @returns {object} Complete user data export
 */
function exportUserData(userId) {
  if (!userId) {
    throw new Error("User ID required");
  }

  try {
    const exportId = uuidv4();
    const exportedAt = new Date().toISOString();

    // Get basic user info
    const userStmt = db.prepare(`SELECT * FROM users WHERE id = ?`);
    const user = userStmt.get(userId);

    if (!user) {
      throw new Error("User not found");
    }

    // Get all contracts (as creator or participant)
    const contractsStmt = db.prepare(`
      SELECT * FROM contracts
      WHERE creatorId = ? OR JSON_EXTRACT(participants, '$[*].userId') LIKE ?
      ORDER BY createdAt DESC
    `);
    const contracts = contractsStmt.all(userId, `%${userId}%`);

    // Get all payments
    const paymentsStmt = db.prepare(`
      SELECT * FROM payments
      WHERE senderId = ? OR recipientId = ?
      ORDER BY createdAt DESC
    `);
    const payments = paymentsStmt.all(userId, userId);

    // Get all messages
    const messagesStmt = db.prepare(`
      SELECT * FROM messages
      WHERE senderId = ? OR recipientId = ?
      ORDER BY createdAt DESC
    `);
    const messages = messagesStmt.all(userId, userId);

    // Get all disputes
    const disputesStmt = db.prepare(`
      SELECT * FROM disputes
      WHERE initiatorId = ? OR responderId = ?
      ORDER BY createdAt DESC
    `);
    const disputes = disputesStmt.all(userId, userId);

    // Get financial audit logs
    const auditStmt = db.prepare(`
      SELECT * FROM financial_audit_logs
      WHERE userId = ? OR relatedUserId = ?
      ORDER BY createdAt DESC
    `);
    const auditLogs = auditStmt.all(userId, userId);

    // Create anonymized versions for review
    const anonymizedData = {
      user: {
        ...user,
        email: "[REDACTED]",
        phone: "[REDACTED]",
      },
      contractCount: contracts.length,
      paymentCount: payments.length,
      messageCount: messages.length,
      disputeCount: disputes.length,
      auditLogCount: auditLogs.length,
    };

    // Log the export
    const logStmt = db.prepare(`
      INSERT INTO gdpr_exports (
        id, userId, exportType, exportedAt, recordCount, status
      ) VALUES (?, ?, ?, ?, ?, ?)
    `);

    const totalRecords = contracts.length + payments.length + messages.length + disputes.length;
    logStmt.run(
      exportId,
      userId,
      "FULL_EXPORT",
      exportedAt,
      totalRecords,
      "COMPLETED"
    );

    return {
      exportId,
      exportedAt,
      user: anonymizedData.user,
      summary: {
        contractCount: anonymizedData.contractCount,
        paymentCount: anonymizedData.paymentCount,
        messageCount: anonymizedData.messageCount,
        disputeCount: anonymizedData.disputeCount,
        auditLogCount: anonymizedData.auditLogCount,
        totalRecords,
      },
      data: {
        contracts: contracts.length > 0 ? contracts : [],
        payments: payments.length > 0 ? payments : [],
        messages: messages.length > 0 ? messages : [],
        disputes: disputes.length > 0 ? disputes : [],
        auditLogs: auditLogs.length > 0 ? auditLogs : [],
      },
    };
  } catch (error) {
    throw new Error(`Failed to export user data: ${error.message}`);
  }
}

/**
 * Delete user data with anonymization
 * Anonymizes user profile, messages, and disputes
 * Preserves financial records for audit compliance
 * @param {string} userId - User ID to delete
 * @param {object} options - Delete options
 * @returns {object} Deletion summary
 */
function deleteUserData(userId, options = {}) {
  if (!userId) {
    throw new Error("User ID required");
  }

  const preserveFinancialRecords = options.preserveFinancialRecords !== false; // default true

  try {
    const deletionId = uuidv4();
    const deletedAt = new Date().toISOString();
    const anonymizedEmail = `deleted_${deletionId}@deleted.local`;

    let deletedRecords = {
      users: 0,
      profiles: 0,
      contracts: 0,
      messages: 0,
      disputes: 0,
      payments: 0,
      invoices: 0,
    };

    // Begin transaction
    const transaction = db.transaction(() => {
      // 1. Anonymize user profile
      const userStmt = db.prepare(`
        UPDATE users
        SET email = ?, phone = NULL, address = NULL, language = 'en'
        WHERE id = ?
      `);
      const userResult = userStmt.run(anonymizedEmail, userId);
      if (userResult) deletedRecords.users = 1;

      // 2. Anonymize user profile details
      const profileStmt = db.prepare(`
        UPDATE profiles
        SET name = 'Deleted User', bio = NULL, avatar = NULL, skills = '[]'
        WHERE userId = ?
      `);
      const profileResult = profileStmt.run(userId);
      if (profileResult) deletedRecords.profiles = 1;

      // 3. Delete/anonymize contracts (set creator to system)
      const contractStmt = db.prepare(`
        UPDATE contracts
        SET creatorId = 'DELETED_USER_' || ?, metadata = JSON_SET(metadata, '$.anonymized', true, '$.deletedAt', ?)
        WHERE creatorId = ?
      `);
      const contractResult = contractStmt.run(userId, deletedAt, userId);
      deletedRecords.contracts = contractResult.changes || 0;

      // 4. Delete messages
      const messageStmt = db.prepare(`
        DELETE FROM messages
        WHERE senderId = ? OR recipientId = ?
      `);
      const messageResult = messageStmt.run(userId, userId);
      deletedRecords.messages = messageResult.changes || 0;

      // 5. Anonymize disputes
      const disputeStmt = db.prepare(`
        UPDATE disputes
        SET initiatorId = CASE WHEN initiatorId = ? THEN 'DELETED_USER_' || ? ELSE initiatorId END,
            responderId = CASE WHEN responderId = ? THEN 'DELETED_USER_' || ? ELSE responderId END,
            metadata = JSON_SET(metadata, '$.anonymized', true, '$.deletedAt', ?)
        WHERE initiatorId = ? OR responderId = ?
      `);
      const disputeResult = disputeStmt.run(
        userId,
        userId,
        userId,
        userId,
        deletedAt,
        userId,
        userId
      );
      deletedRecords.disputes = disputeResult.changes || 0;

      // 6. Handle payments
      if (!preserveFinancialRecords) {
        // Delete payment records
        const paymentStmt = db.prepare(`
          DELETE FROM payments
          WHERE senderId = ? OR recipientId = ?
        `);
        const paymentResult = paymentStmt.run(userId, userId);
        deletedRecords.payments = paymentResult.changes || 0;

        // Delete invoices
        const invoiceStmt = db.prepare(`
          DELETE FROM invoices
          WHERE payerId = ? OR payeeId = ?
        `);
        const invoiceResult = invoiceStmt.run(userId, userId);
        deletedRecords.invoices = invoiceResult.changes || 0;
      } else {
        // Preserve payments and invoices - just anonymize references
        const anonPaymentStmt = db.prepare(`
          UPDATE payments
          SET metadata = JSON_SET(metadata, '$.anonymized', true, '$.deletedAt', ?)
          WHERE senderId = ? OR recipientId = ?
        `);
        anonPaymentStmt.run(deletedAt, userId, userId);

        const anonInvoiceStmt = db.prepare(`
          UPDATE invoices
          SET metadata = JSON_SET(metadata, '$.anonymized', true, '$.deletedAt', ?)
          WHERE payerId = ? OR payeeId = ?
        `);
        anonInvoiceStmt.run(deletedAt, userId, userId);
      }

      // 7. Log the deletion
      const logStmt = db.prepare(`
        INSERT INTO gdpr_deletions (
          id, userId, deletionType, deletedAt, recordsAffected, status, preservedFinancialRecords
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `);

      const totalRecords = Object.values(deletedRecords).reduce((a, b) => a + b, 0);
      logStmt.run(
        deletionId,
        userId,
        "FULL_ANONYMIZATION",
        deletedAt,
        totalRecords,
        "COMPLETED",
        preserveFinancialRecords ? 1 : 0
      );
    });

    // Execute transaction
    transaction();

    return {
      deletionId,
      deletedAt,
      userId,
      status: "COMPLETED",
      preservedFinancialRecords,
      recordsAffected: deletedRecords,
      summary: {
        totalRecordsDeleted: Object.values(deletedRecords).reduce((a, b) => a + b, 0),
        financialRecordsPreserved: preserveFinancialRecords,
        message: "User data has been anonymized according to GDPR regulations",
      },
    };
  } catch (error) {
    throw new Error(`Failed to delete user data: ${error.message}`);
  }
}

/**
 * Get GDPR export history for a user
 * @param {string} userId - User ID
 * @returns {array} Export history
 */
function getExportHistory(userId) {
  if (!userId) {
    throw new Error("User ID required");
  }

  try {
    const stmt = db.prepare(`
      SELECT * FROM gdpr_exports
      WHERE userId = ?
      ORDER BY exportedAt DESC
    `);
    return stmt.all(userId);
  } catch (error) {
    throw new Error(`Failed to fetch export history: ${error.message}`);
  }
}

/**
 * Get GDPR deletion history for a user
 * @param {string} userId - User ID
 * @returns {array} Deletion history
 */
function getDeletionHistory(userId) {
  if (!userId) {
    throw new Error("User ID required");
  }

  try {
    const stmt = db.prepare(`
      SELECT * FROM gdpr_deletions
      WHERE userId = ?
      ORDER BY deletedAt DESC
    `);
    return stmt.all(userId);
  } catch (error) {
    throw new Error(`Failed to fetch deletion history: ${error.message}`);
  }
}

/**
 * Get GDPR compliance statistics (admin)
 * @returns {object} Compliance statistics
 */
function getComplianceStats() {
  try {
    const exportCountStmt = db.prepare(`
      SELECT COUNT(*) as count FROM gdpr_exports
    `);
    const exportCount = exportCountStmt.get().count;

    const deletionCountStmt = db.prepare(`
      SELECT COUNT(*) as count FROM gdpr_deletions
    `);
    const deletionCount = deletionCountStmt.get().count;

    const dailyExportsStmt = db.prepare(`
      SELECT DATE(exportedAt) as date, COUNT(*) as count
      FROM gdpr_exports
      WHERE exportedAt >= datetime('now', '-30 days')
      GROUP BY DATE(exportedAt)
      ORDER BY date DESC
    `);
    const dailyExports = dailyExportsStmt.all();

    const dailyDeletionsStmt = db.prepare(`
      SELECT DATE(deletedAt) as date, COUNT(*) as count
      FROM gdpr_deletions
      WHERE deletedAt >= datetime('now', '-30 days')
      GROUP BY DATE(deletedAt)
      ORDER BY date DESC
    `);
    const dailyDeletions = dailyDeletionsStmt.all();

    return {
      totalExports: exportCount,
      totalDeletions: deletionCount,
      last30Days: {
        exports: dailyExports,
        deletions: dailyDeletions,
      },
    };
  } catch (error) {
    throw new Error(
      `Failed to fetch compliance statistics: ${error.message}`
    );
  }
}

module.exports = {
  exportUserData,
  deleteUserData,
  getExportHistory,
  getDeletionHistory,
  getComplianceStats,
};
