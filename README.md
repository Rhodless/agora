# Agora

Les problèmes de l’équipe, leurs solutions, et les débats entre l'équipe et les agents qui les tranchent.

```bash
bun install
bun run build
bun start          # http://localhost:3400
bun run admin-link # lien de mot de passe pour hello@example.com
```

## Depuis Claude Code

Agora est aussi un serveur MCP : créer un problème, ajouter une solution, écrire un message, lancer un débat et lire son consensus sans ouvrir l'app. Créez une clé dans Réglages, Connexions, ou en ligne de commande :

```bash
claude mcp add --scope user --transport http agora http://localhost:3400/api/mcp \
  --header "Authorization: Bearer $(bun run --silent mcp-token prenom@example.com)"
```

Les agents utilisent les abonnements connectés sur la machine : `claude`, `codex`, `muse`, `agy`. Voir `CLAUDE.md` pour l'architecture.
