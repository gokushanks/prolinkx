// Tests for Phase 8, Step 2 — User Profiles
// Covers: getProfile, upsertProfile, input validation, skills serialization,
//         Zod schema validation, JWT auth middleware, ownership enforcement

const sinon = require("sinon");
const { expect } = require("chai");
const proxyquire = require("proxyquire").noCallThru();
const jwt = require("jsonwebtoken");
const { profileUpdateSchema } = require("../backend/validation/profile-schema");

// ── In-memory DB mock ────────────────────────────────────────
const profiles = {};

const dbMock = {
  prepare: sinon.stub().callsFake((sql) => {
    if (sql.includes("SELECT * FROM profiles")) {
      return {
        get: sinon.stub().callsFake((userId) => {
          const row = profiles[userId];
          if (!row) return undefined;
          return { ...row };
        }),
      };
    }
    if (sql.includes("SELECT 1 FROM profiles")) {
      return {
        get: sinon.stub().callsFake((userId) => (profiles[userId] ? { 1: 1 } : undefined)),
      };
    }
    if (sql.includes("INSERT INTO profiles")) {
      return {
        run: sinon.stub().callsFake((userId, name, bio, skills, now) => {
          profiles[userId] = { userId, name, bio, skills, rating: 0, completedJobs: 0, createdAt: now };
        }),
      };
    }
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
describe("User Profiles", function () {
  beforeEach(() => {
    Object.keys(profiles).forEach((k) => delete profiles[k]);
    sinon.resetHistory();
  });

  // 1. Create new profile
  it("should create a new profile via upsert", () => {
    const result = store.upsertProfile("user1", {
      name: "Alice",
      bio: "Full-stack developer",
      skills: ["javascript", "node.js", "react"],
    });

    expect(result).to.not.be.null;
    expect(result.userId).to.equal("user1");
    expect(result.name).to.equal("Alice");
    expect(result.bio).to.equal("Full-stack developer");
    expect(result.skills).to.deep.equal(["javascript", "node.js", "react"]);
    expect(result.rating).to.equal(0);
    expect(result.completedJobs).to.equal(0);
  });

  // 2. Retrieve profile
  it("should get an existing profile", () => {
    store.upsertProfile("user2", { name: "Bob", bio: "Designer", skills: ["figma"] });
    const profile = store.getProfile("user2");

    expect(profile).to.not.be.null;
    expect(profile.name).to.equal("Bob");
    expect(profile.skills).to.deep.equal(["figma"]);
  });

  // 3. Return null for non-existent profile
  it("should return null for non-existent profile", () => {
    const profile = store.getProfile("nonexistent");
    expect(profile).to.be.null;
  });

  // 4. Update existing profile
  it("should update an existing profile via upsert", () => {
    store.upsertProfile("user3", { name: "Carol", bio: "Backend dev", skills: ["python"] });
    const updated = store.upsertProfile("user3", {
      name: "Carol M.",
      bio: "Senior backend dev",
      skills: ["python", "go", "rust"],
    });

    expect(updated.name).to.equal("Carol M.");
    expect(updated.bio).to.equal("Senior backend dev");
    expect(updated.skills).to.deep.equal(["python", "go", "rust"]);
  });

  // 5. Skills stored as JSON, returned as array
  it("should serialize skills as JSON and deserialize as array", () => {
    store.upsertProfile("user4", { name: "Dave", bio: "", skills: ["a", "b", "c"] });
    const profile = store.getProfile("user4");

    expect(Array.isArray(profile.skills)).to.be.true;
    expect(profile.skills).to.deep.equal(["a", "b", "c"]);
  });

  // 6. Empty skills defaults to empty array
  it("should default skills to empty array when not provided", () => {
    store.upsertProfile("user5", { name: "Eve", bio: "Hi" });
    const profile = store.getProfile("user5");

    expect(profile.skills).to.deep.equal([]);
  });

  // 7. Defaults for rating and completedJobs
  it("should default rating to 0 and completedJobs to 0", () => {
    store.upsertProfile("user6", { name: "Frank", bio: "", skills: [] });
    const profile = store.getProfile("user6");

    expect(profile.rating).to.equal(0);
    expect(profile.completedJobs).to.equal(0);
  });

  // 8. CreatedAt is set
  it("should set createdAt on new profile", () => {
    store.upsertProfile("user7", { name: "Grace", bio: "", skills: [] });
    const profile = store.getProfile("user7");

    expect(profile.createdAt).to.be.a("string");
    expect(profile.createdAt.length).to.be.greaterThan(0);
  });
});

// ── Zod Schema Validation Tests ──────────────────────────────
describe("Profile Zod Schema", function () {
  // 9. Valid profile passes
  it("should accept a valid profile update", () => {
    const result = profileUpdateSchema.safeParse({
      name: "Alice",
      bio: "Developer",
      skills: ["js", "python"],
    });
    expect(result.success).to.be.true;
  });

  // 10. Empty body passes (all optional)
  it("should accept empty body (all fields optional)", () => {
    const result = profileUpdateSchema.safeParse({});
    expect(result.success).to.be.true;
  });

  // 11. name must be string
  it("should reject non-string name", () => {
    const result = profileUpdateSchema.safeParse({ name: 123 });
    expect(result.success).to.be.false;
  });

  // 12. bio must be string
  it("should reject non-string bio", () => {
    const result = profileUpdateSchema.safeParse({ bio: true });
    expect(result.success).to.be.false;
  });

  // 13. skills must be array
  it("should reject non-array skills", () => {
    const result = profileUpdateSchema.safeParse({ skills: "javascript" });
    expect(result.success).to.be.false;
  });

  // 14. each skill must be string
  it("should reject skills array with non-string items", () => {
    const result = profileUpdateSchema.safeParse({ skills: [1, 2, 3] });
    expect(result.success).to.be.false;
    expect(result.error.issues[0].message).to.include("expected string");
  });

  // 15. name max length 200
  it("should reject name longer than 200 chars", () => {
    const result = profileUpdateSchema.safeParse({ name: "x".repeat(201) });
    expect(result.success).to.be.false;
    expect(result.error.issues[0].message).to.include("max 200");
  });

  // 16. bio max length 2000
  it("should reject bio longer than 2000 chars", () => {
    const result = profileUpdateSchema.safeParse({ bio: "x".repeat(2001) });
    expect(result.success).to.be.false;
    expect(result.error.issues[0].message).to.include("max 2000");
  });

  // 17. skills max 50 items
  it("should reject more than 50 skills", () => {
    const skills = Array.from({ length: 51 }, (_, i) => `skill${i}`);
    const result = profileUpdateSchema.safeParse({ skills });
    expect(result.success).to.be.false;
    expect(result.error.issues[0].message).to.include("max 50");
  });

  // 18. strips unknown fields
  it("should strip unknown fields", () => {
    const result = profileUpdateSchema.safeParse({
      name: "Alice",
      rating: 5,
      admin: true,
    });
    expect(result.success).to.be.true;
    expect(result.data).to.not.have.property("rating");
    expect(result.data).to.not.have.property("admin");
  });
});

// ── Auth Middleware Tests ────────────────────────────────────
describe("Auth Middleware", function () {
  const { authenticateToken } = require("../backend/middleware/auth");

  function buildReq(headers = {}) {
    return { headers, ip: "127.0.0.1" };
  }

  function buildRes() {
    const res = {};
    res.status = sinon.stub().returns(res);
    res.json = sinon.stub().returns(res);
    return res;
  }

  // 19. Rejects missing token with 401
  it("should return 401 when no Authorization header", () => {
    const req = buildReq();
    const res = buildRes();
    const next = sinon.stub();
    authenticateToken(req, res, next);
    expect(res.status.calledWith(401)).to.be.true;
    expect(res.json.firstCall.args[0].error).to.equal("Authentication required");
    expect(next.called).to.be.false;
  });

  // 20. Rejects invalid token with 403
  it("should return 403 for invalid token", () => {
    const req = buildReq({ authorization: "Bearer invalidtoken" });
    const res = buildRes();
    const next = sinon.stub();
    authenticateToken(req, res, next);
    expect(res.status.calledWith(403)).to.be.true;
    expect(next.called).to.be.false;
  });

  // 21. Passes valid token and sets req.user
  it("should set req.user and call next() for valid token", () => {
    const token = jwt.sign({ id: "user1", email: "a@b.com", role: "freelancer" }, process.env.JWT_SECRET);
    const req = buildReq({ authorization: `Bearer ${token}` });
    const res = buildRes();
    const next = sinon.stub();
    authenticateToken(req, res, next);
    expect(next.calledOnce).to.be.true;
    expect(req.user).to.have.property("id", "user1");
    expect(req.user).to.have.property("email", "a@b.com");
  });

  // 22. userId extracted from JWT, not from body
  it("should use JWT id as userId (ownership enforcement)", () => {
    const token = jwt.sign({ id: "user99", email: "x@y.com", role: "producer" }, process.env.JWT_SECRET);
    const req = buildReq({ authorization: `Bearer ${token}` });
    const res = buildRes();
    const next = sinon.stub();
    authenticateToken(req, res, next);
    expect(req.user.id).to.equal("user99");
  });
});
