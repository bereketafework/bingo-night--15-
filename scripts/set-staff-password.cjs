#!/usr/bin/env node
// Sets a staff account's password (also the Super Admin's, which the dashboard
// cannot change). Plain JavaScript, so it also runs inside the Docker image:
//
//   docker compose exec app node scripts/set-staff-password.cjs superadmin
//   node scripts/set-staff-password.cjs superadmin        (local, uses .env.local)
//
// It asks for the new password without showing it. Without a terminal it reads
// the password from the first line of stdin.
const crypto = require('crypto');
const readline = require('readline');
const { Client } = require('pg');

try {
  // Local runs: same configuration files as the server. Docker passes variables directly.
  const dotenv = require('dotenv');
  dotenv.config({ path: '.env.local', quiet: true });
  dotenv.config({ quiet: true });
} catch {
  /* dotenv is optional here */
}

const MIN_LENGTH = 10;

function ask(question, hidden) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
    if (hidden && process.stdin.isTTY) {
      rl._writeToOutput = (text) => {
        if (text.includes(question)) process.stdout.write(question);
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden && process.stdin.isTTY) process.stdout.write('\n');
      resolve(answer);
    });
  });
}

/** Same format as server/auth.ts: scrypt$<salt hex>$<hash hex>. */
function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  return new Promise((resolve, reject) =>
    crypto.scrypt(password, salt, 64, (err, hash) =>
      err ? reject(err) : resolve(`scrypt$${salt.toString('hex')}$${hash.toString('hex')}`),
    ),
  );
}

async function main() {
  const name = process.argv[2];
  if (!name) throw new Error('Usage: node scripts/set-staff-password.cjs <username>');
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set.');

  const password = await ask(`New password for ${name}: `, true);
  if (password.length < MIN_LENGTH) throw new Error(`Use at least ${MIN_LENGTH} characters.`);
  if (process.stdin.isTTY && (await ask('Repeat it: ', true)) !== password) throw new Error('The passwords do not match.');

  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    const { rowCount } = await db.query('UPDATE users SET password = $1 WHERE name = $2', [await hashPassword(password), name]);
    if (!rowCount) throw new Error(`There is no staff account named "${name}".`);
    console.log(`Password for ${name} changed. Sessions that are already signed in stay valid for up to 12 hours.`);
  } finally {
    await db.end();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
