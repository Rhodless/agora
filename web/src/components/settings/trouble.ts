import { useAdmin } from '@/lib/client/api';
import { noteText, useDates, useT } from '@/lib/i18n';
import type { Provider } from '@/lib/types';
import { backAt } from './rules';

/**
 * Why a plan or a key does not answer, in one sentence: "Codex is not installed on this computer." Whoever cannot repair
 * it is told who can.
 */
export function useTrouble() {
  const t = useT('settings');
  const { time, date } = useDates();
  const admin = useAdmin();
  return ({ state, access, label, keyHint, baseUrl, limits, detail }: Provider) => {
    if (!admin && state !== 'limited') return t('state.askAdmin');
    const own = baseUrl ? 'yes' : 'no';
    if (state === 'missing') return t('state.missing', { tool: label });
    if (state === 'signed_out') {
      if (access === 'subscription') return t('state.signedOut', { tool: label });
      return keyHint ? t('state.keyRefused', { key: label, own }) : t('state.keyNeeded');
    }
    if (state !== 'limited') return noteText(detail ?? { code: 'agent_unreachable', params: {} });
    const back = backAt(limits, Date.now());
    if (!back) return t('state.limited');
    return new Date(back).toDateString() === new Date().toDateString()
      ? t('state.limitedToday', { time: time(back) })
      : t('state.limitedUntil', { date: date(back) });
  };
}
