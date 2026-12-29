import { hydrateCairn } from '@cairn/react/client';
import routes from 'virtual:cairn/routes';
import { markClientHydrated } from './client-badge.client.js';
import './index.css';

void hydrateCairn({
  manifest: routes.manifest,
  modules: routes.modules,
}).then(() => {
  markClientHydrated();
});
