import type { ReactElement } from 'react';
import type { Route } from './+types/[id]';

export default function UserPage({ params }: Route.ComponentProps): ReactElement {
  return (
    <section>
      <span className="frankenkit-pill">Dynamic Route · /users/[id]</span>
      <h1>User Profile</h1>
      <p>
        Loaded dynamic parameter: <strong>{params.id}</strong>
      </p>
    </section>
  );
}
