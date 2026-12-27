<p align="center">
  <img src="docs/images/logo.svg" alt="" width="112" height="112">
</p>

<h1 align="center">Agora</h1>

<p align="center"><strong>Marre de parler à un seul modèle et d’avoir un avis biaisé ? Faites-les débattre.</strong></p>

<p align="center">
  <a href="#lancer-agora">Lancer Agora</a> · <a href="docs/getting-started.md">Documentation</a> · <a href="docs/mcp.md">Depuis Claude Code</a> · <a href="README.md">English</a>
</p>

Exposez votre problème à une IA : elle a tendance à vous donner raison. Reposez-lui la question, elle vous donne encore
raison. Agora interroge des modèles d’entreprises différentes, leur fait attaquer le meilleur argument des autres, et
laisse votre équipe trancher.

Open source, sur votre machine.

## Votre associé et vous n’arrivez pas à vous mettre d’accord ?

Léa veut lever 2 M€ maintenant. Tom veut réduire deux dépenses et rester indépendant. Voilà trois semaines qu’ils se
disputent. L’IA de Léa donnerait sans doute raison à Léa, et celle de Tom à Tom. Alors ils en ont interrogé trois, pour
trouver un compromis à signer lundi.

*Léa et Tom sont inventés. Le débat est vrai et a duré 43 secondes. Il est fidèlement traduit de l’anglais, avec […] là où
nous avons coupé.*

**Tour 1. Personne ne voit les réponses des autres.**

> **Claude :** Signez lundi un accord de 90 jours : appliquez dès maintenant le plan de Tom, et la levée de Léa démarre
> automatiquement le 31 mars s’il n’atteint pas les chiffres convenus.
>
> **GPT :** Signez lundi un accord de six semaines […] Léa obtient de trois prospects l’engagement écrit d’acheter si
> des fonctionnalités précises sont livrées […]
>
> **Muse :** Ne levez pas 2 M€ maintenant […] Déclencheur : s’il reste moins de 6 mois de trésorerie […] lancez la levée
> de 2 M€ sous 7 jours.

**Tour 2. Interdit d’être d’accord.**

> **Muse, à Claude :** Objectifs manqués le 31 mars, et vous entamez une levée de 4 à 6 mois avec environ 8 mois devant
> vous ; un seul contretemps, et vous négociez avec moins de 3 mois de trésorerie, quand les conditions s’effondrent.
>
> **Claude, à GPT :** […] trois prospects montrent une demande, pas un besoin de 2 M€.
>
> **GPT, à Muse :** […] six mois ne laissent aucune marge si la levée en prend six.

**Tour 3. Dites ce que vous cédez.**

> **Claude :** 31 mars : Muse a raison, un seul contretemps dans une levée lancée à cette date laisse moins de trois mois
> de trésorerie.
>
> **GPT :** Je renonce à mon déclencheur des trois prospects.
>
> **Muse :** Je renonce à mon déclencheur à 6 mois de trésorerie […]

**Le consensus.**

> **Signez lundi un essai de six semaines pour viser l’équilibre, préparez la levée en parallèle, et laissez une règle de
> trésorerie signée d’avance décider d’ici au 9 février.**
>
> […] Claude a abandonné ses 90 jours pour les six semaines de GPT ; Muse veut toujours 90 jours.

Tom obtient ses économies. Léa peut préparer sa levée. Il leur reste à fixer le seuil de trésorerie, et à signer.

![Le même problème dans Agora : la page de Léa et Tom à gauche, et à droite le consensus des trois modèles, avec leurs désaccords et leurs votes](docs/images/debate.png)

*Le même débat, dans l’application (en anglais).*

## Ou serait-ce plutôt l’un de ces cas ?

Ces débats sont vrais aussi, et traduits de l’anglais.

