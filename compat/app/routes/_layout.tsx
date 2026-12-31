import { Outlet } from '@frankenkit/router';

export default function RootLayout() {
  return (
    <div>
      <Outlet />
    </div>
  );
}
