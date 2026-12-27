import { z } from 'zod';
import { actAs, tokenUser } from '@/lib/server/auth';
import { route } from '@/lib/server/http';
import { handleRpc } from '@/lib/server/mcp';

/** Serveur MCP d'Agora (Streamable HTTP, sans état). S'ouvre avec une clé personnelle, créée dans Réglages, Connexions. */
export const POST = route({ public: true, body: z.unknown() }, async ({ req, body }) => {
  const secret = /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') ?? '')?.[1];
  const user = secret ? tokenUser(secret) : null;
  if (!user) {
    return Response.json({ error: 'Clé absente ou révoquée. Créez une connexion dans Agora : Réglages, Connexions.' }, { status: 401, headers: { 'www-authenticate': 'Bearer' } });
  }
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? 'localhost:3400';
  const origin = `${req.headers.get('x-forwarded-proto') ?? 'http'}://${host}`;
  const answer = await actAs(user, () => handleRpc(body, { user, origin }));
  return answer ? Response.json(answer) : new Response(null, { status: 202 });
});

// Pas de flux ouvert par le serveur : le client le comprend au 405.
export const GET = () => new Response(null, { status: 405, headers: { allow: 'POST' } });
