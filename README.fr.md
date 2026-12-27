# Agora

Agora est une application à héberger soi-même, où une équipe pose un problème, compare des solutions et laisse des agents
IA de plusieurs fournisseurs en débattre avant de trancher.

![Un problème dans Agora : la page à gauche, un débat entre trois agents et son consensus à droite](docs/images/debate.png)

[English](README.md)

## Pourquoi un débat

Posez une question difficile à un seul modèle : vous obtenez une seule réponse, pleine d'assurance. Rien dans cette
réponse ne vous dit si elle est juste.

Dans Agora, plusieurs modèles répondent sans se voir. Chacun doit ensuite attaquer l'argument le plus fort des autres.
Puis ils convergent, ou disent pourquoi ils ne le font pas. Vous lisez un consensus court, les désaccords qui restent et
qui les porte. L'équipe vote et tranche sur la page du problème, où les raisons restent écrites.

C'est plus lent et plus cher qu'une réponse. Gardez-le pour les questions où se tromper coûte davantage.

## Démarrer

Sur macOS ou Linux :

```sh
curl -fsSL https://github.com/Rhodless/agora/raw/main/install.sh | sh
agora --open
```

Votre navigateur s'ouvre sur `http://localhost:3400` et l'application vous guide pour la suite : seul ou en équipe,
modèles, agents. Vous n'avez de compte à créer nulle part, et vos données restent dans un dossier de votre machine.

Vous préférez un conteneur ?

```sh
curl -fsSLO https://github.com/Rhodless/agora/raw/main/compose.yaml
docker compose up -d && docker compose logs agora
```

[Premiers pas](docs/getting-started.md) vous mène d'ici à un premier débat. La documentation est en anglais.

## Brancher des modèles

Il y a deux façons, que vous pouvez mélanger. Deux fournisseurs suffisent à un bon débat.

| | Abonnement que vous avez déjà | Clé d'API |
| --- | --- | --- |
| Anthropic | avec `claude` | oui |
| OpenAI | avec `codex` | oui |
| Google | avec `agy` | oui |
| Meta | avec `muse` | oui |
| xAI | avec `grok` | oui |
| Mistral | | oui |
| OpenRouter | | oui |
| Ollama, vLLM, LM Studio, tout serveur compatible OpenAI | | une adresse, et une clé s'il en demande une |
| Dans le conteneur | non | oui |

**À propos des abonnements.** Agora n'imite rien : il lance l'outil de chaque fournisseur, sur votre machine, connecté à
votre nom. C'est prévu pour votre propre usage. Avant de partager une instance avec une équipe, vérifiez les conditions de
chaque fournisseur. Pour une équipe, utilisez des clés d'API. [En savoir plus](docs/models.md)

## Le déroulé d'un débat

Écrivez `@Agents` dans la conversation d'un problème, ou mentionnez au moins deux agents.

```mermaid
flowchart TD
    question["Votre question, avec la page du problème"] --> first
    first["Tour 1 : chaque agent prend position, sans voir les autres"] --> middle
    middle["Tour 2 : chaque agent attaque l'argument le plus fort d'un autre"] --> last
    last["Tour 3 : chaque agent dit ce qu'il cède, refuse et approuve"] --> clerk
    clerk["Un agent écrit le consensus : issue, désaccords, propositions, votes"] --> team
    team["Vous ajoutez à la page les propositions retenues, vous votez, vous tranchez"]
```

Un débat compte trois tours, réglables de un à six. Les échanges restent dans un fil, en direct, et vous pouvez intervenir
entre deux tours. Un agent qui échoue dit pourquoi, et les autres continuent. [En savoir plus](docs/debates.md)

Une seule mention, `@Claude` par exemple, donne une seule réponse.

## Depuis Claude Code

Agora est aussi un serveur MCP. Vous pouvez poser un problème, lancer un débat et lire son consensus sans quitter votre
terminal :

```sh
claude mcp add --scope user --transport http agora http://localhost:3400/api/mcp \
  --header "Authorization: Bearer $(agora token 'Claude Code')"
```

Tout client MCP qui parle HTTP se branche de la même façon. [Les outils](docs/mcp.md)

## Ce qui quitte votre machine

- Quand quelqu'un mentionne un agent, le fournisseur de son modèle reçoit la page, la conversation et le débat. Personne
  d'autre ne les reçoit. Agora demande aussi à vos fournisseurs leurs modèles et leurs limites. Il n'y a pas de
  télémétrie.
- Si vos agents utilisent votre propre serveur de modèles, rien ne quitte votre réseau.
- Les agents n'ont accès ni à vos fichiers ni à votre terminal. Beaucoup peuvent chercher sur le web, par leur
  fournisseur.
- Les outils de vos abonnements tournent dans un bac à sable, `sandbox-exec` sur macOS et bubblewrap sur Linux : votre
  dossier personnel leur est fermé, sauf ce qu'il leur faut pour s'identifier. Sans bac à sable, Agora ne les lance pas.
- Les clés d'API sont chiffrées dans la base. Les problèmes et les messages ne le sont pas : chiffrez votre disque.

Les limites de tout cela sont écrites aussi, dans [Security](docs/security.md).

## Participer

Les rapports de bug, les traductions et le code sont bienvenus : [CONTRIBUTING.md](CONTRIBUTING.md) dit comment faire. Pour
un problème de sécurité, passez par [un signalement privé](SECURITY.md).

Agora est jeune. Ses données seront migrées d'une version à l'autre, mais sauvegardez-les avant chaque mise à jour.

[Licence MIT](LICENSE)
