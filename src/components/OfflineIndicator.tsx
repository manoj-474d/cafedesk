import React from 'react';
import { RefreshCw, WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/usePWAInstall';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="bg-[#fffbeb] border-b border-[#fde68a] text-[#92400e] px-4 py-2 text-xs sm:text-sm"
    >
      <div className="max-w-7xl mx-auto flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <WifiOff className="w-4 h-4 text-[#b45309] shrink-0" aria-hidden="true" />
          <p className="truncate sm:whitespace-normal font-medium">
            You are offline. Showing cached Bengaluru cafe data.
          </p>
        </div>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg border border-[#f59e0b]/40 bg-white text-xs font-semibold text-[#1c1613] hover:border-[#b45309] shrink-0 transition-colors"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Retry</span>
        </button>
      </div>
    </div>
  );
}
