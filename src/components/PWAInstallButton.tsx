import React, { useState } from 'react';
import { Download, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'primary' | 'compact';
  className?: string;
}

export function PWAInstallButton({
  variant = 'primary',
  className = '',
}: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, promptInstall } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const baseButtonClasses =
    variant === 'compact'
      ? 'inline-flex items-center justify-center gap-2 min-h-[44px] px-3.5 rounded-xl border border-[#e6ddd0] bg-white hover:border-[#b45309] text-xs font-semibold text-[#1c1613] transition-colors whitespace-nowrap shrink-0'
      : 'inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-xl bg-[#1c1613] hover:bg-[#b45309] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0';

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void promptInstall()}
        className={`${baseButtonClasses} ${className}`}
      >
        <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>Install Cafe Desk</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={`${baseButtonClasses} ${className}`}
        >
          <Smartphone className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Add to Home Screen</span>
        </button>

        {showIOSGuide && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Install Cafe Desk on iPhone or iPad"
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#1c1613]/60 backdrop-blur-xs p-0 sm:p-4"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              className="w-full max-w-sm rounded-t-3xl sm:rounded-2xl bg-white border border-[#e6ddd0] p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:pb-6 shadow-xl space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="w-10 h-1 rounded-full bg-[#e6ddd0] mx-auto sm:hidden" aria-hidden="true" />
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-serif-display text-xl font-bold text-[#1c1613]">
                    Install on iPhone or iPad
                  </h3>
                  <p className="text-xs text-[#5c4e45] mt-1">
                    Open Cafe Desk straight from your home screen.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Close instructions"
                  className="w-11 h-11 rounded-xl border border-[#e6ddd0] text-[#5c4e45] hover:text-[#1c1613] flex items-center justify-center shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <ol className="space-y-3 text-sm text-[#1c1613]">
                <li className="flex items-start gap-3">
                  <span className="font-mono-data tabular-nums text-xs font-semibold text-[#b45309] mt-0.5">
                    01.
                  </span>
                  <span>
                    Tap the{' '}
                    <span className="inline-flex items-center gap-1 font-semibold">
                      <Share className="w-3.5 h-3.5 text-[#1b4d3e]" aria-hidden="true" />
                      Share
                    </span>{' '}
                    button in the Safari toolbar.
                  </span>
                </li>
                <li className="flex items-start gap-3">
                  <span className="font-mono-data tabular-nums text-xs font-semibold text-[#b45309] mt-0.5">
                    02.
                  </span>
                  <span>
                    Scroll down and select <strong>Add to Home Screen</strong>.
                  </span>
                </li>
                <li className="flex items-start gap-3">
                  <span className="font-mono-data tabular-nums text-xs font-semibold text-[#b45309] mt-0.5">
                    03.
                  </span>
                  <span>
                    Tap <strong>Add</strong> in the top-right corner.
                  </span>
                </li>
              </ol>

              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full min-h-[44px] rounded-xl bg-[#1c1613] hover:bg-[#b45309] text-white text-sm font-semibold transition-colors"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
