import { Link } from "react-router-dom";

export default function NotFound() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-surface">
      <div className="text-center">
        <h1 className="text-3xl font-bold text-fg">Page not found</h1>
        <p className="mt-2 text-fg-muted">That URL doesn't exist.</p>
        <Link to="/" className="mt-6 inline-block text-success-strong underline">
          Back to home
        </Link>
      </div>
    </div>
  );
}