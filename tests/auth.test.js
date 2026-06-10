
process.env.JWT_SECRET = process.env.JWT_SECRET || 'dev_secret_for_cors_test';
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { start } = require('../backend/server');
const JWT_SECRET = process.env.JWT_SECRET;

let runningServer;
let baseURL;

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

describe('Authentication API', () => {
	let testEmail = `testuser_${Date.now()}@x.com`;
	let testPassword = 'testpass123';
	let token;

	test('Signup issues JWT and user is persisted', async () => {
		const res = await request(baseURL)
			.post('/api/signup')
			.send({ email: testEmail, password: testPassword })
			.expect(201);
		expect(res.body.token).toBeDefined();
		token = res.body.token;
		const decoded = jwt.verify(token, JWT_SECRET);
		expect(decoded.email).toBe(testEmail);
		expect(decoded.role).toBeNull();
	});

	test('Login returns JWT for existing user', async () => {
		const res = await request(baseURL)
			.post('/api/login')
			.send({ email: testEmail, password: testPassword })
			.expect(200);
		expect(res.body.token).toBeDefined();
		const decoded = jwt.verify(res.body.token, JWT_SECRET);
		expect(decoded.email).toBe(testEmail);
	});

	test('Set role updates user and returns new JWT', async () => {
		const res = await request(baseURL)
			.post('/api/set-role')
			.set('Authorization', 'Bearer ' + token)
			.send({ role: 'freelancer' })
			.expect(200);
		expect(res.body.token).toBeDefined();
		const decoded = jwt.verify(res.body.token, JWT_SECRET);
		expect(decoded.role).toBe('freelancer');
	});

	test('Login fails with wrong password', async () => {
		await request(baseURL)
			.post('/api/login')
			.send({ email: testEmail, password: 'wrongpass' })
			.expect(401);
	});
});
// Integration tests for JWT and role enforcement
// Uses Jest + Supertest + socket.io-client
