import { StringDecoder } from 'node:string_decoder';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { AgentId } from '../../types.ts';

export interface Call {
  system: string;
  prompt: string;
  model: string;
  effort: string;
  /** Fichier où le lanceur a écrit la consigne et la demande, pour les CLIs qui lisent un fichier. */
  promptFile: string;
}

/** Ce qu'une ligne de sortie nous apprend. `note` : incident peut-être passager, utile seulement si le CLI meurt ensuite. */
export interface Parsed {
  text?: string;
  done?: boolean;
  error?: string;
  note?: string;
}

interface Cli {
  bin: string;
  /** Commande à taper dans un terminal pour se connecter. */
  login: string;
  /** Silence toléré avant d'arrêter. Seul Claude donne des nouvelles pendant qu'il réfléchit : pour les autres, seul le délai total compte. */
  idleS: number;
  command: (c: Call) => { args: string[]; stdin?: string };
  parse: () => (e: any) => Parsed | undefined;
}

const both = (c: Call) => `${c.system}\n\n${c.prompt}`;
const opt = (flag: string, value: string) => (value ? [flag, value] : []);

/** Recolle les morceaux d'une réponse, avec un paragraphe entre deux prises de parole (avant et après une recherche). */
function speech() {
  let said = false;
  let gap = false;
  return {
    pause: () => void (gap = said),
    say(text: string): Parsed | undefined {
      if (!text) return;
      const out = gap ? `\n\n${text}` : text;
      said = true;
      gap = false;
      return { text: out };
    },
    /** Fin réussie : `full` ne sert que si rien n'est arrivé au fil de l'eau. */
    end: (full: unknown): Parsed => ({ done: true, text: !said && typeof full === 'string' ? full : undefined }),
  };
}

// Tout ce qui, dans Codex, agit sur la machine ou charge des outils tiers. `code_mode_host` reste : la recherche web
// passe par lui, et son JavaScript n'a ni fichiers ni terminal.
const CODEX_OFF = [
  'shell_tool', 'unified_exec', 'shell_snapshot', 'apps', 'plugins', 'remote_plugin', 'tool_suggest', 'hooks', 'multi_agent', 'goals',
  'browser_use', 'browser_use_external', 'browser_use_full_cdp_access', 'in_app_browser', 'computer_use', 'image_generation', 'view_image',
  'skill_mcp_dependency_install', 'workspace_dependencies', 'sleep_tool', 'daemon_auto_start',
];

// Il lui reste la recherche web, qui doit passer sans demander : personne n'est là pour approuver. Vaut pour cet appel seulement.
const GEMINI_SETTINGS = JSON.stringify({
  toolPermission: 'always-proceed',
  allowNonWorkspaceAccess: false,
  permissions: { allow: [], deny: ['read_file(*)', 'write_file(*)', 'command(*)', 'unsandboxed(*)', 'execute_url(*)', 'mcp(*)'] },
});

/** Chez Gemini, l'effort est la fin du nom : `gemini-helium-high` = famille `gemini-helium`, effort `high`. */
export const GEMINI_EFFORTS = ['low', 'medium', 'high', 'xhigh'];
/** Sépare un nom complet en famille et effort ; tout autre nom ressort tel quel. */
export function splitGemini(model: string, effort: string): { model: string; effort: string } {
  const full = /^(gemini-.+)-(low|medium|high|xhigh)$/.exec(model);
  return full ? { model: full[1], effort: full[2] } : { model, effort };
}
function geminiModel(c: Call): string[] {
  const { model, effort } = splitGemini(c.model, c.effort);
  // ponytail: agy ne liste aucun nom `gemini-…` sans effort. S'il en apparaît un, il faudra consulter le catalogue ici.
  return model.startsWith('gemini-') ? ['--model', `${model}-${effort || 'high'}`] : [...opt('--model', model), ...opt('--effort', effort)];
}

