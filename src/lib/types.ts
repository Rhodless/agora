// Contrat partagé entre le serveur et le client. Toute réponse d'API est typée ici.

export const EMAIL_DOMAIN = 'example.com';
export const ADMIN_EMAIL = 'hello@example.com';
export const PASSWORD_MIN = 10;

export const AGENT_IDS = ['claude', 'codex', 'muse', 'gemini'] as const;
export type AgentId = (typeof AGENT_IDS)[number];

/** Identifiant de mention qui convoque tous les agents actifs et ouvre un débat. */
export const ALL_AGENTS = 'agents';

export const PROBLEM_STATUSES = ['ouvert', 'debat', 'a_trancher', 'decide', 'abandonne'] as const;
export type ProblemStatus = (typeof PROBLEM_STATUSES)[number];

export const PRIORITIES = ['urgente', 'haute', 'moyenne', 'basse'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const SOLUTION_STATUSES = ['proposee', 'compromis', 'retenue', 'ecartee'] as const;
export type SolutionStatus = (typeof SOLUTION_STATUSES)[number];

export const VOTE_VALUES = ['valide', 'reserve', 'refuse'] as const;
export type VoteValue = (typeof VOTE_VALUES)[number];

export type Role = 'admin' | 'member';
export type UserStatus = 'invited' | 'active' | 'disabled';
export type ActorKind = 'user' | 'agent' | 'system';

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  status: UserStatus;
  /** Clé de la palette de pastilles : gray | brown | orange | yellow | green | blue | purple | pink | red */
  color: string;
  createdAt: number;
  lastSeenAt: number | null;
}

export interface Agent {
  id: AgentId;
  name: string;
  /** Éditeur et abonnement utilisé, ex. « Anthropic, abonnement Claude ». */
  vendor: string;
  enabled: boolean;
  /** Vide : modèle par défaut du CLI. */
  model: string;
  /** Vide : effort par défaut du CLI. */
  effort: string;
  /** Efforts acceptés par le CLI, pour le menu des réglages. */
  efforts: string[];
  timeoutS: number;
  /** Consigne propre à cet agent, ajoutée au contexte commun. */
  instructions: string;
  lastCheckAt: number | null;
  lastCheckOk: boolean | null;
  lastCheckError: string | null;
}

/** Un modèle que le CLI d'un agent propose, tel que rendu par GET /api/agents/models. */
export interface ModelOption {
  id: string;
  name: string;
  /** Vide si le CLI n'en dit rien. */
  description: string;
  efforts: string[];
  /** Effort appliqué quand on n'en choisit pas, ou null si le CLI ne le dit pas. */
  defaultEffort: string | null;
}

/** Le modèle devient un argument de CLI : jamais de tiret en tête, il serait lu comme une option. */
export const MODEL_ID = /^(?!-)[A-Za-z0-9._:/-]{0,80}$/;

/** Clé personnelle d'un outil externe (Claude Code, Codex) qui passe par le serveur MCP. Le secret n'est montré qu'à la création. */
export interface ApiToken {
  id: string;
  name: string;
  createdAt: number;
  lastUsedAt: number | null;
}

export interface Settings {
  /** Nombre de tours d'un débat avant la synthèse (1 à 6). */
  debateRounds: number;
  /** Agent qui rédige le consensus. */
  synthesizer: AgentId;
  /** Contexte sur l’équipe donné à tous les agents, à chaque appel. */
  context: string;
}

export interface ProblemSummary {
  id: string;
  number: number;
  title: string;
  icon: string;
  status: ProblemStatus;
  priority: Priority;
  tags: string[];
  ownerId: string | null;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  solutionCount: number;
  messageCount: number;
  favorite: boolean;
  unread: boolean;
  /** Un débat ou une réponse d'agent est en cours. */
  busy: boolean;
}

export interface Vote {
  voterKind: 'user' | 'agent';
  voterId: string;
  value: VoteValue;
  comment: string;
  createdAt: number;
}

export interface Solution {
  id: string;
  problemId: string;
  title: string;
  /** Markdown. */
  summary: string;
  pros: string[];
  cons: string[];
  /** Ce sur quoi on a cédé pour que la solution passe. */
  compromise: string;
  status: SolutionStatus;
  authorKind: 'user' | 'agent';
  authorId: string;
  debateId: string | null;
  position: number;
  votes: Vote[];
  createdAt: number;
  updatedAt: number;
}

