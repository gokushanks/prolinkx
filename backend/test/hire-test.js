const io = require('socket.io-client');
const jwt = require('jsonwebtoken');

const token = jwt.sign({ id: 'producer_123', email: 'prod@example.com', role: 'producer', exp: Math.floor(Date.now()/1000)+60*60 }, process.env.JWT_SECRET || 'secret');

console.log('Connecting with token', token.slice(0,20)+'...');

const socket = io('http://127.0.0.1:5000', {
  auth: { token },
  transports: ['polling','websocket'],
});

socket.on('connect', () => {
  console.log('✔ connected', socket.id);
  socket.emit('join_outcome', { outcomeId: 'out_003' });
});

socket.on('joined_outcome', (payload) => {
  console.log('joined_outcome ack', payload);
  socket.emit('hire_initiated', { outcomeId: 'out_003' });
});

socket.on('status_updated', (payload) => {
  console.log('status_updated', payload);
  process.exit(0);
});

socket.on('status_change_rejected', (payload) => {
  console.error('status_change_rejected', payload);
  process.exit(2);
});

socket.on('connect_error', (err) => {
  console.error('connect_error', err);
  process.exit(2);
});

setTimeout(() => { console.error('timeout waiting for events'); process.exit(3); }, 10000);
