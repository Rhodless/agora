import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Agent } from '../../types.ts';
import { CLIS, reader } from './adapters.ts';
import { sandboxEnv, sandboxProfile } from './sandbox.ts';

/** Échec d'un agent, dit en une phrase affichable telle quelle. */
export class AgentError extends Error {}
/** Arrêt demandé par une personne : ce n'est pas un échec. */
export class Stopped extends Error {}

const MAX_TEXT = 200_000;
const MAX_OUTPUT = 60_000_000;

/** Traduit l'erreur brute d'un CLI. Le détail technique va dans le journal du serveur, jamais à l'écran. */
export function explain(agent: Pick<Agent, 'id' | 'name' | 'model'>, raw: string): string {
  const { name, model } = agent;
  if (/rate.?limit|usage limit|hit your .*limit|limit (reached|exceeded)|quota|too many requests|\b429\b|resource.?exhausted|out of credits|allowance/i.test(raw))
    return `${name} a atteint la limite de son abonnement. Réessayez plus tard ou débattez sans lui.`;
  if (/not (signed|logged) in|\blog ?in\b|sign in|unauthori[sz]ed|\b401\b|authenticat|invalid api key|(token|session).{0,30}(expired|revoked|invalid)|credentials/i.test(raw))
    return `${name} n’est pas connecté sur cette machine. Lancez « ${CLIS[agent.id].login} » dans un terminal, puis réessayez.`;
  if (/model.{0,80}(not exist|not found|not supported|unsupported|not available|unavailable|lack access|invalid|unknown)|(unknown|invalid|unsupported|unrecognized) model|selected model/is.test(raw))
    return model
      ? `${name} refuse le modèle « ${model} ». Choisissez-en un autre dans les réglages des agents.`
      : `Le modèle par défaut de ${name} n’est pas ouvert à ce compte. Choisissez-en un dans les réglages des agents.`;
  if (/overloaded|\b(502|503|529)\b|capacity|temporarily unavailable/i.test(raw)) return `Le service de ${name} est saturé. Réessayez dans quelques minutes.`;
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|network|dns|error sending request|connection (error|failed|refused)|offline/i.test(raw))
    return `${name} n’arrive pas à joindre son service. Vérifiez la connexion de la machine.`;
  return `${name} s’est arrêté sans répondre. Réessayez.`;
}

// Groupes de processus vivants et leur dossier de travail, communs à toutes les copies du module que Next crée par route.
const g = globalThis as unknown as { __agoraGroups?: Map<number, string> };

function signalGroup(pid: number, signal: NodeJS.Signals) {
  try {
    process.kill(-pid, signal);
    return true;
  } catch {
    return false; // Le groupe est déjà parti.
  }
}

const clean = (dir: string) => rmSync(dir, { recursive: true, force: true, maxRetries: 3 });

function groups(): Map<number, string> {
  if (g.__agoraGroups) return g.__agoraGroups;
  const live = (g.__agoraGroups = new Map<number, string>());
  const killAll = () =>
    live.forEach((dir, pid) => {
      signalGroup(pid, 'SIGKILL');
      clean(dir); // Le dossier contient la demande : il ne doit pas rester sur le disque.
    });
  process.once('exit', killAll);
  // Next attend la fin des connexions ouvertes avant de sortir : on n'attend pas `exit` pour couper les agents.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const)
    process.once(signal, () => {
      killAll();
      if (!process.listenerCount(signal)) process.kill(process.pid, signal);
    });
  return live;
}

export interface RunOptions {
  signal?: AbortSignal;
  onText?: (text: string) => void;
}

