import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import Root from './Root';
import { LanguageProvider } from './contexts/LanguageContext';
import { ToastProvider } from './components/Toast';
import AppErrorBoundary from './components/AppErrorBoundary';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Could not find root element to mount to');
}

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <LanguageProvider>
      <ToastProvider>
        <AppErrorBoundary>
          <Root />
        </AppErrorBoundary>
      </ToastProvider>
    </LanguageProvider>
  </React.StrictMode>,
);

// The service worker (public/sw.js) shows public/offline.html when a page is opened
// or reloaded while there is no internet or the game server is down. Production
// builds only: in development it would get in the way of Vite's hot reload.
// Browsers allow it on https:// and on localhost.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => console.warn('[app] Offline page not available:', err?.message ?? err));
  });
}
