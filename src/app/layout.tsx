import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { Providers } from '@/components/providers';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'Agora', template: '%s · Agora' },
  description: 'Les problèmes de l’équipe, leurs solutions et les débats qui les tranchent.',
  robots: { index: false, follow: false },
};
// `resizes-content` : le clavier virtuel réduit la page, le champ de saisie reste donc au-dessus de lui.
export const viewport: Viewport = { themeColor: '#ffffff', width: 'device-width', initialScale: 1, interactiveWidget: 'resizes-content' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fr">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