/** Lance le CLI de l'agent dans son bac à sable et rend sa réponse complète. Rejette avec AgentError ou Stopped. */
export async function runAgent(agent: Agent, ask: { system: string; prompt: string }, { signal, onText }: RunOptions = {}): Promise<string> {
  const cli = CLIS[agent.id];
  if (signal?.aborted) throw new Stopped();
  // Un caractère nul, dans un nom ou une page, empêche de lancer tout programme qui le reçoit en argument.
  ask = { system: ask.system.replaceAll('\0', ''), prompt: ask.prompt.replaceAll('\0', '') };
  if (process.platform !== 'darwin' || !existsSync('/usr/bin/sandbox-exec'))
    throw new AgentError('Les agents ne tournent que sur macOS : leur bac à sable n’existe pas sur cette machine.');
  if (!existsSync(cli.bin)) throw new AgentError(`${agent.name} n’est pas installé sur cette machine.`);

  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'agora-')));
  const cwd = join(dir, 'vide');
  mkdirSync(cwd);
  mkdirSync(join(dir, 'tmp'));
  const promptFile = join(dir, 'demande.txt');
  writeFileSync(promptFile, `${ask.system}\n\n${ask.prompt}`);
  const { args, stdin } = cli.command({ ...ask, model: agent.model, effort: agent.effort, promptFile });

  const child = spawn('/usr/bin/sandbox-exec', ['-p', sandboxProfile(agent.id, dir), cli.bin, ...args], {
    cwd,
    env: sandboxEnv(agent.id, dir),
    detached: true, // Chef de son propre groupe : l'arrêt emporte aussi les processus qu'il a lancés.
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const pid = child.pid;
  if (pid) groups().set(pid, dir);
  // Une fois le groupe retiré du registre, son numéro peut servir à un autre programme : on n'y touche plus.
  const signalLive = (s: NodeJS.Signals) => void (pid && groups().has(pid) && signalGroup(pid, s));
  const kill = () => {
    signalLive('SIGTERM');
    setTimeout(signalLive, 2000, 'SIGKILL').unref();
  };
  child.once('close', () => {
    if (pid) {
      signalGroup(pid, 'SIGKILL'); // Un petit-fils peut survivre à son parent.
      groups().delete(pid);
    }
    clean(dir);
  });

  return new Promise<string>((resolve, reject) => {
    let text = '';
    let output = 0;
    let trace = '';
    let ended = false;

    const finish = (error?: Error) => {
      if (ended) return;
      ended = true;
      clearTimeout(total);
      clearTimeout(idle);
      signal?.removeEventListener('abort', stop);
      // Réponse complète : on laisse au CLI le temps de ranger sa session avant de le couper.
      if (error) kill();
      else setTimeout(kill, 3000).unref();
      if (error) reject(error);
      else if (text.trim()) resolve(text.trim());
      else reject(new AgentError(`${agent.name} n’a rien répondu. Réessayez.`));
    };
    const fail = (raw: string) => {
      if (ended) return;
      console.error(`[agora] ${agent.id} :`, raw.slice(-2000));
      finish(new AgentError(explain(agent, raw)));
    };
    const stop = () => finish(new Stopped());
    signal?.addEventListener('abort', stop, { once: true });

    const total = setTimeout(
      () => finish(new AgentError(`${agent.name} n’a pas fini en ${agent.timeoutS} secondes. Réessayez ou allongez son délai dans les réglages des agents.`)),
      agent.timeoutS * 1000,
    );
    const quiet = () => finish(new AgentError(`${agent.name} ne donne plus signe de vie depuis ${cli.idleS} secondes. Réessayez.`));
    const wait = () => (Number.isFinite(cli.idleS) ? setTimeout(quiet, cli.idleS * 1000) : undefined);
    let idle = wait();

    const input = reader(agent.id, (p) => {
      if (ended) return;
      if (p.text) {
        text += p.text;
        onText?.(p.text);
        if (text.length > MAX_TEXT) return finish(new AgentError(`La réponse de ${agent.name} est trop longue. Demandez plus court.`));
      }
      if (p.note) trace = p.note;
      if (p.error) fail(p.error);
      else if (p.done) finish();
    });
    child.stdout.on('data', (chunk: Buffer) => {
      if (ended) return; // On continue de vider le tuyau pour que le CLI puisse se terminer.
      output += chunk.length;
      if (output > MAX_OUTPUT) return finish(new AgentError(`La réponse de ${agent.name} est trop longue. Demandez plus court.`));
      clearTimeout(idle);
      idle = wait();
      input.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => void (trace = (trace + chunk).slice(-4000)));
    child.stdin.on('error', () => {}); // Le CLI peut mourir avant d'avoir lu la demande.
    child.on('error', (e) => fail(String(e)));
    child.on('close', () => {
      input.end();
      fail(trace || 'sortie sans réponse');
    });
    child.stdin.end(stdin ?? '');
  });
}
