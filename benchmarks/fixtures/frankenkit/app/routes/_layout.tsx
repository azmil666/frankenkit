import { Link, Outlet } from '@frankenkit/router';

export default function RootLayout() {
  return (
    <div className="bench-shell">
      <header className="bench-header">
        <Link to="/">Home</Link>
        <Link to="/users/42">User 42</Link>
        <Link to="/contact">Contact</Link>
      </header>
      <main className="bench-main">
        <Outlet />
      </main>
      <footer className="bench-footer">Canonical 3-route benchmark fixture</footer>
    </div>
  );
}
