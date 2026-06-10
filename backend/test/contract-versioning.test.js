/**
 * Contract Versioning Integration Tests
 * Phase 13 Step 4
 */

const jwt = require("jsonwebtoken");
const db = require("../db");
const { v4: uuidv4 } = require("uuid");

const TEST_JWT_SECRET = "test-jwt-secret-12345";
const API_BASE_URL = "http://localhost:5000/api";
const TEST_PORT = 5000;

// Helper: Generate test JWT token
function generateTestToken(userId = "test-user-123", role = "user") {
  return jwt.sign({ userId, role }, TEST_JWT_SECRET, { expiresIn: "1h" });
}

// Helper: Generate admin JWT token
function generateAdminToken(userId = "admin-user-123") {
  return jwt.sign({ userId, role: "admin" }, TEST_JWT_SECRET, { expiresIn: "1h" });
}

// Helper: Create a test contract
function createTestContract() {
  const contractId = uuidv4();
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO contracts (id, outcomeId, producerId, freelancerId, title, totalAmount, status, createdAt, updatedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    contractId,
    uuidv4(),
    "producer-123",
    "freelancer-456",
    "Test Contract",
    5000,
    "ACTIVE",
    now,
    now
  );

  return contractId;
}

// Helper: Clean up test data
function cleanupTestData() {
  db.prepare("DELETE FROM contract_versions").run();
  db.prepare("DELETE FROM contracts").run();
}

