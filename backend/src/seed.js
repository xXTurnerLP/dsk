import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import bcrypt from 'bcryptjs';
import { pool } from './db.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

async function main() {
    const schemaSql = readFileSync(join(__dirname, '..', 'sql', 'schema.sql'), 'utf-8');
    await pool.query(schemaSql);
    console.log('[seed] schema applied');

    const adminHash = await bcrypt.hash('admin', 10);
    const result = await pool.query(
        `INSERT INTO users (username, password_hash, role)
         VALUES ($1, $2, 'admin')
         ON CONFLICT (username) DO NOTHING
         RETURNING id`,
        ['admin', adminHash]
    );
    if (result.rowCount > 0) {
        console.log('[seed] default admin created (username=admin password=admin)');
    } else {
        console.log('[seed] default admin already exists, skipped');
    }

    await pool.end();
}

main().catch((err) => {
    console.error('[seed] failed:', err);
    process.exit(1);
});
