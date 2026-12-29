import { ArrowSquareOutIcon, CaretRightIcon, CircleNotchIcon, SignOutIcon } from '@phosphor-icons/react';
import { type ComponentProps, type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { Button, button, Field, Input } from '@/components/ui/controls';
import { Mark } from '@/components/ui/display';
import { ConfirmDialog, Dialog } from '@/components/ui/overlay';
import { useAnswerSignIn, useForgetKey, useSignIn, useSignOut, useStartSignIn } from '@/lib/client/api';
import { noteText, useT } from '@/lib/i18n';
import type { Agent, Provider, SignIn } from '@/lib/types';
import { Command } from './command';
import { planName, works } from './rules';
import { useTrouble } from './trouble';

/**
 * Signs in to a plan: the page of its company to open, then a code to type there or to bring back here. It goes on when
 * the window is closed, and opening it again finds it as it was.
 */
export function SignInWindow({ provider, open, onClose }: { provider: Provider; open: boolean; onClose: () => void }) {
  const t = useT('settings');
  // Its account, not yet its plan: the title stays the same until the end.
  const account = planName({ ...provider, plan: null });
  return (
    <Dialog open={open} onOpenChange={onClose} title={t('signing.title', { account })}>
      <Steps provider={provider} open={open} onClose={close} />
    </Dialog>
  );
}

function Steps({ provider: p, open, onClose }: ComponentProps<typeof SignInWindow>) {
  const t = useT('settings');
  const common = useT('common');
  const trouble = useTrouble();
  const { mutate: start, error, isPending } = useStartSignIn();
  const { data: now } = useSignIn(p.id, open);
  const answer = useAnswerSignIn(p.id);
  const box = useRef<HTMLDivElement>(null);
  const said = error ? 'failed' : isPending || now === undefined ? 'starting' : (now?.step ?? 'failed');
  // It can be done a moment before the plan is read again here.
  const step = said === 'done' && p.state === 'signed_out' ? 'checking' : said;
  // It has read an answer and asks for another one: the code is incomplete, or the account has several plans.
  const again = step === 'waiting' && !!now?.error;
  useEffect(() => start(p.id), [start, p.id]);
  // What to press next is ready under the keyboard.
  // biome-ignore lint/correctness/useExhaustiveDependencies: each step has its own.
  useEffect(() => box.current?.querySelector<HTMLElement>('[data-next]')?.focus(), [step, again]);

  return (
    <div ref={box}>
      <div key={step} className="animate-fade">
        {step === 'starting' && <Wait>{t('signing.starting', { tool: p.label })}</Wait>}
        {step === 'waiting' && (
          <Waiting
            provider={p}
            signIn={now!}
            sending={answer.isPending || (answer.isSuccess && !again)}
            refusal={answer.error?.message}
            onSend={answer.mutate}
          />
        )}
        {step === 'checking' && <Wait>{t('signing.checking')}</Wait>}
        {step === 'done' && (
          <>
            <div role="status" className="flex gap-2.5">
              <Mark vendor={p.vendor} size={20} />
              <div>
                <p className="font-[600]">{t('signing.done', { plan: planName(p) })}</p>
                <p className="mt-0.5 text-pretty text-soft">
                  {works(p)
                    ? p.models.length > 0 &&
                      t('signing.models', {
                        models: p.models
                          .filter((m) => !m.legacy)
                          .map((m) => m.name)
                          .join(', '),
                      })
                    : trouble(p)}
                </p>
              </div>
            </div>
            <Button data-next variant="primary" className="mt-5 max-md:w-full" onClick={onClose}>
              {common('close')}
            </Button>
          </>
        )}
        {step === 'failed' && (
          <>
            <p role="alert" className="text-pretty">
              {error?.message ?? (now?.error ? noteText(now.error) : t('signing.stopped'))}
            </p>
            <Button
              data-next
              variant="primary"
              className="mt-4 max-md:w-full"
              onClick={() => (answer.reset(), start(p.id))}
            >
              {t('signing.again')}
            </Button>
          </>
        )}
      </div>
      {now?.said && step !== 'done' && step !== 'starting' && (
        <details open={now.error?.code === 'sign_in_asks_again'} className="group mt-4 text-[13px]">
          <summary className="-ml-1 inline-flex items-center gap-1 rounded-md py-1 pr-2 pl-1 text-soft hover:text-ink">
            <CaretRightIcon
              size={12}
              weight="bold"
              className="transition-transform duration-140 group-open:rotate-90"
            />
            {t('signing.said')}
          </summary>
          {/* In reverse, it opens at its end: the last thing it said is the one that matters. */}
          <div className="mt-1 flex max-h-48 flex-col-reverse overflow-y-auto rounded-md border border-line bg-wash px-3 py-2">
            <pre className="font-mono text-[12px] leading-[18px] wrap-anywhere whitespace-pre-wrap">{now.said}</pre>
          </div>
        </details>
      )}
    </div>
  );
}

const Wait = ({ children }: { children: ReactNode }) => (
  // About as high as what comes next.
  <p role="status" className="flex min-h-36 items-start gap-2 text-soft">
    <CircleNotchIcon size={15} weight="bold" aria-hidden className="mt-[3px] shrink-0 animate-spin text-icon" />
    {children}
  </p>
);

/** The tool waits for the person. With an `error`, their last answer was not enough. */
function Waiting({
  provider: p,
  signIn: { url, code, wantsCode, error },
  sending,
  refusal,
  onSend,
}: {
  provider: Provider;
  signIn: SignIn;
  sending: boolean;
  refusal?: string;
  onSend: (text: string) => void;
}) {
  const t = useT('settings');
  const [text, setText] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const site = url ? new URL(url).host : '';
  const hint = error ? '' : t('signing.hint', { vendor: p.vendor });
  const send = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim() && !sending) onSend(text.trim());
  };
  return (
    <form noValidate onSubmit={send}>
      <p className="text-pretty text-soft">
        {error ? noteText(error) : t('signing.how', { company: t(`vendors.${p.vendor}`) })}
      </p>
      {code && (
        <div className="mt-4">
          <p className="mb-1 text-[13px] font-[550]">
            {t(url?.includes(code) ? 'signing.sameCode' : 'signing.code', { site })}
          </p>
          <Command text={code} large />
        </div>
      )}
      {url && (
        <a
          data-next={!error || undefined}
          href={url}
          target="_blank"
          rel="noreferrer"
          // Back from that page, the code can be pasted at once.
          onClick={() => field.current?.focus()}
          className={button(text || error ? 'secondary' : 'primary', 'mt-4 max-md:w-full')}
        >
          {t('signing.open', { site })}
          <ArrowSquareOutIcon size={14} weight="bold" />
        </a>
      )}
      {wantsCode ? (
        <div className="mt-5">
          <Field
            label={t(error?.code === 'sign_in_asks_again' ? 'signing.reply' : 'signing.answer')}
            error={refusal}
            hint={hint}
          >
            {(control) => (
              <div className="flex gap-2 max-md:flex-wrap">
                <Input
                  {...control}
                  ref={field}
                  data-next={!!error || undefined}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  data-1p-ignore
                  data-lpignore="true"
                />
                <Button
                  type="submit"
                  variant={text ? 'primary' : 'secondary'}
                  disabled={!text.trim()}
                  loading={sending}
                  className="max-md:w-full"
                >
                  {t('signIn')}
                </Button>
              </div>
            )}
          </Field>
        </div>
      ) : (
        <div className="mt-3 space-y-1 text-[13px] text-pretty text-soft">
          <p>{t('signing.after')}</p>
          <p>{hint}</p>
        </div>
      )}
    </form>
  );
}

/** Leaves a plan, or forgets a key with its models: the line of a plan stays, to sign in again. */
export function Disconnect({ provider: p, agents }: { provider: Provider; agents: Agent[] }) {
  const t = useT('settings');
  const signOut = useSignOut();
  const forget = useForgetKey();
  const [asking, setAsking] = useState(false);
  const plan = p.access === 'subscription';
  const done = { onSettled: () => setAsking(false) };
  return (
    <>
      <Button size="sm" variant="quiet" onClick={() => setAsking(true)}>
        <SignOutIcon size={14} weight="bold" />
        {t('signOut')}
      </Button>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={t('signOutTitle', { tool: p.label })}
        text={
          plan ? t('signOutText', { tool: p.label }) : t('forgetText', { key: p.label, own: p.baseUrl ? 'yes' : 'no' })
        }
        action={t('signOut')}
        loading={signOut.isPending || forget.isPending}
        onConfirm={() => (plan ? signOut.mutate(p.id, done) : forget.mutate({ id: p.id, agents }, done))}
      />
    </>
  );
}
