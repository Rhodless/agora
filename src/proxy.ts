import { type NextRequest, NextResponse } from 'next/server';
import { SESSION_COOKIE } from '@/lib/server/password';

/** Évite d'afficher une page vide sans session. Simple présence du cookie : le layout et l'API vérifient la session. */
export function proxy(req: NextRequest) {
  const url = req.nextUrl.clone();
  const retour = url.pathname + url.search;
  url.pathname = '/connexion';
  url.search = retour === '/' ? '' : `?retour=${encodeURIComponent(retour)}`;
  if (!req.cookies.has(SESSION_COOKIE)) return NextResponse.redirect(url);
  // Cookie périmé : c'est le layout qui redirige, sans connaître la page demandée. On lui passe l'adresse de connexion.
  const headers = new Headers(req.headers);
  headers.set('x-connexion', url.pathname + url.search);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  // Tout sauf l'API, Next, la connexion, les invitations et les fichiers (dernier segment avec une extension).
  matcher: ['/((?!api/|_next/|agents/|connexion$|invitation/|.*\\.[a-z0-9]+$).*)'],
};
