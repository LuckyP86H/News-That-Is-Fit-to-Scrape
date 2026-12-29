import { BRAND } from '@newsroom/core';
import type { Metadata } from 'next';
import { Figtree, Instrument_Sans, JetBrains_Mono } from 'next/font/google';
import Link from 'next/link';
import type { ReactNode } from 'react';
import './globals.css';

const instrumentSans = Instrument_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-instrument-sans',
  display: 'swap',
});

const figtree = Figtree({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-figtree',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: `${BRAND} Console`,
  description: 'Watch a daily AI news edition being built, then approve or reject it.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`h-full antialiased ${instrumentSans.variable} ${figtree.variable} ${jetbrainsMono.variable}`}
    >
      <body className="flex min-h-full flex-col bg-paper text-ink">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-pill focus:bg-accent focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-accent-ink"
        >
          Skip to main content
        </a>
        <header className="border-b border-rule bg-paper-2">
          <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-6 py-3">
            <Link
              href="/"
              className="inline-flex min-h-11 items-center gap-2.5 whitespace-nowrap rounded-part font-display text-base font-medium tracking-tight text-ink transition-colors duration-[140ms] ease-[var(--ease)] hover:text-accent active:translate-y-px motion-reduce:transition-none"
            >
              <svg viewBox="0 0 32 32" className="h-6 w-6 shrink-0" aria-hidden="true">
                <path
                  className="fill-accent"
                  d="M12 11C4 13 3 22 8 29c4-3 5-10 4-18zM20 11c8 2 9 11 4 18-4-3-5-10-4-18z"
                />
                <g className="fill-ink">
                  <circle cx="16" cy="7" r="3.5" />
                  <ellipse cx="16" cy="19" rx="3" ry="8" />
                </g>
              </svg>
              <span>{BRAND} Console</span>
            </Link>
            <span className="whitespace-nowrap text-sm text-muted">Operations</span>
          </div>
        </header>
        {children}
      </body>
    </html>
  );
}
