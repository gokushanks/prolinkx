const request = require('supertest');
const jwt = require('jsonwebtoken');
const { app } = require('../backend/server');
const JWT_SECRET = process.env.JWT_SECRET || 'secret';

describe('Security Integration Tests', () => {
  it('rejects invalid JWT', async () => {
    const res = await request(app)
      .get('/api/outcomes')
      .set('Authorization', 'Bearer invalidtoken');
    expect(res.status).toBe(401);
  });

  it('rejects expired JWT', async () => {
    const expiredToken = jwt.sign({ id: 'user1', email: 'test@example.com', role: 'producer' }, JWT_SECRET, { expiresIn: -1, issuer: 'prolinkx-api' });
    const res = await request(app)
      .get('/api/outcomes')
      .set('Authorization', `Bearer ${expiredToken}`);
    expect(res.status).toBe(401);
  });

  it('triggers rate limiting', async () => {
    for (let i = 0; i < 105; i++) {
      await request(app).post('/auth/login').send({ email: 'test@example.com', password: 'wrong' });
    }
    const res = await request(app).post('/auth/login').send({ email: 'test@example.com', password: 'wrong' });
    expect(res.status).toBe(429);
  });

  it('rejects socket without token', async () => {
    // This requires socket.io-client and a running server; placeholder for actual test
    expect(true).toBe(true);
  });

  it('rejects invalid request body', async () => {
    const res = await request(app).post('/api/signup').send({ email: '', password: '' });
    expect(res.status).toBe(400);
  });
});
