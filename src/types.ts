export type WorkspaceTab = 'lab' | 'onboarding' | 'popup' | 'source';

export interface DeliverableFile {
  id: string;
  path: string;
  group: 'chrome-extension' | 'cloudflare-worker' | 'docs';
  language: string;
  content: string;
}

export interface RelayEventEntry {
  id: string;
  timestamp: string;
  method: 'POST' | 'GET' | 'DOM' | 'FALLBACK';
  endpoint: string;
  summary: string;
  outcome: 'success' | 'warning' | 'error' | 'info';
}
