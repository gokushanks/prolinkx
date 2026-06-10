/**
 * Contract Versioning Service
 * Manages contract version history for audit and compliance tracking
 * Phase 13 Step 4
 */

const db = require("./db");
const { v4: uuidv4 } = require("uuid");

/**
 * Create a new contract version
 * Called when contract is created or modified
 * @param {string} contractId - The contract ID
 * @param {string} terms - The contract terms text
 * @param {string} createdBy - User ID of who created/modified the contract
 * @param {object} metadata - Additional metadata about the version
 * @returns {object} Created version object
 */
function createContractVersion(contractId, terms, createdBy, metadata = {}) {
  if (!contractId || !terms || !createdBy) {
    throw new Error("contractId, terms, and createdBy are required");
  }

  const versionId = uuidv4();
  const now = new Date().toISOString();

  // Get next version number
  const lastVersion = db
    .prepare(
      "SELECT version FROM contract_versions WHERE contractId = ? ORDER BY version DESC LIMIT 1"
    )
    .get(contractId);

  const nextVersion = lastVersion ? lastVersion.version + 1 : 1;

  db.prepare(
    `INSERT INTO contract_versions (id, contractId, version, terms, metadata, createdBy, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    versionId,
    contractId,
    nextVersion,
    terms,
    JSON.stringify(metadata),
    createdBy,
    now
  );

  return {
    id: versionId,
    contractId,
    version: nextVersion,
    terms,
    metadata,
    createdBy,
    createdAt: now,
  };
}

/**
 * Get all versions of a contract
 * @param {string} contractId - The contract ID
 * @returns {array} Array of version objects, ordered by version number
 */
function getContractVersions(contractId) {
  if (!contractId) throw new Error("contractId is required");

  const versions = db
    .prepare(
      `SELECT id, contractId, version, terms, metadata, createdBy, createdAt
       FROM contract_versions WHERE contractId = ? ORDER BY version ASC`
    )
    .all(contractId);

  return versions.map((v) => ({
    ...v,
    metadata: JSON.parse(v.metadata || "{}"),
  }));
}

/**
 * Get a specific version of a contract
 * @param {string} contractId - The contract ID
 * @param {number} versionNumber - The version number
 * @returns {object} Version object or null if not found
 */
function getContractVersion(contractId, versionNumber) {
  if (!contractId || !versionNumber) {
    throw new Error("contractId and versionNumber are required");
  }

  const version = db
    .prepare(
      `SELECT id, contractId, version, terms, metadata, createdBy, createdAt
       FROM contract_versions WHERE contractId = ? AND version = ?`
    )
    .get(contractId, versionNumber);

  if (!version) return null;

  return {
    ...version,
    metadata: JSON.parse(version.metadata || "{}"),
  };
}

/**
 * Get the latest version of a contract
 * @param {string} contractId - The contract ID
 * @returns {object} Latest version object or null if no versions exist
 */
function getLatestContractVersion(contractId) {
  if (!contractId) throw new Error("contractId is required");

  const version = db
    .prepare(
      `SELECT id, contractId, version, terms, metadata, createdBy, createdAt
       FROM contract_versions WHERE contractId = ? ORDER BY version DESC LIMIT 1`
    )
    .get(contractId);

  if (!version) return null;

  return {
    ...version,
    metadata: JSON.parse(version.metadata || "{}"),
  };
}

/**
 * Get version history with difference between consecutive versions
 * @param {string} contractId - The contract ID
 * @returns {object} Collections with changes between versions
 */
function getVersionHistory(contractId) {
  if (!contractId) throw new Error("contractId is required");

  const versions = getContractVersions(contractId);
  const history = [];

  for (let i = 0; i < versions.length; i++) {
    const current = versions[i];
    const previous = i > 0 ? versions[i - 1] : null;

    history.push({
      version: current.version,
      createdBy: current.createdBy,
      createdAt: current.createdAt,
      termsLength: (current.terms || "").length,
      changedFrom: previous ? previous.version : null,
      metadata: current.metadata,
    });
  }

  return history;
}

/**
 * Compare two contract versions
 * @param {string} contractId - The contract ID
 * @param {number} version1 - First version number
 * @param {number} version2 - Second version number
 * @returns {object} Comparison object with differences
 */
function compareVersions(contractId, version1, version2) {
  if (!contractId || !version1 || !version2) {
    throw new Error("contractId, version1, and version2 are required");
  }

  const v1 = getContractVersion(contractId, version1);
  const v2 = getContractVersion(contractId, version2);

  if (!v1 || !v2) {
    throw new Error("One or both versions not found");
  }

  return {
    contractId,
    version1: {
      number: v1.version,
      createdBy: v1.createdBy,
      createdAt: v1.createdAt,
      termsLength: (v1.terms || "").length,
    },
    version2: {
      number: v2.version,
      createdBy: v2.createdBy,
      createdAt: v2.createdAt,
      termsLength: (v2.terms || "").length,
    },
    termsChanged: v1.terms !== v2.terms,
    version1Terms: v1.terms,
    version2Terms: v2.terms,
  };
}

/**
 * Get version count for a contract
 * @param {string} contractId - The contract ID
 * @returns {number} Number of versions
 */
function getVersionCount(contractId) {
  if (!contractId) throw new Error("contractId is required");

  const result = db
    .prepare("SELECT COUNT(*) as count FROM contract_versions WHERE contractId = ?")
    .get(contractId);

  return result.count;
}

/**
 * Get all contracts with version counts (for admin dashboard)
 * @returns {array} Array of contracts with version counts
 */
function getContractsWithVersionStats() {
  const stats = db
    .prepare(
      `SELECT c.id, c.status, COUNT(v.id) as versionCount, MAX(v.createdAt) as lastModified
       FROM contracts c LEFT JOIN contract_versions v ON c.id = v.contractId
       GROUP BY c.id ORDER BY c.createdAt DESC`
    )
    .all();

  return stats;
}

/**
 * Delete a contract and all its versions (admin only)
 * @param {string} contractId - The contract ID to delete
 * @returns {object} Deletion result
 */
function deleteContractVersions(contractId) {
  if (!contractId) throw new Error("contractId is required");

  const count = db
    .prepare("SELECT COUNT(*) as count FROM contract_versions WHERE contractId = ?")
    .get(contractId).count;

  db.prepare("DELETE FROM contract_versions WHERE contractId = ?").run(contractId);

  return {
    contractId,
    versionsDeleted: count,
    deletedAt: new Date().toISOString(),
  };
}

module.exports = {
  createContractVersion,
  getContractVersions,
  getContractVersion,
  getLatestContractVersion,
  getVersionHistory,
  compareVersions,
  getVersionCount,
  getContractsWithVersionStats,
  deleteContractVersions,
};
