import { Outlet } from '@cairn/router';

export default function RootLayout() {
  return (
    <div>
      <Outlet />
    </div>
  );
}
