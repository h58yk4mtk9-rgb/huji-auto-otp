import { Code2, PlayCircle, Sliders, Smartphone, X } from 'lucide-react';
import type { WorkspaceTab } from '../types';

interface SidebarProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  extensionEnabled: boolean;
  isConfigured: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: Array<{
  id: WorkspaceTab;
  label: string;
  description: string;
  icon: typeof PlayCircle;
}> = [
  {
    id: 'lab',
    label: 'Live Relay Lab',
    description: 'End-to-end SMS & autofill test',
    icon: PlayCircle,
  },
  {
    id: 'onboarding',
    label: 'Phone Setup',
    description: 'iPhone & Android 2-min guide',
    icon: Smartphone,
  },
  {
    id: 'popup',
    label: 'Extension Popup',
    description: 'Toggle, status & token reset',
    icon: Sliders,
  },
  {
    id: 'source',
    label: 'Source & Deploy',
    description: 'MV3 extension & Worker code',
    icon: Code2,
  },
];

export function Sidebar({
  activeTab,
  onSelectTab,
  extensionEnabled,
  isConfigured,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const navContent = (
    <div className="flex h-full flex-col bg-white border-r border-slate-200">
      <div className="flex h-16 items-center justify-between px-5 border-b border-slate-200">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#8B1D2C] text-sm font-bold text-white"
            aria-hidden="true"
          >
            H
          </span>
          <span className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
            HUJI Auto-OTP
          </span>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav aria-label="Workspace sections" className="flex-1 px-3 py-4 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectTab(item.id);
                onCloseMobile();
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`w-full flex items-start gap-3 rounded-lg px-3 py-2.5 text-left transition-colors ${
                isActive
                  ? 'bg-[#8B1D2C]/8 text-[#8B1D2C]'
                  : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Icon
                className={`mt-0.5 h-4 w-4 shrink-0 ${
                  isActive ? 'text-[#8B1D2C]' : 'text-slate-400'
                }`}
                aria-hidden="true"
              />
              <span className="min-w-0">
                <span className="block text-sm font-semibold leading-tight whitespace-nowrap">
                  {item.label}
                </span>
                <span className="block text-xs text-slate-500 mt-0.5 truncate">
                  {item.description}
                </span>
              </span>
            </button>
          );
        })}
      </nav>

      <div className="border-t border-slate-200 px-5 py-4 text-xs text-slate-600 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-slate-500">Extension</span>
          <span className={`font-semibold ${extensionEnabled ? 'text-[#15803D]' : 'text-slate-500'}`}>
            {extensionEnabled ? 'Enabled' : 'Paused'}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-slate-500">Phone Relay</span>
          <span className={`font-semibold ${isConfigured ? 'text-[#15803D]' : 'text-[#B45309]'}`}>
            {isConfigured ? 'Configured' : 'Not Configured'}
          </span>
        </div>
        <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500 leading-relaxed">
          TTL 120s · One-time read · Zero storage
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block lg:w-64 lg:shrink-0 lg:sticky lg:top-0 lg:h-screen">
        {navContent}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <button
            type="button"
            aria-label="Dismiss navigation backdrop"
            className="fixed inset-0 bg-slate-900/40"
            onClick={onCloseMobile}
          />
          <aside className="relative z-50 w-72 max-w-[85vw]">{navContent}</aside>
        </div>
      )}
    </>
  );
}
