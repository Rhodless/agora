<p align="center">
  <img src="docs/images/logo.svg" alt="" width="112" height="112">
</p>

<h1 align="center">Agora</h1>

<p align="center"><strong>Marre qu’une IA vous renvoie votre propre avis ? Faites-en débattre trois.</strong></p>

<p align="center"><a href="#lancer-agora">Lancer Agora</a> ou <a href="README.md">read in English</a></p>

## Vous ne vous entendez plus avec votre associé ?

Léa veut lever 500 000 €, parce qu’un concurrent vient d’en lever trois millions. Tom refuse de perdre le contrôle. Leur
logiciel équipe 60 cabinets d’infirmières et leur laisse 1 500 € par mois. Après trois semaines de dispute, ils interrogent
trois modèles : Claude, GPT, et Muse, celui de Meta.

**Chacun répond sans voir les autres.**

> **Claude :** Ne levez pas 500 000 € maintenant : restez indépendants et fixez ensemble le signal qui rouvrirait la question.
>
> **GPT :** Restez indépendants.
>
> **Muse :** Restez indépendants et n’embauchez personne tant que vos revenus ne paient pas les salaires.

Tom a gagné ? Pas si vite. **Chacun s’en prend maintenant à la réponse d’un autre.**

> **Claude, à GPT :** Neuf cabinets perdus suffisent à effacer cette marge, et GPT ne compte pas les départs.
>
> **Muse, à Claude :** Attendre des départs vous fait réagir quand vos revenus ont déjà baissé.
>
> **GPT, à Muse :** Attendre les recettes peut bloquer une embauche indispensable pour honorer des contrats déjà signés.

**Puis chacun dit ce qu’il abandonne.** Claude ne compte plus seulement les départs : « Muse a raison, un départ arrive trop
tard. » Muse accepte une embauche, « pour un contrat signé ». Voici où ils arrivent :

> Restez indépendants pour l’instant et comptez chaque mois les refus et les départs.

Tom garde le contrôle. Léa obtient qu’on surveille le concurrent. Il leur reste à fixer ensemble le nombre qui rouvrira la
question.

![La question de Léa et Tom dans Agora : la réponse, les options avec qui est pour et qui est contre, et le débat à côté](docs/images/debate.fr.png)

*Léa et Tom sont inventés, comme les personnes qui suivent. Les mots des modèles ne le sont pas : ce débat a duré 97 secondes,
et chaque citation est exacte au mot près.*

## Deux autres

**Pas un jour de repos à deux.** Le lundi, leur café ne fait que 190 €. Les trois modèles conseillent de fermer. Les patrons
demandent alors à Claude seul : « Et si on ouvrait seulement le matin ? » Oui, si la salariée peut tenir le café sans eux :
« Vous avez votre lundi entier à deux, elle garde ses heures et sa paie sans rien changer à son contrat ».

**La moitié de l’équipe veut réécrire l’application PHP.** Les trois modèles ont dit non d’emblée, et un seul aurait suffi pour
cela. Mais Claude accusait le code sans preuve, et Muse le lui a fait reconnaître. Avant tout, il faut donc chercher où sont
passées les trois semaines de la dernière fonctionnalité. [Lire en anglais](README.md#two-more)

## Est-ce mieux qu’un seul bon modèle ?

Personne ne l’a montré, et nous non plus. Trois modèles peuvent se tromper ensemble. Ce que vous y gagnez, c’est de savoir ce
qu’on peut opposer à chaque réponse, avant d’agir.

<!-- measure -->

D’autres ont eu l’idée avant nous. Dans [LLM Council](https://github.com/karpathy/llm-council), d’Andrej Karpathy, les modèles
classent les réponses des autres sans savoir qui les a écrites, puis l’un d’eux rédige la réponse finale. **Prenez-le si vous
voulez une bonne réponse à lire.** Agora sert à faire un choix qui vous revient, et ne mélange donc pas les réponses. Pour
objecter, un modèle doit citer la phrase qu’il attaque, et Agora vérifie la citation. Chacun dit ce qu’il abandonne, et celui
qui rédige le résultat ne peut rien y changer. Vous choisissez entre des options, en sachant qui est pour, qui est contre et
pourquoi.

## Lancer Agora

Sur macOS ou Linux, ou sous Windows dans WSL :

```sh
curl -fsSL https://github.com/Rhodless/agora/raw/main/install.sh | sh
~/.local/bin/agora --open
```

Ou dans un conteneur, puis ouvrez `http://localhost:3400`. Sur ARM, [construisez d’abord l’image](docs/self-hosting.md#with-docker) :

```sh
curl -fsSLO https://github.com/Rhodless/agora/raw/main/compose.yaml
docker compose up -d
```

Deux modèles suffisent, de préférence d’entreprises rivales. Cliquez sur **Se connecter** dans les réglages pour vous servir des
abonnements que vous payez déjà : Claude, ChatGPT, Gemini, Meta ou Grok. Tout se passe sur la page du fournisseur, et Agora ne
voit jamais votre mot de passe. Les clés d’API fonctionnent aussi, tout comme votre propre serveur, avec Ollama par exemple.
[Toutes les possibilités](docs/models.md) (la documentation est en anglais)

## Comment se passe un débat

Premières réponses, objections, réponses finales, puis l’un des modèles rédige le résultat : dix appels pour trois modèles, en
une à trois minutes. Ne les gaspillez pas pour la couleur d’un bouton. Ajoutez un fait, et ils recommencent.
[En savoir plus](docs/debates.md)

## Depuis Claude Code

```sh
claude mcp add --scope user --transport http agora http://localhost:3400/api/mcp
```

Demandez-lui ensuite de [faire débattre une question dans Agora](docs/mcp.md).

## Ce qui quitte votre machine

L’entreprise de chaque modèle reçoit la question, son contexte, ce qui a déjà été dit et décidé à son sujet, et ce que vous avez
écrit sur vous dans les réglages, mais rien de vos autres questions. Agora n’envoie aucune télémétrie. Les modèles ne peuvent
pas ouvrir vos fichiers, mais la plupart peuvent chercher sur le web. S’ils tournent tous sur votre propre serveur, rien ne
sort de votre réseau. [Détails et limites](docs/security.md)

## Ce qu’Agora ne fait pas

Agora ne décide pas à votre place, et un débat ne rend pas une réponse juste. Il sert à une seule personne : pas de comptes, pas
d’équipe, pas de votes. Il ne compte pas ce que coûte un débat : votre fournisseur s’en charge.

## Si vous l’installez sur un serveur

Agora n’a pas de mot de passe. Quiconque y accède lit vos questions et se sert de vos abonnements : il ne répond donc qu’à la
machine où il tourne. Pour l’ouvrir depuis ailleurs, mettez devant un verrou qui vérifie qui entre : Cloudflare Access, un VPN
ou un proxy avec connexion. Rien d’autre ne doit atteindre son port. [Donnez ensuite son nom à Agora](docs/self-hosting.md) :

```sh
agora --host-name agora.example.com
```

## Documentation

[Configuration](docs/configuration.md), [hébergement](docs/self-hosting.md), [architecture](docs/architecture.md),
[contribuer](CONTRIBUTING.md), [signaler une faille](SECURITY.md).

Agora est jeune : faites une sauvegarde avant chaque mise à jour. [Licence MIT](LICENSE)
