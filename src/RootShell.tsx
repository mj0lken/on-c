import type React from 'react';
import { Suspense, lazy, useMemo } from 'react';
import { App } from './App';

const LandingPage = lazy(() =>
  import('./components/LandingPage').then((m) => ({ default: m.LandingPage }))
);

export const RootShell: React.FC = () => {
  const isNativeTauriApp = useMemo(() => {
    return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  }, []);

  if (isNativeTauriApp) {
    return <App />;
  }

  return (
    <Suspense fallback={null}>
      <LandingPage />
    </Suspense>
  );
};
