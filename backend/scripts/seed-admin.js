// Creates (or updates) the admin account used to sign in at /admin/login.
//
//   ADMIN_EMAIL=marcus@yourcompany.com ADMIN_PASSWORD='Choose-A-Strong-1' npm run seed:admin
//
// The password is read from the environment so it is never written in code or committed.
// Optional: ADMIN_FIRST_NAME, ADMIN_LAST_NAME (default Marcus Vance, as in the design).

import argon2 from 'argon2';
import { pool, migrate } from '../src/config/db.js';

const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD || '';

async function main() {
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Set ADMIN_EMAIL to a valid email address.');
  if (password.length < 10 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    throw new Error('Set ADMIN_PASSWORD (at least 10 characters, with a letter and a number).');
  }
  await migrate();
  const hash = await argon2.hash(password);
  const first = process.env.ADMIN_FIRST_NAME || 'Marcus';
  const last = process.env.ADMIN_LAST_NAME || 'Vance';

  const existing = await pool.query('SELECT id, role FROM users WHERE email = $1', [email]);
  if (existing.rows[0] && existing.rows[0].role !== 'admin') {
    throw new Error(`${email} is already a regular user account. Use a different email for the admin.`);
  }
  if (existing.rows[0]) {
    await pool.query('UPDATE users SET password_hash = $2, password_changed_at = now(), email_verified = TRUE WHERE id = $1', [existing.rows[0].id, hash]);
    console.log(`Updated the admin password for ${email}.`);
  } else {
    await pool.query(
      `INSERT INTO users (first_name, last_name, email, email_verified, password_hash, role, onboarding_done, country)
       VALUES ($1, $2, $3, TRUE, $4, 'admin', TRUE, 'Nigeria')`,
      [first, last, email, hash]
    );
    console.log(`Created the admin account ${email}.`);
  }
  console.log('Sign in at /admin/login');
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
