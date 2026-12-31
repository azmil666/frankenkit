import './styles.css';

export interface UserData {
  readonly id: string;
  readonly name: string;
  readonly role: string;
}

export interface ContactResult {
  readonly ok: boolean;
  readonly error?: string;
  readonly submittedName?: string;
}

export interface AppProps {
  readonly pathname: string;
  readonly user?: UserData;
  readonly contactResult?: ContactResult;
}

export function App({ pathname, user, contactResult }: AppProps) {
  let content: React.ReactNode;
  if (pathname === '/' || pathname === '') {
    content = (
      <section>
        <h1>Benchmark Home</h1>
        <p>Canonical 3-route SSR benchmark fixture.</p>
        <p data-hmr-marker="v0">hmr-marker:v0</p>
      </section>
    );
  } else if (pathname.startsWith('/users/')) {
    const id = pathname.slice('/users/'.length) || 'unknown';
    const data = user ?? { id, name: `User ${id}`, role: 'engineer' };
    content = (
      <section>
        <h1>User {data.id}</h1>
        <p>
          {data.name} ({data.role})
        </p>
      </section>
    );
  } else if (pathname === '/contact') {
    content = (
      <section>
        <h1>Contact</h1>
        <form method="post">
          <div>
            <label htmlFor="name">Name</label>
            <input id="name" name="name" type="text" />
          </div>
          <div>
            <label htmlFor="message">Message</label>
            <textarea id="message" name="message" />
          </div>
          <button type="submit">Send</button>
        </form>
        {contactResult?.error ? <p role="alert">{contactResult.error}</p> : null}
        {contactResult?.ok ? <p>Submitted by {contactResult.submittedName}</p> : null}
      </section>
    );
  } else {
    content = <h1>Not Found</h1>;
  }

  return (
    <div className="bench-shell">
      <header className="bench-header">
        <a href="/">Home</a>
        <a href="/users/42">User 42</a>
        <a href="/contact">Contact</a>
      </header>
      <main className="bench-main">{content}</main>
      <footer className="bench-footer">Canonical 3-route benchmark fixture</footer>
    </div>
  );
}
