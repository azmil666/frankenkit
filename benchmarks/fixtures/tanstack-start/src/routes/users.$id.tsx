import { createFileRoute } from '@tanstack/react-router';

interface UserData {
  readonly id: string;
  readonly name: string;
  readonly role: string;
}

export const Route = createFileRoute('/users/$id')({
  loader: ({ params }): UserData => {
    const id = params.id || 'unknown';
    return {
      id,
      name: `User ${id}`,
      role: 'engineer',
    };
  },
  component: UserPage,
});

function UserPage() {
  const data = Route.useLoaderData();
  return (
    <section>
      <h1>User {data.id}</h1>
      <p>
        {data.name} ({data.role})
      </p>
    </section>
  );
}
