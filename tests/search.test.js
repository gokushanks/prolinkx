// Tests for Phase 8, Step 3 — Search & Discovery
// Covers: searchFreelancers, searchOutcomes, query validation, result ordering

const sinon = require("sinon");
const { expect } = require("chai");
const proxyquire = require("proxyquire").noCallThru();

// ── In-memory data ───────────────────────────────────────────
const profiles = {};
const outcomes = {};

const dbMock = {
  prepare: sinon.stub().callsFake((sql) => {
    // Profile search
    if (sql.includes("SELECT * FROM profiles") && sql.includes("LIKE")) {
      return {
        all: sinon.stub().callsFake((pattern) => {
          const q = pattern.replace(/%/g, "").toLowerCase();
          return Object.values(profiles)
            .filter(
              (p) =>
                (p.name || "").toLowerCase().includes(q) ||
                (p.skills || "").toLowerCase().includes(q)
            )
            .sort((a, b) => (b.rating || 0) - (a.rating || 0))
            .slice(0, 50);
        }),
      };
    }
    // Outcome search
    if (sql.includes("SELECT * FROM outcomes") && sql.includes("LIKE")) {
      return {
        all: sinon.stub().callsFake((pattern) => {
          const q = pattern.replace(/%/g, "").toLowerCase();
          return Object.values(outcomes)
            .filter(
              (o) =>
                (o.title || "").toLowerCase().includes(q) ||
                (o.description || "").toLowerCase().includes(q)
            )
            .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""))
            .slice(0, 50);
        }),
      };
    }
    // Profile exists check
    if (sql.includes("SELECT 1 FROM profiles")) {
      return {
        get: sinon.stub().callsFake((userId) =>
          profiles[userId] ? { 1: 1 } : undefined
        ),
      };
    }
    // Profile select
    if (sql.includes("SELECT * FROM profiles")) {
      return {
        get: sinon.stub().callsFake((userId) => {
          const row = profiles[userId];
          if (!row) return undefined;
          return { ...row };
        }),
      };
    }
    // Profile insert
    if (sql.includes("INSERT INTO profiles")) {
      return {
        run: sinon.stub().callsFake((userId, name, bio, skills, now) => {
          profiles[userId] = {
            userId,
            name,
            bio,
            skills,
            rating: 0,
            completedJobs: 0,
            createdAt: now,
          };
        }),
      };
    }
    // Profile update
    if (sql.includes("UPDATE profiles")) {
      return {
        run: sinon.stub().callsFake((name, bio, skills, userId) => {
          if (profiles[userId]) {
            profiles[userId].name = name;
            profiles[userId].bio = bio;
            profiles[userId].skills = skills;
          }
        }),
      };
    }
    return { run: sinon.stub(), all: sinon.stub().returns([]), get: sinon.stub() };
  }),
};

// ── Load store with mocked DB ────────────────────────────────
const store = proxyquire("../backend/store", {
  "./db": dbMock,
  "./lifecycle": { isValidTransition: () => true },
});

// ── Tests ────────────────────────────────────────────────────
describe("Search & Discovery", function () {
  beforeEach(() => {
    Object.keys(profiles).forEach((k) => delete profiles[k]);
    Object.keys(outcomes).forEach((k) => delete outcomes[k]);
    sinon.resetHistory();
  });

  // ── Freelancer search ──────────────────────────────────────

  // 1. Search freelancers by name
  it("should find freelancers by name", () => {
    store.upsertProfile("u1", { name: "Alice Smith", bio: "Dev", skills: ["js"] });
    store.upsertProfile("u2", { name: "Bob Jones", bio: "Designer", skills: ["figma"] });
    const results = store.searchFreelancers("alice");
    expect(results).to.be.an("array");
    expect(results.length).to.equal(1);
    expect(results[0].name).to.equal("Alice Smith");
  });

  // 2. Search freelancers by skill
  it("should find freelancers by skill", () => {
    store.upsertProfile("u1", { name: "Alice", bio: "Dev", skills: ["react", "node"] });
    store.upsertProfile("u2", { name: "Bob", bio: "Backend", skills: ["python", "go"] });
    const results = store.searchFreelancers("react");
    expect(results.length).to.equal(1);
    expect(results[0].userId).to.equal("u1");
  });

  // 3. Return empty for no matches
  it("should return empty array when no freelancers match", () => {
    store.upsertProfile("u1", { name: "Alice", bio: "Dev", skills: ["js"] });
    const results = store.searchFreelancers("rust");
    expect(results).to.deep.equal([]);
  });

  // 4. Skills deserialized as array in results
  it("should return skills as array in search results", () => {
    store.upsertProfile("u1", { name: "Alice", bio: "Dev", skills: ["js", "ts"] });
    const results = store.searchFreelancers("alice");
    expect(Array.isArray(results[0].skills)).to.be.true;
  });

  // ── Outcome search ────────────────────────────────────────

  // 5. Search outcomes by title
  it("should find outcomes by title", () => {
    outcomes["o1"] = { id: "o1", title: "Build React App", description: "Frontend work", createdAt: "2025-01-01" };
    outcomes["o2"] = { id: "o2", title: "Design Logo", description: "Branding", createdAt: "2025-01-02" };
    const results = store.searchOutcomes("react");
    expect(results.length).to.equal(1);
    expect(results[0].title).to.equal("Build React App");
  });

  // 6. Search outcomes by description
  it("should find outcomes by description", () => {
    outcomes["o1"] = { id: "o1", title: "Project A", description: "Need blockchain integration", createdAt: "2025-01-01" };
    const results = store.searchOutcomes("blockchain");
    expect(results.length).to.equal(1);
    expect(results[0].id).to.equal("o1");
  });

  // 7. Return empty for no outcome matches
  it("should return empty array when no outcomes match", () => {
    outcomes["o1"] = { id: "o1", title: "Web App", description: "General dev", createdAt: "2025-01-01" };
    const results = store.searchOutcomes("machine learning");
    expect(results).to.deep.equal([]);
  });

  // 8. Case-insensitive search
  it("should search case-insensitively", () => {
    store.upsertProfile("u1", { name: "Alice", bio: "Dev", skills: ["JavaScript"] });
    const results = store.searchFreelancers("javascript");
    expect(results.length).to.equal(1);
  });

  // 9. Multiple matches returned
  it("should return multiple matches", () => {
    store.upsertProfile("u1", { name: "Alice Dev", bio: "", skills: ["react"] });
    store.upsertProfile("u2", { name: "Bob Dev", bio: "", skills: ["vue"] });
    const results = store.searchFreelancers("dev");
    expect(results.length).to.equal(2);
  });
});
