import { mkdirSync, mkdtempSync, realpathSync, symlinkSync } from 'node:fs';
import { homedir, tmpdir, userInfo } from 'node:os';
import { basename, dirname, join } from 'node:path';
import type { AgentId } from '../../types.ts';
import { dbFile } from '../db.ts';

// Chaque CLI tourne sous `sandbox-exec`. Tout le dossier personnel est illisible sauf ce que CE CLI exige pour
// s'identifier ; aucune écriture hors de ces mêmes endroits et de son dossier de travail ; aucun autre programme lancé,
// aucune autre application pilotée, aucun service local joint.

const HOME = homedir();
const home = (...paths: string[]) => paths.map((p) => join(HOME, p));

interface Access {
  /** Débuts de chemins lisibles : `.claude.json` couvre aussi ses fichiers temporaires et son verrou. */
  read: string[];
  /** Débuts de chemins lisibles et modifiables : session, cache, renouvellement du jeton. */
  write: string[];
  /** Exceptions aux deux listes : ce que le CLI garde d'autres conversations, et les consignes personnelles. */
  hide: string[];
  /** Programmes qu'il a le droit de lancer. */
  exec: string[];
}

// macOS modifie le fichier du trousseau depuis le processus lui-même. Sans écriture, un jeton renouvelé serait perdu
// et la personne déconnectée de son CLI.
const KEYCHAIN = home('Library/Keychains/login.keychain-db', 'Library/Keychains/.fl');

const ACCESS: Record<AgentId, Access> = {
  claude: {
    read: home('.local/bin/claude', '.local/share/claude/versions'),
    write: [...KEYCHAIN, ...home('.claude.json', '.claude.lock', '.claude/.credentials', '.claude/policy-limits.json', '.claude/remote-settings.json')],
    hide: [],
    exec: [...home('.local/share/claude/versions'), '/usr/bin/security'],
  },
  codex: {
    read: [],
    write: home('.codex'),
    hide: home(
      '.codex/sessions', '.codex/history.jsonl', '.codex/memories', '.codex/attachments', '.codex/generated_images', '.codex/transcription-history',
      '.codex/dictation-history', '.codex/config.toml', '.codex/hooks.json', '.codex/skills', '.codex/plugins', '.codex/browser', '.codex/computer-use',
      '.codex/session_index', '.codex/.codex-global-state', '.codex/..codex-global-state', '.codex/shell_snapshots', '.codex/visualizations',
      // Ses bases vont dans le dossier jetable (CODEX_SQLITE_HOME) : celles-ci gardent les conversations de la personne.
      '.codex/sqlite', ...['thread_history', 'logs', 'state', 'memories', 'goals', 'queue', 'turn_metadata'].map((db) => `.codex/${db}_`),
    ),
    exec: ['/opt/homebrew/Caskroom/codex'],
  },
  muse: {
    read: home('.local/bin/muse', '.local/bin/.muse-'),
    write: [...KEYCHAIN, ...home('.config/muse', '.local/share/muse', 'Library/Application Support/muse')],
    hide: home('.local/share/muse/sessions', '.local/share/muse/tui-history', '.local/share/muse/session-index', '.local/share/muse/local-tracing', 'Library/Application Support/muse/session-name-authority'),
    exec: [...home('.local/bin/muse'), '/bin/bash', '/usr/bin/env', '/usr/bin/readlink'],
  },
  gemini: {
    read: home('.local/bin/agy', 'Library/Application Support/Antigravity/credential-user-scope'),
    // Rien de `~/.gemini` : ses réglages ouvrent tout le disque, et les conversations personnelles y sont. Voir `sandboxHome`.
    write: KEYCHAIN,
    hide: [],
    exec: [...home('.local/bin/agy'), '/usr/bin/security'],
  },
};

const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};
const rule = (kind: 'subpath' | 'prefix' | 'literal', paths: string[]) => paths.map((p) => `(${kind} ${JSON.stringify(p)})`).join(' ');

