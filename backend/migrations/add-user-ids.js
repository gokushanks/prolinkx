const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const USERS_FILE = path.join(__dirname, '..', 'users.json');

function backup(src) {
  try {
    const dest = src + '.' + Date.now() + '.bak';
    fs.copyFileSync(src, dest);
    console.log('Backup created at', dest);
  } catch (err) {
    console.warn('Backup failed (continuing):', err.message);
  }
}

function main() {
  if (!fs.existsSync(USERS_FILE)) {
    console.error('Users file not found:', USERS_FILE);
    process.exit(1);
  }

  const raw = fs.readFileSync(USERS_FILE, 'utf8');
  let users;
  try {
    users = JSON.parse(raw);
  } catch (err) {
    console.error('Failed to parse users.json:', err.message);
    process.exit(1);
  }

  if (!Array.isArray(users)) {
    console.error('Unexpected users.json format: expected array');
    process.exit(1);
  }

  backup(USERS_FILE);

  let added = 0;
  users = users.map(u => {
    if (!u.id) {
      const id = (crypto.randomUUID && typeof crypto.randomUUID === 'function') ? crypto.randomUUID() : ('user_' + crypto.randomBytes(8).toString('hex'));
      u.id = id;
      added++;
    }
    return u;
  });

  try {
    fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2), 'utf8');
    console.log(`Migration complete. Assigned id to ${added} user(s).`);
    if (added === 0) console.log('No changes were necessary.');
  } catch (err) {
    console.error('Failed to write users.json:', err.message);
    process.exit(1);
  }
}

main();
