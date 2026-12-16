// Environment for the e2e suite (runs before each test file).
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = ':memory:';
process.env.JWT_SECRET = 'e2e-test-secret';
process.env.JWT_EXPIRES_IN = '1h';
process.env.AUTH_RATE_LIMIT = '1000';
process.env.RATE_LIMIT = '100000';
process.env.RAG_SYNC_DEBOUNCE_MS = '40';
process.env.ALLOW_DEMO = 'true';
// Nothing listens on port 9 (discard): the AI service is "down" unless a test points elsewhere.
process.env.AI_SERVICE_URL = 'http://127.0.0.1:9';
process.env.AI_SERVICE_KEY = 'test-internal-key';
process.env.AI_RATE_LIMIT = '100000';
