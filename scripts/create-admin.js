// Creates (or promotes) an ADMIN user. Reads ADMIN_EMAIL / ADMIN_PASSWORD / ADMIN_NAME
// from the environment so the password never appears in code or shell history.
//   npm run create-admin
const bcrypt = require('bcryptjs');
const config = require('../src/config');
const { pool } = require('../src/db');
const { email: emailSchema, newPassword, fullName } = require('../src/utils/schemas');

async function main() {
  const email = emailSchema.parse(process.env.ADMIN_EMAIL);
  const password = newPassword.parse(process.env.ADMIN_PASSWORD);
  const name = fullName.parse(process.env.ADMIN_NAME || 'Admin');

  const hash = await bcrypt.hash(password, config.bcryptRounds);
  const { rows } = await pool.query(
    `INSERT INTO public."user" (full_name, email, password_hash, role)
     VALUES ($1, $2, $3, 'ADMIN')
     ON CONFLICT (email) DO UPDATE SET role = 'ADMIN', password_hash = EXCLUDED.password_hash
     RETURNING id, email, role`,
    [name, email, hash]
  );
  console.log('Admin ready:', rows[0]);
}

main()
  .catch((err) => {
    console.error('Could not create admin:', err.issues ? err.issues.map((i) => i.message).join('; ') : err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
