/**
 * Notification Service — Phase 8
 *
 * Backend-authoritative notification system.
 * All notifications are persisted to the DB then pushed via Socket.IO.
 *
 * Supported event types:
 *   ContractCreated, MilestoneSubmitted, MilestoneApproved,
 *   PaymentReleased, MessageReceived, DisputeOpened
 */

const crypto = require("crypto");
const db = require("../db");
const logger = require("../utils/logger");

// Valid notification types (whitelist)
const NOTIFICATION_TYPES = [
  "ContractCreated",
  "MilestoneSubmitted",
  "MilestoneApproved",
  "PaymentReleased",
  "MessageReceived",
  "DisputeOpened",
  "ReviewSubmitted",
  "DisputeResolved",
  "RefundIssued",
];

let _io = null;

/**
 * Attach Socket.IO instance so notifications can emit in real time.
 * Called once at server startup.
 */
function attachIO(io) {
  _io = io;
}

/**
 * Create and persist a notification, then push via socket.
 *
 * @param {Object} opts
 * @param {string} opts.userId  - recipient
 * @param {string} opts.type    - one of NOTIFICATION_TYPES
 * @param {string} opts.message - human-readable text
 * @returns {Object} the saved notification row
 */
function notify({ userId, type, message }) {
  if (!userId || !type || !message) {
    throw new Error("userId, type, and message are required");
  }
  if (!NOTIFICATION_TYPES.includes(type)) {
    throw new Error(`Invalid notification type: ${type}`);
  }

  const id = `notif_${crypto.randomBytes(8).toString("hex")}`;
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO notifications (id, userId, type, message, read, createdAt)
    VALUES (?, ?, ?, ?, 0, ?)
  `).run(id, userId, type, message, now);

  const notification = { id, userId, type, message, read: false, createdAt: now };

  // Real-time push
  if (_io) {
    _io.to(userId).emit("notification", notification);
  }

  logger.info({ event: "notification_sent", notificationId: id, userId, type });
  return notification;
}

/**
 * Get all notifications for a user, newest first.
 * @param {string} userId
 * @param {Object} opts - { unreadOnly: boolean, limit: number }
 */
function getNotifications(userId, { unreadOnly = false, limit = 50 } = {}) {
  const safeLimit = Math.min(Math.max(1, Number(limit) || 50), 200);
  if (unreadOnly) {
    return db.prepare(
      `SELECT * FROM notifications WHERE userId = ? AND read = 0 ORDER BY createdAt DESC LIMIT ?`
    ).all(userId, safeLimit);
  }
  return db.prepare(
    `SELECT * FROM notifications WHERE userId = ? ORDER BY createdAt DESC LIMIT ?`
  ).all(userId, safeLimit);
}

/**
 * Mark a single notification as read.
 */
function markRead(notificationId, userId) {
  const result = db.prepare(
    `UPDATE notifications SET read = 1 WHERE id = ? AND userId = ?`
  ).run(notificationId, userId);
  return result.changes > 0;
}

/**
 * Mark all notifications as read for a user.
 */
function markAllRead(userId) {
  const result = db.prepare(
    `UPDATE notifications SET read = 1 WHERE userId = ? AND read = 0`
  ).run(userId);
  return result.changes;
}

/**
 * Get unread count.
 */
function getUnreadCount(userId) {
  const row = db.prepare(
    `SELECT COUNT(*) as count FROM notifications WHERE userId = ? AND read = 0`
  ).get(userId);
  return row.count;
}

module.exports = {
  NOTIFICATION_TYPES,
  attachIO,
  notify,
  getNotifications,
  markRead,
  markAllRead,
  getUnreadCount,
};
