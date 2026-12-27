// Choix court plutôt que tout Unicode : ce qu'on met sur un problème de travail. Chaque entrée : emoji puis mots-clés sans accent.
const RAW: [string, string][] = [
  ['Travail', '📄 document page texte|📝 note redaction ecrire|📋 liste presse-papiers|📌 epingle important|📎 trombone piece jointe|📁 dossier fichier|🗂️ classement dossiers|🗓️ calendrier date|⏰ reveil delai urgence|⏳ sablier attente temps|📥 reception entree|📤 envoi sortie|✉️ mail lettre courrier|📞 telephone appel|💬 message conversation|📣 annonce megaphone communication|🧾 facture recu|🖊️ stylo signature|📚 livres bibliotheque documentation|📖 livre lecture guide'],
  ['Droit et décision', '⚖️ balance justice droit loi|🏛️ institution tribunal etat|📜 parchemin contrat texte loi|🔏 confidentiel signature scelle|🔒 cadenas securite ferme|🔑 cle acces|🛡️ bouclier protection defense|♟️ echecs pion strategie|🎯 cible objectif but|🧭 boussole direction cap|🤝 accord poignee main partenariat|🗳️ vote urne decision|✅ valide fait oui|❌ refuse non croix|⚠️ attention risque danger|🚫 interdit blocage|❓ question doute|❗ exclamation urgent|💡 idee ampoule solution|🔍 recherche loupe analyse'],
  ['Produit et technique', '💻 ordinateur code developpement|🖥️ ecran bureau|📱 mobile telephone application|⌨️ clavier saisie|🤖 robot agent ia|🧠 cerveau intelligence reflexion|⚙️ reglages engrenage systeme|🔧 cle outil reparation|🛠️ outils construction maintenance|🐛 bug insecte erreur|🧪 test experience laboratoire|🧩 puzzle integration module|🔌 prise branchement api|🔗 lien chaine url|💾 sauvegarde disquette donnees|🗄️ archive base donnees serveur|☁️ nuage cloud hebergement|📡 reseau antenne signal|🚀 lancement fusee deploiement|🏗️ chantier architecture'],
  ['Argent et croissance', '💶 euro billet argent prix|💰 argent sac budget|💳 carte paiement abonnement|🏦 banque finance|📈 hausse croissance courbe|📉 baisse chute courbe|📊 graphique statistiques chiffres|🧮 calcul boulier compte|🏷️ etiquette prix tarif|🛒 panier achat vente|📦 colis livraison offre|💼 mallette affaires client|🏢 entreprise bureau immeuble|🌍 monde europe international|🇫🇷 france drapeau|🇪🇺 europe drapeau union|🏆 trophee victoire concurrence|🥇 medaille premier|💎 diamant valeur qualite|🎁 cadeau offre'],
  ['Personnes', '👤 personne profil utilisateur|👥 equipe groupe personnes|🧑‍⚖️ juge avocat juriste|🧑‍💼 cadre direction client|🧑‍💻 developpeur technique|🧑‍🎨 designer graphiste|🧑‍🏫 formation professeur|🙋 volontaire question main|👋 bonjour accueil salut|👍 pouce accord oui|👎 pouce desaccord non|👏 bravo applaudissements|🙏 merci demande|💪 force effort|👀 yeux regarder suivre|😀 sourire content|🤔 reflexion doute|😬 gene malaise|😡 colere probleme|🥳 fete celebration'],
  ['Repères', '⭐ etoile favori|🔥 feu urgent chaud|⚡ eclair rapide vitesse|✨ nouveau etincelles|🚨 alerte sirene incident|🚩 drapeau signal alerte|🏁 arrivee fin drapeau|🚧 travaux en cours chantier|🔴 rouge rond|🟠 orange rond|🟡 jaune rond|🟢 vert rond|🔵 bleu rond|🟣 violet rond|⚫ noir rond|⚪ blanc rond|🔔 cloche notification rappel|🔄 cycle recommencer synchronisation|♻️ recyclage reutiliser|🎨 palette design couleur'],
  ['Nature et objets', '🌱 pousse debut graine|🌳 arbre nature|🍀 trefle chance|🌊 vague mer|☀️ soleil ete|🌙 lune nuit|❄️ neige froid gel|⛰️ montagne defi|🦊 renard ruse|🦁 lion courage|🐢 tortue lent|🐘 elephant memoire|🦉 hibou sagesse|☕ cafe pause|🍕 pizza repas|🎵 musique note|🎬 cinema video film|📷 photo appareil image|✈️ avion voyage|🏠 maison accueil'],
];

export interface Emoji {
  char: string;
  words: string;
}
export const EMOJIS: { group: string; items: Emoji[] }[] = RAW.map(([group, list]) => ({
  group,
  items: list.split('|').map((e) => {
    const i = e.indexOf(' ');
    return { char: e.slice(0, i), words: e.slice(i + 1) };
  }),
}));