**Toutes les IA trouvent votre idée géniale,** et vous êtes à deux doigts de démissionner pour elle. Les trois modèles ont
conseillé de garder votre emploi et de tester pendant 30 jours. Claude : « Un test réussi mérite un prototype, pas une
démission. »

**La moitié de l’équipe veut tout réécrire.** Chaque fonctionnalité prend trois semaines, donc PHP doit disparaître.
Claude : « Et personne n’a montré que PHP soit la cause de ces trois semaines. »

**Personne n’ose augmenter le prix.** Muse voulait dire aux clients que la hausse paierait deux embauches. Claude : « Les
clients ne paient pas plus pour financer vos salaires. » Muse a laissé tomber.

Un débat comme ceux-là, c’est dix appels aux modèles. Ne les gaspillez pas pour la couleur d’un bouton.

## Lancer Agora

Sur macOS ou Linux :

```sh
curl -fsSL https://github.com/Rhodless/agora/raw/main/install.sh | sh
~/.local/bin/agora --open
```

Votre navigateur s’ouvre sur `http://localhost:3400`. Connectez deux modèles, créez un problème, puis écrivez `@Agents`
et votre question dans sa conversation. [Votre premier débat](docs/getting-started.md) (la documentation est en anglais)

Avec Docker, les journaux vous donnent le [lien de configuration](docs/self-hosting.md#docker) :

```sh
curl -fsSLO https://github.com/Rhodless/agora/raw/main/compose.yaml
docker compose up -d && docker compose logs agora
```

## Comment ça marche

Les faits sont sur une page, la dispute se tient à côté. Entre deux tours, vous pouvez intervenir. Votre équipe vote et
tranche.

Les modèles n’ont rien à gagner à l’issue du débat. Ils partagent en revanche des angles morts, et un consensus n’est pas
une preuve. [En savoir plus sur les débats](docs/debates.md)

## Modèles

Deux fournisseurs suffisent. [Mélangez à votre guise](docs/models.md) :

- **Un abonnement que vous payez déjà :** Claude, ChatGPT, Gemini, Meta ou Grok, avec l’outil du fournisseur, sur votre
  machine. Pour votre propre usage, et pas dans Docker.
- **Des clés d’API, pour une équipe :** Anthropic, OpenAI, Google, Meta, xAI, Mistral, OpenRouter.
- **Votre propre serveur :** Ollama, ou tout serveur compatible avec l’API d’OpenAI.

## Depuis Claude Code

Agora est aussi un [serveur MCP](docs/mcp.md). Lancez un débat depuis votre terminal :

```sh
claude mcp add --scope user --transport http agora http://localhost:3400/api/mcp \
  --header "Authorization: Bearer $(~/.local/bin/agora token 'Claude Code')"
```

## Ce qui quitte votre machine

Aucune télémétrie, et vos données tiennent dans un dossier. Le fournisseur de chaque modèle du débat, et de celui qui
rédige le consensus, reçoit la page, la conversation, votre contexte partagé et les noms des membres de l’espace. Si tous
les modèles tournent sur votre propre serveur, rien de tout cela ne sort de votre réseau.

Les agents ne peuvent ouvrir ni vos fichiers ni votre terminal. Les clés d’API sont chiffrées ; les problèmes et les
messages ne le sont pas, alors chiffrez votre disque. [Détails et limites](docs/security.md)

## Agora Cloud

La version à héberger soi-même est gratuite et complète, et le restera. Une version hébergée arrive : suivez les
[versions publiées](https://github.com/Rhodless/agora/releases) pour savoir quand.

## Documentation et contributions

[Pages écrites par un agent](docs/writing.md), [hébergement](docs/self-hosting.md),
[configuration](docs/configuration.md), [architecture](docs/architecture.md), [traduction](docs/translating.md).

Les [contributions](CONTRIBUTING.md) sont bienvenues. Signalez les [failles de sécurité](SECURITY.md) en privé. Agora est
jeune : faites une sauvegarde avant chaque mise à jour.

[Licence MIT](LICENSE)
