import { useEffect, useState } from 'react';
import { Check, Copy, Download, FileCode2, FileText } from 'lucide-react';
import type { DeliverableFile } from '../types';

export function SourceExplorerView() {
  const [files, setFiles] = useState<DeliverableFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string>('ext-manifest');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/deliverables')
      .then((res) => {
        if (!res.ok) throw new Error('Failed to load deliverable source files');
        return res.json() as Promise<{ files: DeliverableFile[] }>;
      })
      .then((data) => {
        if (!cancelled) {
          setFiles(data.files);
          if (data.files.length > 0) {
            setSelectedId(data.files[0].id);
          }
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError('Unable to load deliverable source files from the local server.');
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const selectedFile = files.find((f) => f.id === selectedId) || files[0] || null;

  const grouped: Array<{ key: DeliverableFile['group']; title: string }> = [
    { key: 'chrome-extension', title: 'Chrome Extension (Manifest V3)' },
    { key: 'cloudflare-worker', title: 'Cloudflare Worker Relay' },
    { key: 'docs', title: 'Documentation' },
  ];

  const handleCopyFile = async () => {
    if (!selectedFile) return;
    try {
      await navigator.clipboard.writeText(selectedFile.content);
      setCopiedId(selectedFile.id);
      window.setTimeout(() => {
        setCopiedId((current) => (current === selectedFile.id ? null : current));
      }, 1600);
    } catch {
      setCopiedId(null);
    }
  };

  const handleDownloadSingleFile = () => {
    if (!selectedFile) return;
    const blob = new Blob([selectedFile.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = selectedFile.path.split('/').pop() || 'file.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Source Deliverables &amp; Deployment
        </h1>
        <p className="mt-1 text-sm text-slate-600 max-w-2xl">
          Inspect every production source file for the Manifest V3 Chrome Extension, Cloudflare Worker Relay, and README—or use <strong>Download Bundle</strong> in the top bar to export the complete unpacked ZIP archive.
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Directory Tree */}
        <aside
          aria-label="Deliverable file tree"
          className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-4 space-y-5"
        >
          {loading ? (
            <div className="space-y-2 py-4">
              <div className="h-4 w-3/4 rounded bg-slate-100" />
              <div className="h-4 w-2/3 rounded bg-slate-100" />
              <div className="h-4 w-4/5 rounded bg-slate-100" />
            </div>
          ) : (
            grouped.map((section) => {
              const items = files.filter((f) => f.group === section.key);
              return (
                <div key={section.key} className="space-y-1.5">
                  <div className="flex items-center justify-between px-2 text-xs font-semibold text-slate-500">
                    <span>{section.title}</span>
                    <span className="tabular-nums">{items.length}</span>
                  </div>
                  <div className="space-y-0.5">
                    {items.map((file) => {
                      const active = selectedFile?.id === file.id;
                      const Icon = file.group === 'docs' ? FileText : FileCode2;
                      return (
                        <button
                          key={file.id}
                          type="button"
                          onClick={() => setSelectedId(file.id)}
                          aria-current={active ? 'true' : undefined}
                          className={`w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-mono text-xs transition-colors ${
                            active
                              ? 'bg-[#8B1D2C]/8 text-[#8B1D2C] font-semibold'
                              : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                          }`}
                        >
                          <Icon className="h-3.5 w-3.5 shrink-0 opacity-75" aria-hidden="true" />
                          <span className="truncate">{file.path}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </aside>

        {/* Source Code Viewer */}
        <section
          aria-label="Source code viewer"
          className="lg:col-span-8 rounded-xl border border-slate-200 bg-white overflow-hidden"
        >
          {selectedFile ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-3">
                <div className="min-w-0">
                  <div className="font-mono text-xs font-semibold text-slate-900 truncate">
                    {selectedFile.path}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                    {selectedFile.language} · {selectedFile.content.split('\n').length} lines
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleCopyFile}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                  >
                    {copiedId === selectedFile.id ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[#15803D]" aria-hidden="true" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        Copy File
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadSingleFile}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    Download
                  </button>
                </div>
              </div>

              <div className="max-h-[540px] overflow-auto bg-[#0F172A] text-slate-100 p-4 text-xs leading-relaxed">
                <pre className="font-mono whitespace-pre">
                  <code>{selectedFile.content}</code>
                </pre>
              </div>
            </>
          ) : (
            <div className="p-8 text-sm text-slate-500">Select a file from the directory tree.</div>
          )}
        </section>
      </div>

      {/* Deployment Quickstart */}
      <section
        aria-labelledby="deploy-steps-heading"
        className="rounded-xl border border-slate-200 bg-white p-6"
      >
        <h2 id="deploy-steps-heading" className="text-base font-bold text-slate-900">
          Deployment Quickstart
        </h2>
        <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-6 text-xs text-slate-700">
          <div className="space-y-2">
            <h3 className="text-sm font-semibold text-slate-900">
              1. Deploy Cloudflare Worker Relay
            </h3>
            <ol className="list-decimal pl-5 space-y-1.5 leading-relaxed">
              <li>
                Unzip the bundle and run <code className="bg-slate-100 px-1 py-0.5 rounded">cd cloudflare-worker &amp;&amp; npm install</code>.
              </li>
              <li>
                Create the KV namespace: <code className="bg-slate-100 px-1 py-0.5 rounded">npx wrangler kv namespace create OTP_STORE</code>.
              </li>
              <li>
                Paste the returned KV <code className="bg-slate-100 px-1 py-0.5 rounded">id</code> into <code className="bg-slate-100 px-1 py-0.5 rounded">wrangler.toml</code> and run <code className="bg-slate-100 px-1 py-0.5 rounded">npm run deploy</code>.
              </li>
            </ol>
          </div>

          <div className="space-y-2">
            <h3 className="text-sm font-semibold text-slate-900">
              2. Load Chrome Extension Locally
            </h3>
            <ol className="list-decimal pl-5 space-y-1.5 leading-relaxed">
              <li>
                Open <code className="bg-slate-100 px-1 py-0.5 rounded">chrome://extensions</code> in Google Chrome and enable <strong>Developer mode</strong>.
              </li>
              <li>
                Click <strong>Load unpacked</strong> and select the <code className="bg-slate-100 px-1 py-0.5 rounded">chrome-extension/</code> folder.
              </li>
              <li>
                The Onboarding page opens automatically with your 256-bit token; paste your Worker URL and verify with your iPhone Shortcut.
              </li>
            </ol>
          </div>
        </div>
      </section>
    </div>
  );
}
