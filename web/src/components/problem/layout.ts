/** Reading column: 720 px of text, margins included. Shared with the skeleton so that nothing moves. */
export const COLUMN = 'mx-auto w-full max-w-[816px] px-5 pt-9 pb-32 sm:px-12 sm:pt-14';
const COLUMN_MAX = 816;

export type View = 'page' | 'split' | 'chat';
export const VIEWS: View[] = ['page', 'split', 'chat'];

/**
 * The page with or without its chat, as last chosen on a large screen. The chat alone is not kept: a problem opens on
 * its page.
 */
export const LAYOUT_KEY = 'layout';

/**
 * View asked by the address, then `kept`. A link to a message opens the chat, unless the address asks for the page: beside
 * it, or alone when `last`, the view on screen, was the chat alone.
 */
export function viewOf(
  params: Pick<URLSearchParams, 'get'>,
  wide: boolean,
  kept: string | null,
  last: View | null = null,
): View {
  const asked = params.get('view');
  if (asked === 'page' || asked === 'chat') return asked;
  const talk = !!(params.get('thread') || params.get('message'));
  if (!wide) return talk ? 'chat' : 'page';
  if (talk && !asked && last === 'chat') return 'chat';
  return kept === 'page' && !asked && !talk ? 'page' : 'split';
}

/**
 * Where each side starts from, in pixels, when the view changes on a large screen. Both take their final width at once,
 * so the text wraps once, before the movement. The chat entering or leaving by the edge is a plain CSS transition.
 */
export function slide(from: View, to: View, full: number, chat: number): { page?: number; chat?: number } {
  const page = full - chat;
  const margin = (width: number) => Math.max(0, (width - COLUMN_MAX) / 2);
  if (from === 'split' && to === 'chat') return { chat: page };
  if (from === 'chat' && to === 'split') return { page: -page };
  if (from === 'split' && to === 'page') return { page: margin(page) - margin(full) };
  if (from === 'page' && to === 'split') return { page: margin(full) - margin(page) };
  return {};
}
