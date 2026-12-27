// Clé MCP pour un compte existant : `bun run mcp-token [adresse] [nom]`. Même effet que Réglages, Connexions, sans ouvrir l'app.
import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const [email = 'hello@example.com', name = 'Claude Code'] = process.argv.slice(2);
const file = process.env.AGORA_DB ?? resolve(import.meta.dirname, '../data/agora.db');
const quit = (message) => {
  console.error(message);
  process.exit(1);
};
if (!existsSync(file)) quit(`Aucune base à cet endroit : ${file}\nLancez l'app une première fois (bun start).`);
const db = new DatabaseSync(file);
db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
if (!db.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'tokens'`).get()) quit('Cette base date d’avant le serveur MCP. Relancez l’app : elle se met à jour au démarrage.');
const user = db.prepare(`SELECT id FROM users WHERE email = ? AND status != 'disabled'`).get(email);
if (!user) quit(`Aucun compte actif pour ${email}.`);

const secret = `agora_${randomBytes(32).toString('base64url')}`;
db.prepare('INSERT INTO tokens (id, token_hash, user_id, name, created_at) VALUES (?, ?, ?, ?, ?)').run(
  randomBytes(9).toString('base64url'), createHash('sha256').update(secret).digest('hex'), user.id, name, Date.now(),
);
// La clé seule sur la sortie standard, pour pouvoir l'enchaîner dans une commande.
console.log(secret);
