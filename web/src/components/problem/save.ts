import type { BodyUpdate } from '../../lib/types.ts';
import { merge, same } from './edits.ts';

/** `refused`: the server will not take this text as it is, `why` says it. `failed`: it will be sent again. */
export type SaveState = 'saved' | 'saving' | 'failed' | 'refused' | 'conflict';

interface Page {
  body: unknown;
  bodyVersion: number;
}

/** What the server has not confirmed yet: it survives a conflict, an outage or a closed tab. */
export interface Draft {
  body: unknown;
  version: number;
  /** The page this text started from: without it, nothing can be merged. */
  base?: unknown;
  /** Texts sent without an answer: finding one on the server is not somebody else's change. */
  sent?: unknown[];
}

export interface Ports {
  /** The text on screen. `null` before the editor is there. */
  read: () => Omit<BodyUpdate, 'bodyVersion'> | null;
  /** Puts a text on screen, without counting it as an edit. */
  show: (body: unknown) => void;
  /** Sends the text and gives its new version. Rejects with the `status` of the answer, 0 without an answer. */
  put: (v: BodyUpdate) => Promise<number>;
  latest: () => Promise<Page>;
  store: { keep: (d: Draft) => void; forget: () => void };
  onState: (s: SaveState, why?: string) => void;
}

/** Saves the text of a page as it is typed, and never loses it. No editor and no React here: save.test.ts plays each case. */
export function createSaver(page: Page, draft: Draft | null, io: Ports) {
  // Those of the text on screen, never those of the cache.
  let version = draft?.version ?? page.bodyVersion;
  let base = draft ? draft.base : page.body;
  let sent = draft?.sent ?? [];
  let seen = page;
  let dirty = !!draft;
  let conflict = false;
  let gone = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | null = null;

  const stash = () => {
    const now = dirty ? io.read() : null;
    if (now) io.store.keep({ body: now.body, version, base, sent });
  };
  const startFrom = (p: Page) => {
    version = p.bodyVersion;
    base = p.body;
    sent = [];
  };
  const done = () => {
    dirty = false;
    io.store.forget();
    io.onState('saved');
  };
  const later = (ms: number) => {
    clearTimeout(timer);
    if (!gone) timer = setTimeout(flush, ms);
  };
  /** Takes the server's version, even under a resting cursor, unless some text is waiting to be saved. */
  const settle = () => {
    if (gone || dirty || running || conflict || seen.bodyVersion <= version) return;
    startFrom(seen);
    io.show(seen.body);
  };

  const send = async (): Promise<void> => {
    const now = io.read()!;
    dirty = false;
    // The last ones are enough: the text is sent again every 5 s during an outage.
    sent = [...sent.filter((body) => !same(body, now.body)), now.body].slice(-5);
    try {
      startFrom({ body: now.body, bodyVersion: await io.put({ ...now, bodyVersion: version }) });
      if (!dirty) done();
    } catch (e) {
      const { status = 0, message } = e as { status?: number; message?: string };
      dirty = true;
      if (status === 409) return reconcile();
      const refused = status >= 400 && status < 500;
      stash();
      io.onState(refused ? 'refused' : 'failed', refused ? message : undefined);
      // Sending a refused text again changes nothing: the next edit will.
      if (!refused) later(5000);
    }
  };

  /** The server has another version: ours, whose answer was lost, or someone else's. */
  const reconcile = async (): Promise<void> => {
    stash();
    const theirs = await io.latest().catch(() => null);
    if (!theirs) {
      io.onState('failed');
      return later(5000);
    }
    const mine = io.read()!.body;
    const ours = sent.some((body) => same(body, theirs.body));
    if (same(theirs.body, mine)) {
      startFrom(theirs);
      return done();
    }
    if (!ours) {
      // The page was left: the draft keeps the text, and the merge waits for the next visit.
      if (gone) return;
      const merged = base === undefined ? null : merge(base, theirs.body, mine);
      if (!merged) {
        conflict = true;
        return io.onState('conflict');
      }
      io.show(merged.body);
    }
    startFrom(theirs);
    return send();
  };

  /** Sends at once what is waiting. */
  const flush = async (): Promise<void> => {
    clearTimeout(timer);
    if (running) {
      await running;
      return dirty && !conflict ? flush() : undefined;
    }
    if (!dirty || conflict || !io.read()) return;
    io.onState('saving');
    running = send().finally(() => {
      running = null;
      settle();
    });
    return running;
  };

  return {
    flush,
    /** The editor is there. */
    open() {
      gone = false;
      if (dirty) void flush();
      settle();
    },
    edited() {
      dirty = true;
      if (conflict) return stash();
      io.onState('saving');
      later(700);
    },
    /** A version of the server arrives. */
    remote(p: Page) {
      seen = p;
      settle();
    },
    /** Ends a conflict with one of the two texts. */
    async resolve(choice: 'mine' | 'theirs') {
      const theirs = await io.latest();
      if (gone) return;
      startFrom(theirs);
      conflict = false;
      if (choice === 'mine') return flush();
      io.show(theirs.body);
      done();
    },
    /** The tab hides, or the page closes for good: nothing guarantees that an answer will be read. */
    leave(forGood: boolean) {
      stash();
      gone = forGood;
      void flush();
    },
  };
}
export type Saver = ReturnType<typeof createSaver>;
