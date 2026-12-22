import { BRAND } from '@newsroom/core';
import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'Newsroom Console',
  description: 'Watch a daily AI news edition being built, then approve or reject it.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
        <header className="border-b border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
          <div className="mx-auto flex w-full max-w-3xl items-center justify-between px-6 py-4">
            <Link href="/" className="font-bold tracking-tight">
              Newsroom Console
            </Link>
            <span className="text-sm text-zinc-500 dark:text-zinc-400">{BRAND}</span>
          </div>
        </header>
        {children}
      </body>
    </html>
  );
}
