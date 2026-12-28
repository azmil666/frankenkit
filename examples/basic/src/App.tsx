import type { ReactElement } from 'react';
import { CairnRouter } from '@cairn/router';
import routes from 'virtual:cairn/routes';

export function App(): ReactElement {
  return <CairnRouter manifest={routes.manifest} modules={routes.modules} />;
}
