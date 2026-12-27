import React from 'react';
import { Layout as SidebarLayout, Sidebar, Topbar, Breadcrumbs, PageHeading, EnvironmentChip, WorkspaceAvatar } from './ShellStyles';
import { useEnvironment } from '../../lib/env-context';

export default function AppShell({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const { environment, isConnected, apiBaseUrl } = useEnvironment();

  return (
    <div className="min-h-screen font-sans antialiased">
      <SidebarLayout>
        <Sidebar>
          <BrandLockup />
          <WorkspaceLabel>WORKSPACE</WorkspaceLabel>
          <SideNav>
            <NavLink item="overview" />
            <NavLink item="dispatch" />
            <NavLink item="orders" />
            <NavLink item="riders" />
            <NavLink item="tracking" />
          </SideNav>
          <SidebarBottom>
            <Avatar>OP</Avatar>
            <div>
              <strong>Operations</strong>
              <small>Workspace preview</small>
            </div>
            <OnlineIndicator />
          </SidebarBottom>
        </Sidebar>

        <main className="flex-1 p-6 md:p-8 lg:p-12 bg-background min-w-0">
          <Topbar>
            <Breadcrumbs />
            <EnvironmentChip environment={environment} />
            <WorkspaceAvatar />
          </Topbar>

          <div className="prose lg:prose-lg">
            {children}
          </div>
        </main>
      </SidebarLayout>
    </div>
  );
}