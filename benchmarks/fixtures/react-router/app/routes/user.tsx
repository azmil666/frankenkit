import { useLoaderData, type LoaderFunctionArgs } from 'react-router';

interface UserData {
  readonly id: string;
  readonly name: string;
  readonly role: string;
}

export function loader({ params }: LoaderFunctionArgs): UserData {
  const id = params['id'] ?? 'unknown';
  return {
    id,
    name: `User ${id}`,
    role: 'engineer',
  };
}

export default function UserPage() {
  const data = useLoaderData<UserData>();
  return (
    <section>
      <h1>User {data.id}</h1>
      <p>
        {data.name} ({data.role})
      </p>
    </section>
  );
}
