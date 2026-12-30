import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-xl flex-col items-center justify-center gap-4 px-6 text-center">
      <h1 className="text-3xl font-bold">Page not found</h1>
      <p className="text-[var(--text-muted)]">This page does not exist or has moved.</p>
      <nav className="flex flex-wrap justify-center gap-5 font-semibold underline">
        <Link href="/">Home</Link>
        <a href="/demo">Demo</a>
        <a href="/app.html">Open the app</a>
      </nav>
    </main>
  );
}
