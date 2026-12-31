import { createContext, useContext, useState, type ReactNode } from 'react';
import { createStore, useStore } from 'zustand';

export interface CompatStoreState {
  readonly count: number;
  readonly increment: () => void;
}

export type CompatStoreApi = ReturnType<typeof createCompatStore>;

export function createCompatStore(initialCount = 0) {
  return createStore<CompatStoreState>()((set) => ({
    count: initialCount,
    increment: () => set((state) => ({ count: state.count + 1 })),
  }));
}

const CompatStoreContext = createContext<CompatStoreApi | null>(null);

export function CompatStoreProvider({
  initialCount,
  children,
}: {
  readonly initialCount: number;
  readonly children: ReactNode;
}) {
  const [store] = useState(() => createCompatStore(initialCount));
  return <CompatStoreContext.Provider value={store}>{children}</CompatStoreContext.Provider>;
}

export function useCompatStore<T>(selector: (state: CompatStoreState) => T): T {
  const store = useContext(CompatStoreContext);
  if (!store) {
    throw new Error('useCompatStore must be used within CompatStoreProvider');
  }
  return useStore(store, selector);
}