export interface ProblemDetail extends ProblemSummary {
  /** Document TipTap (JSON) ou null si la page est vide. */
  body: unknown | null;
  bodyVersion: number;
  /** Décision finale, en markdown. */
  decision: string;
  decidedAt: number | null;
  solutions: Solution[];
}

export type MessageStatus = 'pending' | 'streaming' | 'done' | 'error' | 'stopped';
/** text : message ou réponse directe. position : prise de parole d'un agent dans un débat. debate : carte de débat puis consensus. */
export type MessageKind = 'text' | 'position' | 'debate';

export interface Reaction {
  emoji: string;
  userIds: string[];
}

export interface ThreadSummary {
  count: number;
  lastAt: number;
  participants: { kind: ActorKind; id: string }[];
}

export interface Message {
  id: string;
  problemId: string;
  /** Message racine du fil, ou null si le message est dans la conversation principale. */
  threadId: string | null;
  authorKind: ActorKind;
  /** id d'utilisateur, id d'agent, ou 'agents' pour une carte de débat. */
  authorId: string;
  kind: MessageKind;
  status: MessageStatus;
  /** Markdown, avec des mentions `<@id>` (voir lib/mentions.ts). Vide si supprimé. */
  text: string;
  /** Message d'erreur lisible quand status = 'error'. */
  error: string | null;
  /** Tour de débat (1..n) pour kind = 'position'. */
  round: number | null;
  debate: Debate | null;
  /** Message auquel l'agent répond : sert à relancer la réponse. */
  replyTo: string | null;
  reactions: Reaction[];
  thread: ThreadSummary | null;
  createdAt: number;
  editedAt: number | null;
  deleted: boolean;
}

export type DebateStatus = 'running' | 'synthesizing' | 'done' | 'stopped' | 'error';

export interface ProposedSolution {
  title: string;
  summary: string;
  pros: string[];
  cons: string[];
  compromise: string;
  votes: { agent: AgentId; value: VoteValue; comment: string }[];
  /** id de la solution créée sur la page une fois adoptée. */
  adoptedId: string | null;
}

export interface Consensus {
  /** accord : tous d'accord. compromis : accord avec concessions. desaccord : pas de position commune. */
  outcome: 'accord' | 'compromis' | 'desaccord';
  /** La réponse en une phrase. */
  headline: string;
  /** Le consensus rédigé, markdown court. */
  text: string;
  /** Points encore ouverts, un par ligne, avec le nom de l'agent qui tient la position. */
  disagreements: string[];
  solutions: ProposedSolution[];
}

export interface Debate {
  id: string;
  problemId: string;
  messageId: string;
  question: string;
  agents: AgentId[];
  rounds: number;
  /** Tour en cours, à partir de 1. */
  round: number;
  status: DebateStatus;
  synthesizer: AgentId;
  consensus: Consensus | null;
  error: string | null;
  startedBy: string;
  createdAt: number;
}

export type NotificationKind = 'mention' | 'reply' | 'debate' | 'answer' | 'assigned';

export interface Notification {
  id: string;
  kind: NotificationKind;
  problemId: string;
  problemTitle: string;
  problemIcon: string;
  messageId: string | null;
  threadId: string | null;
  actorKind: ActorKind;
  actorId: string;
  preview: string;
  createdAt: number;
  readAt: number | null;
}

export interface SearchResults {
  problems: { id: string; title: string; icon: string; status: ProblemStatus; excerpt: string }[];
  solutions: { id: string; problemId: string; problemTitle: string; title: string; status: SolutionStatus }[];
  messages: {
    id: string;
    problemId: string;
    problemTitle: string;
    threadId: string | null;
    authorKind: ActorKind;
    authorId: string;
    excerpt: string;
    createdAt: number;
  }[];
}

/** Évènements poussés par GET /api/stream. */
export type StreamEvent =
  | { type: 'hello' }
  | { type: 'message'; message: Message }
  /** Texte ajouté à la fin d'un message en cours d'écriture. */
  | { type: 'delta'; id: string; problemId: string; threadId: string | null; text: string }
  | { type: 'message.removed'; id: string; problemId: string; threadId: string | null }
  | { type: 'problems' }
  | { type: 'problem'; id: string }
  | { type: 'notification'; userId: string }
  | { type: 'typing'; problemId: string; threadId: string | null; userId: string }
  | { type: 'users' }
  | { type: 'agents' };
