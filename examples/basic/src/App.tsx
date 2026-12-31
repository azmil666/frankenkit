import type { ReactElement } from 'react';
import { FrankenKitRouter } from '@frankenkit/router';
import routes from 'virtual:frankenkit/routes';

export function App(): ReactElement {
  return <FrankenKitRouter manifest={routes.manifest} modules={routes.modules} />;
}
