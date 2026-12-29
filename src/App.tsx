import { useState } from 'react';
import { Download, Menu } from 'lucide-react';
import { LiveRelayLab } from './components/LiveRelayLab';
import { OnboardingView } from './components/OnboardingView';
import { PopupPreviewView } from './components/PopupPreviewView';
import { Sidebar } from './components/Sidebar';
import { SourceExplorerView } from './components/SourceExplorerView';
import type { WorkspaceTab } from './types';
import { generateBrowserUserToken } from './utils/tokenGenerator';

const DEFAULT_RELAY_URL = 'https://huji-otp-relay.personal-relay.workers.dev';

const SECTION_LABELS: Record<WorkspaceTab, string> = {
  lab: 'Live Relay Lab',
  onboarding: 'Phone Setup',
  popup: 'Extension Popup',
  source: 'Source & Deploy',
};

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('lab');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Ephemeral in-memory session state (never stored in localStorage/sessionStorage)
  const [userToken, setUserToken] = useState<string>(() => generateBrowserUserToken());
  const [relayUrl, setRelayUrl] = useState<string>(DEFAULT_RELAY_URL);
  const [extensionEnabled, setExtensionEnabled] = useState<boolean>(true);
  const [autoSubmit, setAutoSubmit] = useState<boolean>(false);
  const [isConfigured, setIsConfigured] = useState<boolean>(false);

  const handleRegenerateToken = () => {
    setUserToken(generateBrowserUserToken());
    setIsConfigured(false);
  };

  const handleSyncToken = (nextToken: string) => {
    setUserToken(nextToken);
  };

  const handleSelectTab = (tab: WorkspaceTab) => {
    setActiveTab(tab);
    window.scrollTo({ top: 0 });
  };

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] text-slate-900">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        extensionEnabled={extensionEnabled}
        isConfigured={isConfigured}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0">
        {/* Clean 3-zone SaaS Top Bar: Breadcrumb left, single primary CTA right */}
        <header className="sticky top-0 z-30 h-16 flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:px-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden rounded-lg p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>

            <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden sm:inline font-semibold text-slate-500 whitespace-nowrap">
                HUJI Auto-OTP
              </span>
              <span className="hidden sm:inline text-slate-300" aria-hidden="true">
                /
              </span>
              <span className="font-semibold text-slate-900 truncate">
                {SECTION_LABELS[activeTab]}
              </span>
            </nav>
          </div>

          <a
            href="/api/deliverables/bundle.zip"
            download="huji-auto-otp-bundle.zip"
            className="inline-flex items-center gap-2 rounded-lg bg-[#8B1D2C] px-3.5 sm:px-4 py-2 text-xs font-semibold text-white hover:bg-[#731623] transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Download Bundle
          </a>
        </header>

        <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 max-w-[1240px] w-full mx-auto">
          {activeTab === 'lab' && (
            <LiveRelayLab
              userToken={userToken}
              extensionEnabled={extensionEnabled}
              onToggleEnabled={setExtensionEnabled}
              autoSubmit={autoSubmit}
              onToggleAutoSubmit={setAutoSubmit}
            />
          )}

          {activeTab === 'onboarding' && (
            <OnboardingView
              userToken={userToken}
              relayUrl={relayUrl}
              onChangeRelayUrl={setRelayUrl}
              onSyncToken={handleSyncToken}
              isConfigured={isConfigured}
              onMarkConfigured={() => setIsConfigured(true)}
            />
          )}

          {activeTab === 'popup' && (
            <PopupPreviewView
              extensionEnabled={extensionEnabled}
              onToggleEnabled={setExtensionEnabled}
              autoSubmit={autoSubmit}
              onToggleAutoSubmit={setAutoSubmit}
              isConfigured={isConfigured}
              userToken={userToken}
              onOpenOnboarding={() => handleSelectTab('onboarding')}
              onRegenerateToken={handleRegenerateToken}
            />
          )}

          {activeTab === 'source' && <SourceExplorerView />}
        </main>
      </div>
    </div>
  );
}
