import { z } from 'zod';
import type { User } from '../types.ts';
import { currentUser } from './auth.ts';

/** Erreur montrée telle quelle à l'utilisateur : phrase complète, en français. */
export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const notFound = (what = 'Cet élément') => new HttpError(404, `${what} n’existe pas ou a été supprimé.`);

type Ctx<P> = { params: Promise<P> };
interface Input<P, B> {
  req: Request;
  params: P;
  body: B;
  user: User;
}
interface Options<B> {
  body?: z.ZodType<B>;
  admin?: boolean;
  /** Route accessible sans session (connexion, invitation). `user` y est absent. */
  public?: boolean;
}

function sameOrigin(req: Request) {
  const origin = req.headers.get('origin');
  // Un cadre isolé envoie « null », qui n'est pas une adresse.
  return !origin || (URL.canParse(origin) && new URL(origin).host === (req.headers.get('x-forwarded-host') ?? req.headers.get('host')));
}

/**
 * Enveloppe commune des routes : session, droits, origine, validation du corps, erreurs.
 * `export const POST = route({ body: schema }, async ({ user, body, params }) => résultat)`
 */
export function route<P = Record<string, never>, B = undefined>(opts: Options<B>, fn: (input: Input<P, B>) => unknown) {
  return async (req: Request, ctx: Ctx<P>): Promise<Response> => {
    try {
      if (req.method !== 'GET' && !sameOrigin(req)) throw new HttpError(403, 'Requête refusée : origine inconnue.');
      const user = opts.public ? null : await currentUser();
      if (!opts.public && !user) throw new HttpError(401, 'Votre session a expiré. Reconnectez-vous.');
      if (opts.admin && user?.role !== 'admin') throw new HttpError(403, 'Cette action est réservée aux administrateurs.');
      let body = undefined as B;
      if (opts.body) {
        const parsed = opts.body.safeParse(await req.json().catch(() => null));
        if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Données invalides.');
        body = parsed.data;
      }
      const out = await fn({ req, params: await ctx.params, body, user: user as User });
      return out instanceof Response ? out : Response.json(out ?? { ok: true });
    } catch (e) {
      if (e instanceof HttpError) return Response.json({ error: e.message }, { status: e.status });
      console.error(e);
      return Response.json({ error: 'Une erreur est survenue côté serveur. Réessayez.' }, { status: 500 });
    }
  };
}
