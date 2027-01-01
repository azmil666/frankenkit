import type { ReactElement } from 'react';
import { useParams } from '@frankenkit/router';
import { DocsView } from '../../../src/components/DocsView.js';

export default function DocsSlugPage(): ReactElement {
  const params = useParams();
  return <DocsView slug={params['slug']} />;
}
