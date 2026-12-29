/** Address of a link from what people type: an email, a bare domain, a path of Agora, or an address already whole. */
export function toHref(typed: string): string {
  const v = typed.trim();
  // "localhost:3400" is a domain and its port, not a scheme.
  if (!v || v.startsWith('/') || /^[a-z][a-z0-9+.-]*:(?!\d{1,5}(?:[/?#]|$))/i.test(v)) return v;
  return /^[^\s/@]+@[^\s/@]+$/.test(v) ? `mailto:${v}` : `https://${v}`;
}