export const CLIS: Record<AgentId, Cli> = {
  claude: {
    bin: join(homedir(), '.local/bin/claude'),
    login: 'claude auth login',
    idleS: 180,
    command: (c) => ({
      args: [
        '-p', '--output-format', 'stream-json', '--include-partial-messages', '--verbose',
        '--tools', 'WebSearch', '--allowedTools', 'WebSearch', '--strict-mcp-config', '--setting-sources', '',
        '--disable-slash-commands', '--no-session-persistence', ...opt('--model', c.model), ...opt('--effort', c.effort),
        '--system-prompt', c.system,
      ],
      stdin: c.prompt,
    }),
    parse: () => {
      const s = speech();
      return (e) => {
        if (e.type === 'stream_event' && !e.parent_tool_use_id) {
          if (e.event?.type === 'message_start') s.pause();
          if (e.event?.type === 'content_block_delta' && e.event.delta?.type === 'text_delta') return s.say(e.event.delta.text);
        }
        if (e.type === 'result') return e.is_error ? { error: String(e.result || e.errors?.join(' ') || e.subtype) } : s.end(e.result);
      };
    },
  },
  codex: {
    bin: '/opt/homebrew/bin/codex',
    login: 'codex login',
    idleS: Infinity,
    command: (c) => ({
      args: [
        'exec', '--json', '--skip-git-repo-check', '-s', 'read-only', '--ephemeral', '--ignore-user-config', '--ignore-rules',
        '-c', 'approval_policy="never"', '-c', 'web_search="live"', '-c', 'agents.enabled=false', ...(c.effort ? ['-c', `model_reasoning_effort=${JSON.stringify(c.effort)}`] : []),
        ...CODEX_OFF.flatMap((f) => ['--disable', f]), ...opt('-m', c.model), '-',
      ],
      stdin: both(c),
    }),
    parse: () => {
      const s = speech();
      let aside = '';
      return (e) => {
        if (e.type === 'item.completed' && e.item?.type === 'agent_message') {
          // « Je vais regarder… » : un aparté, pas la réponse. Il ne sert que si rien d'autre ne vient.
          if (e.item.phase === 'commentary') return void (aside = e.item.text);
          s.pause();
          return s.say(e.item.text);
        }
        if (e.type === 'turn.completed') return s.end(aside);
        if (e.type === 'turn.failed') return { error: String(e.error?.message ?? 'turn.failed') };
        if (e.type === 'error') return { note: String(e.message) };
      };
    },
  },
  muse: {
    bin: join(homedir(), '.local/bin/muse'),
    login: 'muse login',
    idleS: Infinity,
    command: (c) => ({
      args: [
        'exec', '--json', '--disable-shell', '--disable-write', '--no-foreign-personal-context', '--no-session-log',
        ...opt('--model', c.model), ...opt('--reasoning-effort', c.effort), '--prompt-file', c.promptFile,
      ],
    }),
    parse: () => {
      const s = speech();
      return ({ payload_type: type, payload: p }) => {
        if (type === 'tool.result') s.pause();
        if (type === 'run.output.delta') return s.say(p.text);
        if (type === 'run.terminal.completed') return s.end(p.text);
        if (type?.startsWith('run.terminal.')) return { error: String(p?.reason ?? type) };
      };
    },
  },
  gemini: {
    bin: join(homedir(), '.local/bin/agy'),
    login: 'agy login',
    idleS: Infinity,
    command: (c) => ({
      args: [
        '--output-format', 'stream-json', '--no-server', '--sandbox', '--mode', 'plan', '--disable-slash-commands', '--settings', GEMINI_SETTINGS,
        ...geminiModel(c), '-p', both(c),
      ],
    }),
    parse: () => {
      const s = speech();
      let step = -1;
      return (e) => {
        const u = e.step_update;
        if (e.event === 'step_update' && u?.step_type === 'agent_response' && u.text_delta) {
          if (u.step_index !== step) s.pause();
          step = u.step_index;
          return s.say(u.text_delta);
        }
        if (e.event === 'result') return e.result?.status === 'SUCCESS' ? s.end(e.result.response) : { error: String(e.result?.error ?? e.result?.response ?? e.result?.status) };
      };
    },
  },
};

const MAX_LINE = 8_000_000;

/** Découpe la sortie en lignes JSON, même quand une ligne ou un caractère arrive en deux morceaux. */
export function reader(id: AgentId, on: (p: Parsed) => void) {
  const parse = CLIS[id].parse();
  const decoder = new StringDecoder('utf8');
  let rest = '';
  const read = (line: string) => {
    if (!line.startsWith('{')) return;
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      return;
    }
    const p = parse(event);
    if (p) on(p);
  };
  return {
    push(chunk: Buffer) {
      const lines = (rest + decoder.write(chunk)).split('\n');
      rest = lines.pop()!;
      if (rest.length > MAX_LINE) rest = '';
      lines.forEach(read);
    },
    end: () => read(rest + decoder.end()),
  };
}
