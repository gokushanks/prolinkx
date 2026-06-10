// Test environment setup — loaded via mocha --require
// Sets all env vars BEFORE any app code runs
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "testsecret";
process.env.DATABASE_URL = "sqlite::memory:";
process.env.RPC_URL = "http://localhost:8545";
process.env.PRIVATE_KEY = "0x0000000000000000000000000000000000000000000000000000000000000001";
process.env.STRIPE_SECRET_KEY = "sk_test_mock";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_mock";
