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

describe('Messaging', () => {

  beforeEach(() => {
    // Clean up outcome if it exists (idempotent for test repeatability)
    const db = require('../backend/db');
    db.prepare('DELETE FROM messages WHERE outcomeId = ?').run('out_001');
    db.prepare('DELETE FROM outcome_history WHERE outcomeId = ?').run('out_001');
    db.prepare('DELETE FROM outcomes WHERE id = ?').run('out_001');
    // Create required outcome
    createOutcome({
      id: 'out_001',
      title: 'ML Model to 90% Accuracy',
      description: 'Sentiment analysis for DeFi social signals',
      status: 'DRAFT',
      ownerId: 'producer_123',
      budget: 12000,
      deadline: '2026-02-15',
    });
  });

  test(
    'Chat before HIRING_ACTIVE is rejected',
    done => {
      const token = makeToken({ id: 'freel_1', email: 'f@x.com', role: 'freelancer' });
      const socket = io(baseURL, { auth: { token }, transports: ['websocket'] });
      let timeout = setTimeout(() => {
        socket.disconnect();
        done.fail('Timeout: send_message_rejected not received');
      }, 10000);
      socket.on('connect', () => {
        socket.emit('join_outcome', { outcomeId: 'out_001' });
        socket.emit('send_message', { outcomeId: 'out_001', text: 'hello' });
      });
      socket.on('send_message_rejected', ({ reason }) => {
        clearTimeout(timeout);
        expect(reason).toMatch(/locked/);
        socket.disconnect();
        done();
      });
      socket.on('send_message_ok', () => {
        clearTimeout(timeout);
        socket.disconnect();
        done.fail('Should not accept message before HIRING_ACTIVE');
      });
      socket.on('connect_error', (err) => {
        clearTimeout(timeout);
        socket.disconnect();
        done.fail('Socket connection error: ' + err.message);
      });
    },
    15000
  );

  test(
    'Chat after hire is accepted and persisted',
    done => {
      // Simulate hiring
      const producerToken = makeToken({ id: 'producer_123', email: 'p@x.com', role: 'producer' });
      request(baseURL)
        .post('/api/outcomes/out_001/hire')
        .set('Authorization', 'Bearer ' + producerToken)
        .send({ freelancerId: 'freel_1' })
        .expect(200)
        .end((err) => {
          if (err) return done(err);
          // Now send message as hired freelancer
          const token = makeToken({ id: 'freel_1', email: 'f@x.com', role: 'freelancer' });
          const socket = io(baseURL, { auth: { token }, transports: ['websocket'] });
          let timeout = setTimeout(() => {
            socket.disconnect();
            done.fail('Timeout: new_message not received');
          }, 10000);
          socket.on('connect', () => {
            socket.emit('join_outcome', { outcomeId: 'out_001' });
            socket.emit('send_message', { outcomeId: 'out_001', text: 'hello after hire' });
          });
          socket.on('new_message', (msg) => {
            clearTimeout(timeout);
            expect(msg.text).toBe('hello after hire');
            // Check persistence in DB
            setTimeout(() => {
              const { getMessagesForOutcome } = require('../backend/store');
              const messages = getMessagesForOutcome('out_001');
              expect(messages.some(m => m.content === 'hello after hire')).toBe(true);
              socket.disconnect();
              done();
            }, 200);
          });
          socket.on('send_message_rejected', (r) => {
            clearTimeout(timeout);
            socket.disconnect();
            done.fail('Should not reject message after hire: ' + JSON.stringify(r));
          });
          socket.on('connect_error', (err) => {
            clearTimeout(timeout);
            socket.disconnect();
            done.fail('Socket connection error: ' + err.message);
          });
        });
    },
    15000
  );
});
                const msgFile = path.join(__dirname, '../backend/messages.json');
