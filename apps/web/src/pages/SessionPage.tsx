import { Link } from 'react-router-dom';

export default function SessionPage() {
  return (
    <main className="mx-auto max-w-lg p-6">
      <h1 className="text-2xl font-semibold">Session unavailable</h1>
      <p className="mt-2">Authenticated session functionality is not implemented yet.</p>
      <Link className="mt-4 inline-block underline" to="/">Return home</Link>
    </main>
  );
}
