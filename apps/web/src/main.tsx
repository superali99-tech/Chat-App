import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SoftRouter } from './components/SoftRouter';
import '@fontsource-variable/inter';
import './styles/global.css';
import './styles/app.css';
import './styles/admin.css';
import './styles/plus.css';
import './styles/business.css';
import './styles/newyear.css';
import { registerServiceWorker } from './lib/push';
import { isNativeApp } from './lib/config';

void registerServiceWorker();
if (isNativeApp()) void import('./lib/native').then((n) => n.initNativeApp());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary variant="full">
      <SoftRouter>
        <App />
      </SoftRouter>
    </ErrorBoundary>
  </StrictMode>,
);
