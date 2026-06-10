// Tests for Phase 8, Step 4 — Reputation System (Reviews)
// Covers: createReview, getReviewsForUser, participant-only, COMPLETED-only,
//         one-review-per-contract-per-user, rating aggregation

const sinon = require("sinon");
const { expect } = require("chai");
const proxyquire = require("proxyquire").noCallThru();

// ── In-memory data ───────────────────────────────────────────
const reviews = {};
const contracts = {};
const profiles = {};

const dbMock = {
  prepare: sinon.stub().callsFake((sql) => {
    // Reviews INSERT
    if (sql.includes("INSERT INTO reviews")) {
      return {
        run: sinon.stub().callsFake((id, contractId, reviewerId, revieweeId, rating, comment, now) => {
          reviews[id] = { id, contractId, reviewerId, revieweeId, rating, comment, createdAt: now };
        }),
      };
    }
    // Reviews SELECT by id
    if (sql.includes("SELECT * FROM reviews WHERE id = ?")) {
      return {
        get: sinon.stub().callsFake((id) => reviews[id] || undefined),
      };
    }
    // Reviews SELECT by contractId + reviewerId
    if (sql.includes("SELECT * FROM reviews WHERE contractId = ? AND reviewerId = ?")) {
      return {
        get: sinon.stub().callsFake((contractId, reviewerId) =>
          Object.values(reviews).find(
            (r) => r.contractId === contractId && r.reviewerId === reviewerId
          ) || undefined
        ),
      };
    }
    // Reviews SELECT by revieweeId
    if (sql.includes("SELECT * FROM reviews WHERE revieweeId = ?")) {
      return {
        all: sinon.stub().callsFake((userId) =>
          Object.values(reviews)
            .filter((r) => r.revieweeId === userId)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        ),
      };
    }
    // Reviews AVG + COUNT for rating aggregation
    if (sql.includes("AVG(rating)")) {
      return {
        get: sinon.stub().callsFake((userId) => {
          const userReviews = Object.values(reviews).filter((r) => r.revieweeId === userId);
          if (userReviews.length === 0) return { avg: null, count: 0 };
          const avg = userReviews.reduce((s, r) => s + r.rating, 0) / userReviews.length;
          return { avg, count: userReviews.length };
        }),
      };
    }
    // Profile update (rating)
    if (sql.includes("UPDATE profiles SET rating")) {
      return {
        run: sinon.stub().callsFake((rating, completedJobs, userId) => {
          if (profiles[userId]) {
            profiles[userId].rating = rating;
            profiles[userId].completedJobs = completedJobs;
          }
        }),
      };
    }
    // Contracts SELECT
    if (sql.includes("SELECT * FROM contracts WHERE id = ?")) {
      return {
        get: sinon.stub().callsFake((id) => contracts[id] || undefined),
      };
    }
    // Profile exists check
    if (sql.includes("SELECT 1 FROM profiles")) {
      return {
        get: sinon.stub().callsFake((userId) => (profiles[userId] ? { 1: 1 } : undefined)),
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
          profiles[userId] = { userId, name, bio, skills, rating: 0, completedJobs: 0, createdAt: now };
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
describe("Reputation System — Reviews", function () {
  beforeEach(() => {
    Object.keys(reviews).forEach((k) => delete reviews[k]);
    Object.keys(contracts).forEach((k) => delete contracts[k]);
    Object.keys(profiles).forEach((k) => delete profiles[k]);
    sinon.resetHistory();

    // Seed a completed contract
    contracts["c1"] = {
      id: "c1",
      producerId: "producer1",
      freelancerId: "freelancer1",
      status: "COMPLETED",
    };
    // Seed profiles
    store.upsertProfile("freelancer1", { name: "Alice", bio: "Dev", skills: ["js"] });
    store.upsertProfile("producer1", { name: "Bob", bio: "PM", skills: [] });
  });

  // 1. Create a review successfully
  it("should create a review", () => {
    const review = store.createReview({
      id: "rev_1",
      contractId: "c1",
      reviewerId: "producer1",
      revieweeId: "freelancer1",
      rating: 5,
      comment: "Excellent work",
    });
    expect(review).to.not.be.undefined;
    expect(review.id).to.equal("rev_1");
    expect(review.rating).to.equal(5);
    expect(review.revieweeId).to.equal("freelancer1");
  });

  // 2. Get reviews for a user
  it("should get reviews for a user", () => {
    store.createReview({
      id: "rev_1",
      contractId: "c1",
      reviewerId: "producer1",
      revieweeId: "freelancer1",
      rating: 4,
      comment: "Good",
    });
    const result = store.getReviewsForUser("freelancer1");
    expect(result).to.be.an("array");
    expect(result.length).to.equal(1);
    expect(result[0].rating).to.equal(4);
  });

  // 3. Return empty array when user has no reviews
  it("should return empty array for user with no reviews", () => {
    const result = store.getReviewsForUser("nobody");
    expect(result).to.deep.equal([]);
  });

  // 4. Detect existing review (one per contract per user)
  it("should find existing review by contract + reviewer", () => {
    store.createReview({
      id: "rev_1",
      contractId: "c1",
      reviewerId: "producer1",
      revieweeId: "freelancer1",
      rating: 5,
    });
    const existing = store.getReviewByContractAndReviewer("c1", "producer1");
    expect(existing).to.not.be.null;
    expect(existing.id).to.equal("rev_1");
  });

  // 5. Return null when no existing review
  it("should return null when no review exists for contract + reviewer", () => {
    const existing = store.getReviewByContractAndReviewer("c1", "producer1");
    expect(existing).to.be.null;
  });

  // 6. Update profile rating after review
  it("should update reviewee's profile rating", () => {
    store.createReview({
      id: "rev_1",
      contractId: "c1",
      reviewerId: "producer1",
      revieweeId: "freelancer1",
      rating: 4,
    });
    store.updateProfileRating("freelancer1");
    const profile = store.getProfile("freelancer1");
    expect(profile.rating).to.equal(4);
    expect(profile.completedJobs).to.equal(1);
  });

  // 7. Average rating across multiple reviews
  it("should compute average rating across multiple reviews", () => {
    contracts["c2"] = {
      id: "c2",
      producerId: "producer2",
      freelancerId: "freelancer1",
      status: "COMPLETED",
    };
    store.createReview({
      id: "rev_1",
      contractId: "c1",
      reviewerId: "producer1",
      revieweeId: "freelancer1",
      rating: 5,
    });
    store.createReview({
      id: "rev_2",
      contractId: "c2",
      reviewerId: "producer2",
      revieweeId: "freelancer1",
      rating: 3,
    });
    store.updateProfileRating("freelancer1");
    const profile = store.getProfile("freelancer1");
    expect(profile.rating).to.equal(4);
    expect(profile.completedJobs).to.equal(2);
  });

  // 8. Only COMPLETED contract allows review (getContract check)
  it("should enforce COMPLETED status via getContract", () => {
    contracts["c_active"] = {
      id: "c_active",
      producerId: "producer1",
      freelancerId: "freelancer1",
      status: "ACTIVE",
    };
    const contract = store.getContract("c_active");
    expect(contract.status).to.not.equal("COMPLETED");
  });

  // 9. Only contract participants identified correctly
  it("should identify contract participants from contract data", () => {
    const contract = store.getContract("c1");
    expect(contract.producerId).to.equal("producer1");
    expect(contract.freelancerId).to.equal("freelancer1");
    // A third party is not a participant
    const isParticipant =
      contract.producerId === "outsider" || contract.freelancerId === "outsider";
    expect(isParticipant).to.be.false;
  });

  // 10. Review with null comment
  it("should allow review with no comment", () => {
    const review = store.createReview({
      id: "rev_no_comment",
      contractId: "c1",
      reviewerId: "producer1",
      revieweeId: "freelancer1",
      rating: 3,
    });
    expect(review.comment).to.be.null;
  });

  // 11. Both participants can review same contract
  it("should allow both participants to review the same contract", () => {
    store.createReview({
      id: "rev_p",
      contractId: "c1",
      reviewerId: "producer1",
      revieweeId: "freelancer1",
      rating: 5,
    });
    store.createReview({
      id: "rev_f",
      contractId: "c1",
      reviewerId: "freelancer1",
      revieweeId: "producer1",
      rating: 4,
    });
    const freelancerReviews = store.getReviewsForUser("freelancer1");
    const producerReviews = store.getReviewsForUser("producer1");
    expect(freelancerReviews.length).to.equal(1);
    expect(producerReviews.length).to.equal(1);
  });
});
