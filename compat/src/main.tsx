import { hydrateFrankenKit } from '@frankenkit/react/client';
import routes from 'virtual:frankenkit/routes';
import './index.css';

hydrateFrankenKit({
  manifest: routes.manifest,
  modules: routes.modules,
});
