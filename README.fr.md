<p align="center">
  <img src="docs/images/logo.svg" alt="" width="112" height="112">
</p>

<h1 align="center">Agora</h1>

<p align="center"><strong>Marre qu’une IA vous renvoie votre propre avis ? Faites-en débattre trois.</strong></p>

<p align="center">Une application open source qui tourne sur votre machine, avec les abonnements IA que vous payez déjà ou des clés d’API.</p>

<p align="center"><a href="#lancer-agora">Lancer Agora</a>, <a href="https://rhodless.github.io/agora-site/fr.html">voir un débat sur le site</a> ou <a href="README.md">read in English</a></p>

## Vous ne vous entendez plus avec votre associé ?

Léa veut lever 500 000 €, parce qu’un concurrent vient d’en lever trois millions. Tom refuse de perdre le contrôle. Leur
logiciel équipe 60 cabinets d’infirmières et leur laisse 1 500 € par mois. Après trois semaines de dispute, ils posent la
question à trois modèles : Claude, GPT, et Muse, celui de Meta.

**Chacun répond sans voir les autres.**

> **Claude :** Ne levez pas 500 000 € maintenant : restez indépendants et fixez ensemble le signal qui rouvrirait la question.
>
> **GPT :** Restez indépendants.
>
> **Muse :** Restez indépendants et n’embauchez personne tant que vos revenus ne paient pas les salaires.

Tom a gagné ? Pas si vite. Les trois sont d’accord, et un seul aurait suffi pour en arriver là. **Mais chacun s’en prend
maintenant à la réponse d’un autre.**

> **Claude, à GPT :** Neuf cabinets perdus suffisent à effacer cette marge, et GPT ne compte pas les départs.
>
> **Muse, à Claude :** Attendre des départs vous fait réagir quand vos revenus ont déjà baissé.
>
> **GPT, à Muse :** Attendre les recettes peut bloquer une embauche indispensable pour honorer des contrats déjà signés.

**Puis chacun dit ce qu’il abandonne.** Claude ne regarde plus seulement les cabinets qui partent, mais aussi ceux qui refusent
le logiciel à cause du concurrent : « Muse a raison, un départ arrive trop tard. » Muse accepte une embauche, « pour un contrat
signé ». Voici où ils arrivent :

> Restez indépendants pour l’instant et comptez chaque mois les refus et les départs.

Tom garde le contrôle. Léa obtient qu’on compte chaque mois les clients perdus et ceux qui ont dit non. À eux deux de fixer le
nombre qui rouvrira la question.

![La question de Léa et Tom dans Agora : les options avec qui est pour et qui est contre, et à côté les objections, chacune avec la phrase qu’elle attaque](docs/images/debate.fr.png)

*Léa et Tom sont inventés, comme les personnes qui suivent. Les mots des modèles ne le sont pas : ce débat a duré 97 secondes,
et chaque citation est exacte au mot près.*

## Deux autres

**Faut-il démissionner ?** L’application de Nora rapporte 1 260 € par mois. Elle en dépense 2 200, et tout le monde lui dit de se
lancer. Claude aussi. GPT et Muse lui disent de garder son emploi. Après les objections, ces deux-là lui conseillent de redemander
une semaine de quatre jours, à l’essai. Claude n’y croit pas : son patron a déjà refusé. Le débat s’arrête sur ce désaccord, et
c’est Nora qui tranche. [Son histoire est racontée en anglais](README.md)

**Pas un jour de repos à deux.** Le lundi, leur café ne fait que 190 €. Les trois modèles conseillent de fermer. Les patrons
demandent alors à Claude seul : « Et si on ouvrait seulement le matin ? » Oui, si la salariée peut tenir le café sans eux :
« Vous avez votre lundi entier à deux, elle garde ses heures et sa paie sans rien changer à son contrat ».

## Est-ce mieux qu’un seul bon modèle ?

