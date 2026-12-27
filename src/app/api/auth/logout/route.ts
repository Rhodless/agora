import { closeSession } from '@/lib/server/auth';
import { route } from '@/lib/server/http';

// Publique : se déconnecter doit marcher même quand la session a déjà expiré.
export const POST = route({ public: true }, () => closeSession());
