import { Link } from 'react-router-dom';

export default function NotFoundPage() {
  return (
    <main className="shell" id="main-content" tabIndex={-1}>
      <h1 className="text-2xl font-semibold">Page not found</h1>
      <Link className="primary link-button" to="/">
        Return home
      </Link>
    </main>
  );
}
