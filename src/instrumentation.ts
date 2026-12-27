/** Premier lancement : affiche le lien du compte principal. Next n'appelle pas cette fonction pendant `next build`. */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { get } = await import('./lib/server/db.ts');
    const { createInvite } = await import('./lib/server/auth.ts');
    const { ADMIN_EMAIL } = await import('./lib/types.ts');
    const admin = get<{ id: string }>('SELECT id FROM users WHERE email = ? AND password_hash IS NULL', ADMIN_EMAIL);
    if (!admin) return;
    const link = `http://localhost:${process.env.PORT ?? 3400}${createInvite(admin.id)}`;
    console.log(`\n  ${ADMIN_EMAIL} n’a pas encore de mot de passe.\n  Ouvrez ce lien pour le choisir (valable 7 jours, une seule fois) :\n\n  ${link}\n`);
  }
}
