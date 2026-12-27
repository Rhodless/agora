# Agora

Application interne de l’équipe : on y pose un problème, on le débat avec des agents (Claude, Codex, Muse, Gemini) et des collègues, on compare les solutions, on tranche. Style : Notion pour les pages, Slack pour la conversation.

## Lancer

- `bun run build` puis `bun start` → http://localhost:3400. `bun dev` pour développer.
- Base : `data/agora.db` (SQLite natif de Node, `node:sqlite`). `AGORA_DB` change le fichier, `AGORA_DIST` le dossier de build : s'en servir pour vérifier sans toucher à l'instance ouverte.
- `bun run admin-link` : nouveau lien de mot de passe pour hello@example.com.
- Les agents passent par les abonnements connectés sur la machine (`claude`, `codex`, `muse`, `agy`). Aucune clé d'API.

## Où est quoi

| Dossier | Rôle |
| --- | --- |
| `src/lib/types.ts` | Contrat partagé serveur / client. Toute réponse d'API y est typée. |
| `src/lib/server/db.ts` | Schéma, `all` / `get` / `run` / `tx`, `newId()` |
| `src/lib/server/store.ts` | Lectures et écritures partagées ; toute écriture émet son évènement |
| `src/lib/server/http.ts` | `route({ body, admin, public }, fn)` : session, droits, origine, validation, erreurs |
| `src/lib/server/auth.ts` | Mots de passe, sessions, invitations, restriction @example.com |
| `src/lib/server/engine/` | Agents : adaptateurs de CLI, bac à sable, prompts, débat |
| `src/lib/server/mcp.ts` | Serveur MCP (`POST /api/mcp`) : chaque outil appelle la route de l'app au nom du porteur de la clé |
| `src/lib/client/api.ts` | Tous les hooks de lecture et d'écriture, cache, temps réel |
| `src/components/ui/` | Kit : `controls`, `overlay`, `display`, `toast` |

## Règles de fonctionnement

- Seules les adresses `@example.com` peuvent exister. L'administrateur est `hello@example.com`. Pas d'inscription libre : un administrateur invite, la personne choisit son mot de passe par un lien à usage unique.
- **Mentions** : `<@id>` dans le texte (id d'utilisateur, d'agent, ou `agents`). `lib/mentions.ts` fait foi.
- **Un seul agent mentionné** : il répond par un message au même endroit (conversation ou fil).
- **Deux agents ou plus, ou `@Agents`** : un débat. Une carte `kind: 'debate'` apparaît là où le message a été envoyé ; les prises de parole (`kind: 'position'`, avec `round`) vont dans le fil de cette carte, ou dans le fil courant si le débat est lancé depuis un fil. La conversation ne reçoit que le consensus.
- Un agent qui échoue le dit dans le fil et le débat continue avec les autres.
- Une solution proposée par un débat n'entre dans la page que si quelqu'un clique « Ajouter à la page ».
- Une clé MCP agit au nom de son propriétaire, n'ouvre que `/api/mcp`, et n'y trouve ni membres ni réglages.
- Les agents ne voient que ce qu'on leur donne : ni fichiers, ni shell, ni navigateur. Tout CLI est lancé par `engine/sandbox`.

## Règles d'interface

- Français, vouvoiement, phrases courtes, verbes d'action. Le bouton nomme l'effet et garde le même mot jusqu'au toast. Pas de tiret cadratin, pas de points médians en série, pas de majuscules d'étiquette, pas de ton marketing.
- Style Notion / Slack : fond blanc, barre `bg-side`, filets `border-line`, texte `text-ink`, secondaire `text-soft`, icônes et placeholders `text-faint` au plus clair. Un seul bleu, pour l'action et la sélection. Pas de cartes à ombre, pas de dégradé, pas de badge décoratif : des lignes, des filets, des aplats.
- Couleurs pleines uniquement (`bg-hover`, jamais `bg-black/5` ni `text-x/60`) : les opacités s'additionnent et font des taches.
- Graisses en valeur exacte (`font-[550]`, `font-semibold`), corps 14 px, page 16 px, messages 15 px.
- Icônes `@phosphor-icons/react`, suffixe `Icon`, `weight="fill"` pour les objets et la navigation, `weight="bold"` pour les glyphes d'action (plus, croix, chevrons, flèches). Tailles 14, 16, 18 ; 12 pour les chevrons, croix et coches d'appoint.
- Jamais `window.confirm / alert / prompt` : `ConfirmDialog`, `Dialog`, `toast`.
- Tout bouton fait quelque chose. Un contrôle sans effet n'existe pas. Un contrôle qui attend montre `loading`. Un contrôle indisponible explique pourquoi.
- Chargement : un `Skeleton` à la forme exacte du contenu, jamais un spinner de page. Vide : `Empty` avec l'action pour commencer. Erreur : la phrase de l'API et « Réessayer ».
- Animation sobre : une seule motion directrice, 0,14 à 0,28 s, courbe `[0.22, 0.8, 0.24, 1]`, le reste en fondu. Pas de `layoutId` volant, pas de rebond.
- Clavier : tout est atteignable, `Échap` ferme, le focus revient. Mobile : utilisable à 390 px.

## Conventions

- Code court et direct, sans abstraction pour un seul usage. Commentaires en français, pour le pourquoi.
- Dans `src/lib/server` et les fichiers testés par `node --test`, les imports sont relatifs et portent l'extension `.ts`.
- Next 16 : `params` et `cookies()` sont asynchrones ; `proxy.ts` remplace `middleware.ts`.
- Commits conventionnels en français, sans mention d'outil.
