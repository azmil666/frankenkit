import { hydrateCairn } from '@cairn/react/client';
import routes from 'virtual:cairn/routes';
import './index.css';

hydrateCairn({
  manifest: routes.manifest,
  modules: routes.modules,
});