Nous n’en savons rien. D’après [une étude](https://arxiv.org/abs/2305.14325), débattre aide les modèles en maths et sur les
faits. D’après [une autre](https://arxiv.org/abs/2502.08788), plus récente, cela ne fait souvent pas mieux que d’interroger
plusieurs fois le même modèle. Aucune ne porte sur un choix comme celui de Léa et Tom, et nous ne l’avons pas mesuré. Trois
modèles peuvent aussi se tromper ensemble.

Vous pourriez demander à votre modèle habituel de plaider le contraire. Ici, la contradiction vient du modèle d’une autre
entreprise. Il a répondu avant de voir la première réponse, et doit citer la phrase qu’il attaque. Agora vérifie la citation.

D’autres ont eu l’idée avant nous. Dans [LLM Council](https://github.com/karpathy/llm-council), d’Andrej Karpathy, les modèles
classent les réponses des autres sans savoir qui les a écrites, puis l’un d’eux rédige la réponse finale. **Prenez-le si vous
voulez une bonne réponse à lire.** Agora se termine par des options, avec qui est pour, qui est contre et pourquoi, parce que le
choix vous revient.

## Lancer Agora

Sur macOS ou Linux, ou sous Windows dans WSL :

```sh
curl -fsSL https://github.com/Rhodless/agora/raw/main/install.sh | sh
~/.local/bin/agora --open
```

[Le script](install.sh) télécharge un seul programme, vérifie son empreinte et le place dans `~/.local/bin`. Vos questions
restent dans [un dossier](docs/configuration.md#the-data-folder). Pour désinstaller Agora, supprimez les deux.

Ou [dans un conteneur](docs/self-hosting.md#with-docker), construit chez vous la première fois, puis ouvrez
`http://localhost:3400` :

```sh
curl -fsSLO https://github.com/Rhodless/agora/raw/main/compose.yaml
docker compose up -d
```

Connectez ensuite deux modèles ou plus dans les réglages, de préférence d’entreprises rivales :

- **Un abonnement que vous payez déjà** : Claude, ChatGPT, Gemini, Meta ou Grok. Les réglages donnent la commande qui installe
  l’outil de l’entreprise, puis un bouton **Se connecter**. Vous vous connectez sur la page de l’entreprise, et c’est son outil qui
  garde la connexion : Agora ne voit jamais votre mot de passe. Certaines limitent cet usage :
  [lisez d’abord ce que permet la vôtre](docs/models.md#what-the-companies-say) (la documentation est en anglais).
- **Une clé d’API**, qu’Agora garde chiffrée, ou [votre propre serveur](docs/models.md#a-server-of-your-own), avec Ollama par
  exemple.

Sous Linux, ces outils ont aussi besoin de [bubblewrap](docs/models.md#the-plans-you-already-pay-for). Le conteneur contient déjà
le tout.

## Comment se passe un débat

Premières réponses, objections, réponses finales, puis l’un des modèles rédige le résultat : dix appels pour trois modèles, en
une à trois minutes. Ne les gaspillez pas pour la couleur d’un bouton. Ajoutez un élément, et le débat reprend.
[En savoir plus](docs/debates.md)

## Depuis Claude Code

```sh
claude mcp add --scope user --transport http agora http://localhost:3400/api/mcp
```

Demandez-lui ensuite de [faire débattre une question dans Agora](docs/mcp.md).

## Ce qui quitte votre machine

L’entreprise de chaque modèle reçoit la question, ce qui a déjà été dit et décidé à son sujet, et ce que vous avez écrit sur vous
dans les réglages, mais rien de vos autres questions. Agora n’envoie aucune télémétrie. Les modèles ne peuvent pas ouvrir vos
fichiers, mais la plupart peuvent chercher sur le web. S’ils tournent tous sur votre propre serveur, aucune question ne sort de
votre réseau. [Détails et limites](docs/security.md)

## Ce qu’Agora ne fait pas

Agora ne décide pas à votre place, et une réponse n’est pas juste parce qu’elle sort d’un débat. Personne ne vote, et aucune question
n’est privée : ceux qui partagent un Agora y voient tout, avec le nom de qui a demandé et de qui a décidé.

Sur votre ordinateur, il n’y a pas de compte : Agora ne répond qu’à la machine où il tourne. Pour le partager ou y accéder d’ailleurs,
[mettez-le sur un serveur](docs/self-hosting.md#from-anywhere). Chacun se connecte alors avec son compte.

## Documentation

[Configuration](docs/configuration.md), [hébergement](docs/self-hosting.md), [architecture](docs/architecture.md),
[contribuer](CONTRIBUTING.md), [signaler une faille](SECURITY.md).

Agora est jeune : faites une sauvegarde avant chaque mise à jour. [Licence MIT](LICENSE)
