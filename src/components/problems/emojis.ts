// Choix court plutôt que tout Unicode : ce qu'on met sur un problème de travail. Chaque entrée : emoji, puis mots-clés dont le premier sert d'infobulle.
const RAW: [string, string][] = [
  ['Travail', '📄 document page texte|📝 note rédaction écrire|📋 liste presse-papiers|📌 épingle important|📎 trombone pièce jointe|📁 dossier fichier|🗂️ classement dossiers|🗓️ calendrier date|⏰ réveil délai urgence|⏳ sablier attente temps|📥 réception entrée|📤 envoi sortie|✉️ mail lettre courrier|📞 téléphone appel|💬 message conversation|📣 annonce mégaphone communication|🧾 facture reçu|🖊️ stylo signature|📚 livres bibliothèque documentation|📖 livre lecture guide'],
  ['Droit et décision', '⚖️ balance justice droit loi|🏛️ institution tribunal état|📜 parchemin contrat texte loi|🔏 confidentiel signature scellé|🔒 cadenas sécurité fermé|🔑 clé accès|🛡️ bouclier protection défense|♟️ échecs pion stratégie|🎯 cible objectif but|🧭 boussole direction cap|🤝 accord poignée main partenariat|🗳️ vote urne décision|✅ validé fait oui|❌ refusé non croix|⚠️ attention risque danger|🚫 interdit blocage|❓ question doute|❗ exclamation urgent|💡 idée ampoule solution|🔍 recherche loupe analyse'],
  ['Produit et technique', '💻 ordinateur code développement|🖥️ écran bureau|📱 mobile téléphone application|⌨️ clavier saisie|🤖 robot agent ia|🧠 cerveau intelligence réflexion|⚙️ réglages engrenage système|🔧 clé outil réparation|🛠️ outils construction maintenance|🐛 bug insecte erreur|🧪 test expérience laboratoire|🧩 puzzle intégration module|🔌 prise branchement api|🔗 lien chaîne url|💾 sauvegarde disquette données|🗄️ archive base données serveur|☁️ nuage cloud hébergement|📡 réseau antenne signal|🚀 lancement fusée déploiement|🏗️ chantier architecture'],
  ['Argent et croissance', '💶 euro billet argent prix|💰 argent sac budget|💳 carte paiement abonnement|🏦 banque finance|📈 hausse croissance courbe|📉 baisse chute courbe|📊 graphique statistiques chiffres|🧮 calcul boulier compte|🏷️ étiquette prix tarif|🛒 panier achat vente|📦 colis livraison offre|💼 mallette affaires client|🏢 entreprise bureau immeuble|🌍 monde europe international|🇫🇷 france drapeau|🇪🇺 europe drapeau union|🏆 trophée victoire concurrence|🥇 médaille premier|💎 diamant valeur qualité|🎁 cadeau offre'],
  ['Personnes', '👤 personne profil utilisateur|👥 équipe groupe personnes|🧑‍⚖️ juge avocat juriste|🧑‍💼 cadre direction client|🧑‍💻 développeur technique|🧑‍🎨 designer graphiste|🧑‍🏫 formation professeur|🙋 volontaire question main|👋 bonjour accueil salut|👍 pouce accord oui|👎 pouce désaccord non|👏 bravo applaudissements|🙏 merci demande|💪 force effort|👀 yeux regarder suivre|😀 sourire content|🤔 réflexion doute|😬 gêne malaise|😡 colère problème|🥳 fête célébration'],
  ['Repères', '⭐ étoile favori|🔥 feu urgent chaud|⚡ éclair rapide vitesse|✨ nouveau étincelles|🚨 alerte sirène incident|🚩 drapeau signal alerte|🏁 arrivée fin drapeau|🚧 travaux en cours chantier|🔴 rouge rond|🟠 orange rond|🟡 jaune rond|🟢 vert rond|🔵 bleu rond|🟣 violet rond|⚫ noir rond|⚪ blanc rond|🔔 cloche notification rappel|🔄 cycle recommencer synchronisation|♻️ recyclage réutiliser|🎨 palette design couleur'],
  ['Nature et objets', '🌱 pousse début graine|🌳 arbre nature|🍀 trèfle chance|🌊 vague mer|☀️ soleil été|🌙 lune nuit|❄️ neige froid gel|⛰️ montagne défi|🦊 renard ruse|🦁 lion courage|🐢 tortue lent|🐘 éléphant mémoire|🦉 hibou sagesse|☕ café pause|🍕 pizza repas|🎵 musique note|🎬 cinéma vidéo film|📷 photo appareil image|✈️ avion voyage|🏠 maison accueil'],
];

export interface Emoji {
  char: string;
  words: string;
}
export interface EmojiGroup {
  group: string;
  items: Emoji[];
  /** Rappel d'emojis présents dans d'autres groupes : masqué pendant une recherche. */
  shortcut?: boolean;
}
export const EMOJIS: EmojiGroup[] = RAW.map(([group, list]) => ({
  group,
  items: list.split('|').map((e) => {
    const i = e.indexOf(' ');
    return { char: e.slice(0, i), words: e.slice(i + 1) };
  }),
}));
