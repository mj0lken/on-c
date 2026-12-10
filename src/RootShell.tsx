import React, { Suspense, lazy, useMemo } from 'react';

const App = lazy(() => import('./App').then((m) => ({ default: m.App })));
const LandingPage = lazy(() =>
  import('./components/LandingPage').then((m) => ({ default: m.LandingPage }))
);

export const RootShell: React.FC = () => {
  const isNativeTauriApp = useMemo(() => {
    return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  }, []);

  return <Suspense fallback={null}>{isNativeTauriApp ? <App /> : <LandingPage />}</Suspense>;
};