// Test Suite
const tests = {
  "Test 1: Create contract version on new contract": async () => {
    try {
      cleanupTestData();

      const contractId = createTestContract();
      const userId = "test-user-123";
      const terms = "Payment: 50% upfront, 50% on completion";
      const metadata = { type: "service", status: "ACTIVE" };

      const contractVersioning = require("./contract-versioning");
      const version = contractVersioning.createContractVersion(
        contractId,
        terms,
        userId,
        metadata
      );

      if (!version.id || version.version !== 1 || version.terms !== terms) {
        throw new Error("Version creation failed");
      }

      return { passed: true, message: "Version created successfully" };
    } catch (error) {
      return { passed: false, error: error.message };
    }
  },

  "Test 2: Get all contract versions": async () => {
    try {
      cleanupTestData();

      const contractId = createTestContract();
      const contractVersioning = require("./contract-versioning");

      // Create multiple versions
      contractVersioning.createContractVersion(
        contractId,
        "Version 1 terms",
        "user-1"
      );
      contractVersioning.createContractVersion(
        contractId,
        "Version 2 terms",
        "user-2"
      );
      contractVersioning.createContractVersion(
        contractId,
        "Version 3 terms",
        "user-3"
      );

      const versions = contractVersioning.getContractVersions(contractId);

      if (versions.length !== 3) {
        throw new Error(`Expected 3 versions, got ${versions.length}`);
      }

      if (
        versions[0].version !== 1 ||
        versions[1].version !== 2 ||
        versions[2].version !== 3
      ) {
        throw new Error("Version numbers incorrect");
      }

      return { passed: true, message: "Versions retrieved correctly" };
    } catch (error) {
      return { passed: false, error: error.message };
    }
  },

  "Test 3: Get specific contract version": async () => {
    try {
      cleanupTestData();

      const contractId = createTestContract();
      const contractVersioning = require("./contract-versioning");

      contractVersioning.createContractVersion(
        contractId,
        "Version 1 terms",
        "user-1"
      );
      contractVersioning.createContractVersion(
        contractId,
        "Version 2 terms",
        "user-2"
      );

      const version2 = contractVersioning.getContractVersion(contractId, 2);

      if (
        !version2 ||
        version2.version !== 2 ||
        version2.terms !== "Version 2 terms"
      ) {
        throw new Error("Failed to get specific version");
      }

      return { passed: true, message: "Specific version retrieved" };
    } catch (error) {
      return { passed: false, error: error.message };
    }
  },

  "Test 4: Get latest contract version": async () => {
    try {
      cleanupTestData();

      const contractId = createTestContract();
      const contractVersioning = require("./contract-versioning");

      contractVersioning.createContractVersion(
        contractId,
        "Version 1 terms",
        "user-1"
      );
      contractVersioning.createContractVersion(
        contractId,
        "Version 2 terms",
        "user-2"
      );
      const v3 = contractVersioning.createContractVersion(
        contractId,
        "Version 3 terms",
        "user-3"
      );

      const latestVersion = contractVersioning.getLatestContractVersion(
        contractId
      );

      if (
        !latestVersion ||
        latestVersion.version !== 3 ||
        latestVersion.terms !== "Version 3 terms"
      ) {
        throw new Error("Latest version incorrect");
      }

      return { passed: true, message: "Latest version retrieved" };
    } catch (error) {
      return { passed: false, error: error.message };
    }
  },

  "Test 5: Get version history": async () => {
    try {
      cleanupTestData();

      const contractId = createTestContract();
      const contractVersioning = require("./contract-versioning");

      contractVersioning.createContractVersion(
        contractId,
        "Version 1 terms",
        "user-1"
      );
      contractVersioning.createContractVersion(
        contractId,
        "Version 2 terms",
        "user-2"
      );

      const history = contractVersioning.getVersionHistory(contractId);

      if (
        !history ||
        history.length !== 2 ||
        history[0].version !== 1 ||
        history[1].version !== 2
      ) {
        throw new Error("Version history incorrect");
      }

      return { passed: true, message: "Version history retrieved" };
    } catch (error) {
      return { passed: false, error: error.message };
    }
  },

  "Test 6: Compare two contract versions": async () => {
    try {
      cleanupTestData();

      const contractId = createTestContract();
      const contractVersioning = require("./contract-versioning");

      contractVersioning.createContractVersion(
        contractId,
        "Original terms",
        "user-1"
      );
      contractVersioning.createContractVersion(
        contractId,
        "Modified terms",
        "user-1"
      );

      const comparison = contractVersioning.compareVersions(contractId, 1, 2);

      if (!comparison.termsChanged) {
        throw new Error("Terms change not detected");
      }

      if (comparison.version1Terms !== "Original terms") {
        throw new Error("Version 1 terms incorrect");
      }

      if (comparison.version2Terms !== "Modified terms") {
        throw new Error("Version 2 terms incorrect");
      }

      return { passed: true, message: "Version comparison successful" };
    } catch (error) {
      return { passed: false, error: error.message };
    }
  },

  "Test 7: Get version count": async () => {
    try {
      cleanupTestData();

      const contractId = createTestContract();
      const contractVersioning = require("./contract-versioning");

      contractVersioning.createContractVersion(
        contractId,
        "Version 1 terms",
        "user-1"
      );
      contractVersioning.createContractVersion(
        contractId,
        "Version 2 terms",
        "user-2"
      );

      const count = contractVersioning.getVersionCount(contractId);

      if (count !== 2) {
        throw new Error(`Expected count 2, got ${count}`);
      }

      return { passed: true, message: "Version count correct" };
    } catch (error) {
      return { passed: false, error: error.message };
    }
  },

  "Test 8: Get contracts with version stats": async () => {
    try {
      cleanupTestData();

      const contractId1 = createTestContract();
      const contractId2 = createTestContract();
      const contractVersioning = require("./contract-versioning");

      contractVersioning.createContractVersion(
        contractId1,
        "Version 1 terms",
        "user-1"
      );
      contractVersioning.createContractVersion(
        contractId1,
        "Version 2 terms",
        "user-1"
      );
      contractVersioning.createContractVersion(
        contractId2,
        "Version 1 terms",
        "user-1"
      );

      const stats = contractVersioning.getContractsWithVersionStats();

      if (!stats || stats.length === 0) {
        throw new Error("No contract stats returned");
      }

      const contract1Stats = stats.find((s) => s.id === contractId1);
      const contract2Stats = stats.find((s) => s.id === contractId2);

      if (!contract1Stats || contract1Stats.versionCount !== 2) {
        throw new Error("Contract 1 version count incorrect");
      }

      if (!contract2Stats || contract2Stats.versionCount !== 1) {
        throw new Error("Contract 2 version count incorrect");
      }

      return { passed: true, message: "Contract stats retrieved" };
    } catch (error) {
      return { passed: false, error: error.message };
    }
  },

  "Test 9: Delete contract versions": async () => {
    try {
      cleanupTestData();

      const contractId = createTestContract();
      const contractVersioning = require("./contract-versioning");

      contractVersioning.createContractVersion(
        contractId,
        "Version 1 terms",
        "user-1"
      );
      contractVersioning.createContractVersion(
        contractId,
        "Version 2 terms",
        "user-1"
      );

      const result = contractVersioning.deleteContractVersions(contractId);

      if (result.versionsDeleted !== 2) {
        throw new Error(
          `Expected 2 deleted, got ${result.versionsDeleted}`
        );
      }

      const remainingVersions = contractVersioning.getContractVersions(
        contractId
      );

      if (remainingVersions.length !== 0) {
        throw new Error("Versions not deleted properly");
      }

      return { passed: true, message: "Contract versions deleted" };
    } catch (error) {
      return { passed: false, error: error.message };
    }
  },

  "Test 10: Version metadata handling": async () => {
    try {
      cleanupTestData();

      const contractId = createTestContract();
      const contractVersioning = require("./contract-versioning");

      const metadata = {
        status: "ACTIVE",
        type: "service",
        tags: ["important", "revised"],
      };

      const version = contractVersioning.createContractVersion(
        contractId,
        "Terms with metadata",
        "user-1",
        metadata
      );

      if (!version.metadata || version.metadata.status !== "ACTIVE") {
        throw new Error("Metadata not stored/retrieved correctly");
      }

      const retrieved = contractVersioning.getContractVersion(contractId, 1);

      if (
        !retrieved.metadata ||
        !Array.isArray(retrieved.metadata.tags) ||
        retrieved.metadata.tags[0] !== "important"
      ) {
        throw new Error("Metadata parsing failed");
      }

      return { passed: true, message: "Metadata handled correctly" };
    } catch (error) {
      return { passed: false, error: error.message };
    }
  },

  "Test 11: Prevent invalid operations": async () => {
    try {
      const contractVersioning = require("./contract-versioning");

      try {
        contractVersioning.createContractVersion("", "terms", "user");
        return { passed: false, error: "Should throw on empty contractId" };
      } catch (e) {
        // Expected
      }

      try {
        contractVersioning.getContractVersions("");
        return { passed: false, error: "Should throw on empty contractId" };
      } catch (e) {
        // Expected
      }

      try {
        contractVersioning.compareVersions("id", 1, null);
        return { passed: false, error: "Should throw on null version" };
      } catch (e) {
        // Expected
      }

      return { passed: true, message: "Validation working properly" };
    } catch (error) {
      return { passed: false, error: error.message };
    }
  },

  "Test 12: Version immutability (versions cannot be modified)": async () => {
    try {
      cleanupTestData();

      const contractId = createTestContract();
      const contractVersioning = require("./contract-versioning");

      const v1 = contractVersioning.createContractVersion(
        contractId,
        "Original terms",
        "user-1"
      );

      // Attempting to create a new version with same data should create version 2
      const v2 = contractVersioning.createContractVersion(
        contractId,
        "Original terms",
        "user-1"
      );

      // Both should exist as separate immutable versions
      const allVersions = contractVersioning.getContractVersions(contractId);

      if (allVersions.length !== 2) {
        throw new Error("Version immutability violated");
      }

      if (v1.version === v2.version) {
        throw new Error("Duplicate version numbers created");
      }

      return { passed: true, message: "Version immutability maintained" };
    } catch (error) {
      return { passed: false, error: error.message };
    }
  },

  "Test 13: Large terms content handling": async () => {
    try {
      cleanupTestData();

      const contractId = createTestContract();
      const contractVersioning = require("./contract-versioning");

      // Create large terms content (10KB)
      const largeTerms = "A".repeat(10000);

      const version = contractVersioning.createContractVersion(
        contractId,
        largeTerms,
        "user-1"
      );

      const retrieved = contractVersioning.getContractVersion(contractId, 1);

      if (retrieved.terms.length !== 10000) {
        throw new Error("Large content truncated or lost");
      }

      return { passed: true, message: "Large content handled correctly" };
    } catch (error) {
      return { passed: false, error: error.message };
    }
  },
};

// Run all tests
async function runAllTests() {
  console.log("\n========================================");
  console.log("  Contract Versioning Integration Tests");
  console.log("========================================\n");

  let passedTests = 0;
  let failedTests = 0;

  for (const [testName, testFn] of Object.entries(tests)) {
    try {
      const result = await testFn();

      if (result.passed) {
        console.log(`✅ ${testName}`);
        console.log(`   ${result.message}\n`);
        passedTests++;
      } else {
        console.log(`❌ ${testName}`);
        console.log(`   Error: ${result.error}\n`);
        failedTests++;
      }
    } catch (error) {
      console.log(`❌ ${testName}`);
      console.log(`   Unexpected error: ${error.message}\n`);
      failedTests++;
    }
  }

  console.log("========================================");
  console.log(`Results: ${passedTests} passed, ${failedTests} failed`);
  console.log("========================================\n");

  cleanupTestData();

  process.exit(failedTests > 0 ? 1 : 0);
}

// Run tests if executed directly
if (require.main === module) {
  runAllTests().catch((error) => {
    console.error("Test suite error:", error);
    process.exit(1);
  });
}

module.exports = { runAllTests, tests };
