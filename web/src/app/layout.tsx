import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'Agora',
  description: 'Write down a problem, compare solutions, let agents debate them, decide.',
  icons: { icon: '/logo.svg', apple: '/apple-touch-icon.png' },
  robots: { index: false, follow: false },
};
// `resizes-content`: a virtual keyboard shrinks the page, so the message field stays above it.
export const viewport: Viewport = {
  themeColor: '#ffffff',
  width: 'device-width',
  initialScale: 1,
  interactiveWidget: 'resizes-content',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
