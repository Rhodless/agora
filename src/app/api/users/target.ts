import { ADMIN_EMAIL, type User } from '@/lib/types';
import type { UserRow } from '@/lib/server/auth';
import { get } from '@/lib/server/db';
import { HttpError, notFound } from '@/lib/server/http';

/** Compte visé par un administrateur. Le compte principal ne peut être modifié que par lui-même. */
export function targetUser(id: string, by: User): UserRow {
  const row = get<UserRow>('SELECT * FROM users WHERE id = ?', id);
  if (!row) throw notFound('Ce compte');
  if (row.email === ADMIN_EMAIL && by.email !== ADMIN_EMAIL) throw new HttpError(403, `Seul ${ADMIN_EMAIL} peut modifier ce compte.`);
  return row;
}
