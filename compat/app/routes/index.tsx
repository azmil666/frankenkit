import { useLoaderData, type LoaderArgs } from '@frankenkit/router';
import {
  HydrationBoundary,
  QueryClient,
  QueryClientProvider,
  dehydrate,
  useQuery,
  type DehydratedState,
} from '@tanstack/react-query';
import { clsx } from 'clsx';
import { ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { CompatDialog } from '../../src/CompatDialog.js';
import { CompatForm } from '../../src/CompatForm.js';
import styles from '../../src/CompatPanel.module.css';
import { CompatStoreProvider, useCompatStore } from '../../src/store.js';

interface CompatProfile {
  readonly user: string;
  readonly greeting: string;
}

interface CompatLoaderData {
  readonly user: string;
  readonly initialCount: number;
  readonly dehydratedState: DehydratedState;
}

export async function loader({ request }: LoaderArgs): Promise<CompatLoaderData> {
  const url = new URL(request.url);
  const user = url.searchParams.get('user') ?? 'guest';
  const rawCount = Number.parseInt(url.searchParams.get('count') ?? '0', 10);
  const initialCount = Number.isFinite(rawCount) ? rawCount : 0;

  const queryClient = new QueryClient();
  await queryClient.prefetchQuery({
    queryKey: ['compat-profile', user],
    queryFn: (): CompatProfile => ({
      user,
      greeting: `Hello ${user} from SSR prefetch`,
    }),
  });

  return {
    user,
    initialCount,
    dehydratedState: dehydrate(queryClient),
  };
}

function CompatContent({ user }: { readonly user: string }) {
  const count = useCompatStore((s) => s.count);
  const increment = useCompatStore((s) => s.increment);
  const [highlighted, setHighlighted] = useState(false);

  const { data: profile, fetchStatus } = useQuery<CompatProfile>({
    queryKey: ['compat-profile', user],
    queryFn: async () => {
      const res = await fetch(`/?user=${encodeURIComponent(user)}`);
      if (!res.ok) {
        throw new Error('Unexpected fallback fetch');
      }
      return { user, greeting: `Refetched ${user}` };
    },
    staleTime: 60_000,
  });

  return (
    <main
      data-testid="compat-panel"
      className={clsx(styles.panel, highlighted && styles.panelHighlighted)}
    >
      <h1>FrankenKit Third-Party React Compatibility</h1>
      <p data-testid="query-greeting" className={styles.badge}>
        <ShieldCheck size={16} aria-hidden="true" data-testid="lucide-icon" />
        {profile?.greeting ?? 'Loading...'}
      </p>
      <p data-testid="query-fetch-status">fetchStatus:{fetchStatus}</p>

      <section>
        <p data-testid="zustand-count">Count: {count}</p>
        <button type="button" data-testid="zustand-inc" onClick={increment}>
          Increment Zustand
        </button>
        <button
          type="button"
          data-testid="toggle-highlight"
          onClick={() => setHighlighted((prev) => !prev)}
        >
          Toggle Highlight
        </button>
      </section>

      <section>
        <CompatDialog />
      </section>

      <section>
        <CompatForm />
      </section>
    </main>
  );
}

export default function CompatPage() {
  const data = useLoaderData<CompatLoaderData>();
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 60_000,
          },
        },
      }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <HydrationBoundary state={data.dehydratedState}>
        <CompatStoreProvider initialCount={data.initialCount}>
          <CompatContent user={data.user} />
        </CompatStoreProvider>
      </HydrationBoundary>
    </QueryClientProvider>
  );
}
