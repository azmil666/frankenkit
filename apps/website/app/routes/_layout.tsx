import type { ReactElement } from 'react';
import { Outlet } from '@frankenkit/router';
import { Footer } from '../../src/components/Footer.js';
import { Navbar } from '../../src/components/Navbar.js';

export default function RootLayout(): ReactElement {
  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <Navbar />
      <main style={{ flex: 1 }}>
        <Outlet />
      </main>
      <Footer />
    </div>
  );
}