/** Dossier jetable d'un appel, chemin réel : `vide` pour y lancer le CLI, `tmp` pour ses fichiers temporaires. */
export function workdir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'agora-')));
  for (const name of ['vide', 'tmp']) mkdirSync(join(/* turbopackIgnore: true */ dir, name));
  return dir;
}

/**
 * Profil sandbox-exec. `dir` : dossier de travail jetable, chemin réel. La dernière règle qui correspond l'emporte,
 * à opération égale : une règle sur `file-read-data` prime toujours sur une règle `file-read*`.
 */
export function sandboxProfile(id: AgentId, dir: string): string {
  const { read, write, hide, exec } = ACCESS[id];
  const file = dbFile();
  const db = join(/* turbopackIgnore: true */ real(dirname(file)), basename(file));
  // Renommer le dossier qui contient un chemin caché ferait sortir celui-ci de la règle : ces dossiers ne bougent pas.
  const pinned = [...new Set(hide.map((p) => dirname(p)))];
  return `(version 1)
(allow default)
(deny file-read-data ${rule('subpath', ['/Users', '/Volumes', '/private/tmp', '/private/var/folders', '/private/var/root', '/opt/homebrew/var', '/usr/local/var'])})
(deny file-write*)
(allow file-read-data ${rule('subpath', [dir])} ${rule('literal', home('.CFUserTextEncoding', '.config'))} ${rule('prefix', [...read, ...write])})
(allow file-write* ${rule('subpath', [dir])} ${rule('prefix', write)} ${rule('literal', ['/dev/null', '/dev/tty', '/dev/dtracehelper'])})
(deny file-read-data file-write* ${rule('subpath', [real(process.cwd())])} ${rule('prefix', [db, ...hide])})
${pinned.length ? `(deny file-write-unlink ${rule('literal', pinned)})` : ''}
(deny process-exec*)
(allow process-exec* ${rule('prefix', exec)})
(deny signal)
(allow signal (target same-sandbox))
(deny mach-lookup (global-name "com.apple.pasteboard.1"))
(deny appleevent-send)
(deny lsopen)
(deny network-outbound (remote unix-socket) (remote ip "localhost:*"))
(allow network-outbound (literal "/private/var/run/mDNSResponder"))
`;
}

/**
 * Dossier personnel donné au CLI. Gemini en reçoit un jetable, où seul le trousseau est relié : il n'y trouve ni les
 * réglages ni les conversations de la personne, et la conversation que l'appel crée part avec le dossier de travail.
 */
function sandboxHome(id: AgentId, dir: string): string {
  if (id !== 'gemini') return HOME;
  const own = join(dir, 'maison');
  mkdirSync(own);
  symlinkSync(join(HOME, 'Library'), join(own, 'Library'));
  return own;
}

/** Environnement minimal : ni clés d'API, ni variables du serveur, ni PATH hérité. */
export function sandboxEnv(id: AgentId, dir: string): NodeJS.ProcessEnv {
  const { username } = userInfo();
  return {
    HOME: sandboxHome(id, dir),
    USER: username,
    LOGNAME: username,
    LANG: 'fr_FR.UTF-8',
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
    TMPDIR: join(dir, 'tmp'),
    // Sans quoi Claude Code écrit dans /tmp/claude-<uid>, partagé avec les autres sessions de la machine.
    CLAUDE_CODE_TMPDIR: join(dir, 'tmp'),
    CODEX_SQLITE_HOME: join(dir, 'tmp'),
    TERM: 'dumb',
    NO_COLOR: '1',
    // Les mises à jour automatiques écriraient hors du bac à sable.
    DISABLE_AUTOUPDATER: '1',
    MUSE_NO_AUTO_UPDATE: '1',
  } as Record<string, string> as NodeJS.ProcessEnv;
}
