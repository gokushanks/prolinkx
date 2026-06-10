// Integration tests for lifecycle transitions
// Uses Jest + Supertest + socket.io-client

process.env.JWT_SECRET = process.env.JWT_SECRET || 'dev_secret_for_cors_test';
const request = require('supertest');
const io = require('socket.io-client');
const jwt = require('jsonwebtoken');
const fs = require('fs');
const path = require('path');
const { start } = require('../backend/server');
const { createOutcome } = require('../backend/store');
const JWT_SECRET = process.env.JWT_SECRET;

let runningServer;
let baseURL;

function makeToken(payload) {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '1h' });
}

beforeAll((done) => {
  runningServer = start(0);
  runningServer.on('listening', () => {
    const port = runningServer.address().port;
    baseURL = `http://localhost:${port}`;
    done();
  });
});

afterAll((done) => {
  runningServer.close(done);
});

describe('Lifecycle transitions', () => {
  beforeEach(() => {
    const db = require('../backend/db');
    db.prepare('DELETE FROM messages WHERE outcomeId = ?').run('out_001');
    db.prepare('DELETE FROM outcome_history WHERE outcomeId = ?').run('out_001');
    db.prepare('DELETE FROM outcomes WHERE id = ?').run('out_001');
    createOutcome({
      id: 'out_001',
      title: 'ML Model to 90% Accuracy',
      description: 'Test outcome',
      status: 'DRAFT',
      ownerId: 'producer_123',
      budget: 12000,
      deadline: '2026-02-15',
    });
  });

  test('Valid transition by producer is accepted', done => {
    const token = makeToken({ id: 'producer_123', email: 'p@x.com', role: 'producer' });
    const socket = io(baseURL, { auth: { token }, transports: ['websocket'] });
    socket.on('connect', () => {
      socket.emit('join_outcome', { outcomeId: 'out_001' });
      socket.emit('request_status_change', { outcomeId: 'out_001', nextStatus: 'FEASIBILITY_RUNNING' });
    });
    socket.on('status_updated', ({ outcomeId, status }) => {
      expect(outcomeId).toBe('out_001');
      expect(status).toBe('FEASIBILITY_RUNNING');
      socket.disconnect();
      done();
    });
    socket.on('status_change_rejected', (r) => {
      socket.disconnect();
      done(new Error('Should not reject valid transition: ' + JSON.stringify(r)));
    });
  });

  test('Invalid transition is rejected', done => {
    const token = makeToken({ id: 'producer_123', email: 'p@x.com', role: 'producer' });
    const socket = io(baseURL, { auth: { token }, transports: ['websocket'] });
    socket.on('connect', () => {
      socket.emit('join_outcome', { outcomeId: 'out_001' });
      socket.emit('request_status_change', { outcomeId: 'out_001', nextStatus: 'CONTRACT_SIGNED' });
    });
    socket.on('status_change_rejected', ({ reason }) => {
      expect(reason).toMatch(/Invalid transition/);
      socket.disconnect();
      done();
    });
    socket.on('status_updated', () => {
      socket.disconnect();
      done(new Error('Should not accept invalid transition'));
    });
  });

  test('Non-owner transition is rejected', done => {
    const token = makeToken({ id: 'producer_other', email: 'other@x.com', role: 'producer' });
    const socket = io(baseURL, { auth: { token }, transports: ['websocket'] });
    socket.on('connect', () => {
      socket.emit('join_outcome', { outcomeId: 'out_001' });
      socket.emit('request_status_change', { outcomeId: 'out_001', nextStatus: 'FEASIBLE' });
    });
    socket.on('status_change_rejected', ({ reason }) => {
      expect(reason).toMatch(/not authorized/i);
      socket.disconnect();
      done();
    });
    socket.on('status_updated', () => {
      socket.disconnect();
      done(new Error('Should not accept non-owner transition'));
    });
  });
});
