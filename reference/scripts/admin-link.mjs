// Nouveau lien de mot de passe pour le compte principal : `bun run admin-link`. SQL direct, l'app peut rester ouverte.
import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const EMAIL = 'hello@example.com';
const file = process.env.AGORA_DB ?? resolve(import.meta.dirname, '../data/agora.db');

const quit = (message) => {
  console.error(message);
  process.exit(1);
};

if (!existsSync(file)) quit(`Aucune base à cet endroit : ${file}\nLancez l'app une première fois (bun start) : elle crée la base et affiche le lien.`);

const db = new DatabaseSync(file);
db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
if (!db.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'invites'`).get()) quit(`Ce fichier n'est pas une base Agora : ${file}`);
const admin = db.prepare('SELECT id FROM users WHERE email = ?').get(EMAIL);
if (!admin) quit(`${EMAIL} n'existe pas dans ${file}. Relancez l'app : elle recrée ce compte au démarrage.`);

const token = randomBytes(24).toString('base64url');
db.exec('BEGIN IMMEDIATE');
db.prepare('DELETE FROM invites WHERE user_id = ?').run(admin.id);
db.prepare('INSERT INTO invites (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
  createHash('sha256').update(token).digest('hex'),
  admin.id,
  Date.now() + 7 * 24 * 3600_000,
);
db.exec('COMMIT');
db.close();

console.log(`\n  Lien de mot de passe pour ${EMAIL} (valable 7 jours, une seule fois) :\n\n  http://localhost:${process.env.PORT ?? 3400}/invitation/${token}\n`);
