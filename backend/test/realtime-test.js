const { registerRealtimeGateway } = require('../realtime-gateway');
const { outcomes } = require('../store');

// Fake IO that records emits
class FakeIO {
  constructor() {
    this.handlers = {};
  }
  on(name, cb) {
    this.handlers[name] = cb;
  }
  to(room) {
    return {
      emit: (evt, payload) => {
        console.log(`[IO emit to ${room}] ${evt}`, payload);
      }
    };
  }
}

// Fake socket
function makeSocket(id, user) {
  const listeners = {};
  return {
    id,
    user,
    joined: [],
    join(room) { this.joined.push(room); },
    on(evt, cb) { listeners[evt] = cb; },
    emit(evt, payload) { console.log(`[socket ${this.id} emit] ${evt}`, payload); },
    trigger(evt, payload) { if (listeners[evt]) listeners[evt](payload); }
  };
}

(async function run() {
  const io = new FakeIO();
  registerRealtimeGateway(io);

  // Grab connection handler
  const conn = io.handlers['connection'];
  if (!conn) {
    console.error('No connection handler registered');
    process.exit(1);
  }

  // Use existing seeded outcome
  const outcomeId = 'out_001';
  console.log('Initial outcome:', outcomes.get(outcomeId));

  // Create a socket for the owner
  const socketOwner = makeSocket('s1', { id: 'producer_123', email: 'prod@example.com', role: 'producer' });
  conn(socketOwner);

  // Owner joins room
  socketOwner.trigger('join_outcome', { outcomeId });

  // Owner requests valid transition DRAFT -> FEASIBILITY_RUNNING
  console.log('\n-- Owner requests FEASIBILITY_RUNNING --');
  socketOwner.trigger('request_status_change', { outcomeId, nextStatus: 'FEASIBILITY_RUNNING', userId: 'producer_123' });

  console.log('Outcome after request:', outcomes.get(outcomeId));

  // Owner requests invalid transition (skip to HIRING_ACTIVE)
  console.log('\n-- Owner requests invalid HIRING_ACTIVE --');
  socketOwner.trigger('request_status_change', { outcomeId, nextStatus: 'HIRING_ACTIVE', userId: 'producer_123' });

  console.log('Outcome after invalid request:', outcomes.get(outcomeId));

  // Create socket for non-owner
  const socketOther = makeSocket('s2', { id: 'someone_else', email: 'other@example.com', role: 'freelancer' });
  conn(socketOther);
  socketOther.trigger('join_outcome', { outcomeId });

  console.log('\n-- Non-owner attempts transition --');
  socketOther.trigger('request_status_change', { outcomeId, nextStatus: 'FEASIBILITY_RUNNING', userId: 'someone_else' });

  console.log('Final outcome:', outcomes.get(outcomeId));

  // ----------------------------------
  // Test hire_initiated (producer-only)
  // ----------------------------------
  console.log('\n-- Owner initiates hire_initiated --');
  socketOwner.trigger('hire_initiated', { outcomeId });
  console.log('Outcome after hire_initiated:', outcomes.get(outcomeId));

  console.log('\n-- Non-owner attempts hire_initiated --');
  socketOther.trigger('hire_initiated', { outcomeId });
  console.log('Outcome after non-owner hire attempt:', outcomes.get(outcomeId));
})();