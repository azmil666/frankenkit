import { hydrateRoot } from 'react-dom/client';
import { App, type AppProps } from './App';

declare global {
  interface Window {
    __INITIAL_DATA__?: AppProps;
  }
}

const initial = window.__INITIAL_DATA__ ?? { pathname: window.location.pathname };
hydrateRoot(document.getElementById('root')!, <App {...initial} />);
