const io = require('socket.io-client');
const jwt = require('jsonwebtoken');

const token = jwt.sign({ id: 'producer_123', email: 'prod@example.com', role: 'producer', exp: Math.floor(Date.now()/1000)+60*60 }, 'secret');

console.log('Connecting with token', token.slice(0,20)+'...');

const socket = io('http://127.0.0.1:5000', {
  auth: { token },
  transports: ['polling','websocket'],
});

socket.on('connect', () => {
  console.log('✔ connected', socket.id);
  socket.emit('join_outcome', { outcomeId: 'out_001' });
});

socket.on('joined_outcome', (payload) => {
  console.log('joined_outcome ack', payload);
  socket.emit('request_status_change', { outcomeId: 'out_001', nextStatus: 'FEASIBILITY_RUNNING' });
});

socket.on('status_updated', (payload) => {
  console.log('status_updated', payload);
  process.exit(0);
});

socket.on('connect_error', (err) => {
  console.error('connect_error', err);
  process.exit(2);
});

setTimeout(() => { console.error('timeout waiting for events'); process.exit(3); }, 10000);
