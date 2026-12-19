'use client';

import React, { useState } from 'react';
import { Clock, FolderDown, HardDrive, MonitorSmartphone, Receipt, X } from 'lucide-react';
import { Button } from '@/shared/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';

interface FolderDownloadNoticeProps {
  isOpen: boolean;
  folderName: string;
  onClose: () => void;
  /**
   * Starts the download. Called from the Download button's click, which the
   * browser's save dialog needs: keep whatever it calls synchronous up to
   * opening that dialog.
   */
  onConfirm: (dontShowAgain: boolean) => void;
}

/** Whether this browser asks where to save (Chrome, Edge) or saves to its downloads (Firefox, Safari). */
function asksWhereToSave(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    typeof (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker === 'function'
  );
}

/**
 * What to expect from saving a folder, shown before the first one: it takes
 * a while, the tab has to stay open, and the disk needs room. With a "Don't
 * show me this info again" box, and a switch in General settings to bring it
 * back.
 */
export function FolderDownloadNotice({
  isOpen,
  folderName,
  onClose,
  onConfirm,
}: FolderDownloadNoticeProps) {
  // Mounted fresh for each download, so the box always starts unticked.
  const [dontShowAgain, setDontShowAgain] = useState(false);
  const [picker] = useState(asksWhereToSave);

  const points: { icon: React.ReactNode; text: string }[] = [
    {
      icon: <MonitorSmartphone className="h-4 w-4" />,
      text: picker
        ? 'You choose where to save the ZIP, and it is written there as it downloads.'
        : 'The ZIP appears in your browser’s downloads and grows as it downloads.',
    },
    {
      icon: <Clock className="h-4 w-4" />,
      text: 'Keep this tab open until it finishes. Closing or reloading it stops the download, and it would have to start over. Large folders take a while: every file comes from your storage, one after another.',
    },
    {
      icon: <HardDrive className="h-4 w-4" />,
      text: 'Files are stored in the ZIP as they are, not compressed, so you need about as much free disk space as the folder takes up.',
    },
    {
      icon: <Receipt className="h-4 w-4" />,
      text: 'Your storage provider may charge for the data downloaded.',
    },
  ];

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={false}
        overlayClassName="z-[9998] bg-black/50"
        className="z-[9999] sm:max-w-md w-full gap-0 overflow-hidden rounded-xl p-0 text-left shadow-xl"
        style={{ backgroundColor: 'var(--background)', borderColor: 'var(--border)' }}
      >
        <div
          className="flex items-start justify-between gap-3 p-6 border-b"
          style={{ borderColor: 'var(--border)' }}
        >
          <div className="flex min-w-0 items-start gap-3">
            <div className="p-2 rounded-lg shrink-0" style={{ backgroundColor: 'var(--accent)' }}>
              <FolderDown className="h-5 w-5" style={{ color: 'var(--primary)' }} />
            </div>
            <div className="min-w-0">
              <DialogTitle
                className="text-lg font-semibold break-words"
                style={{ color: 'var(--foreground)' }}
              >
                Download “{folderName}” as a ZIP
              </DialogTitle>
              <DialogDescription
                className="mt-1 text-sm"
                style={{ color: 'var(--muted-foreground)' }}
              >
                Everything in the folder is saved as one ZIP file, made as it downloads, so it works
                for a folder of any size.
              </DialogDescription>
            </div>
          </div>
          <DialogClose
            className="p-1 rounded-lg transition-colors cursor-pointer hover:opacity-80 shrink-0"
            style={{ backgroundColor: 'var(--secondary)' }}
            aria-label="Close"
          >
            <X className="h-5 w-5" style={{ color: 'var(--muted-foreground)' }} />
          </DialogClose>
        </div>

        <div className="p-6 space-y-5">
          <ul className="space-y-3">
            {points.map((point) => (
              <li key={point.text} className="flex items-start gap-3">
                <span className="mt-0.5 shrink-0" style={{ color: 'var(--primary)' }}>
                  {point.icon}
                </span>
                <span
                  className="text-sm leading-relaxed"
                  style={{ color: 'var(--muted-foreground)' }}
                >
                  {point.text}
                </span>
              </li>
            ))}
          </ul>

          <div className="space-y-1.5">
            <div className="flex items-center gap-3">
              <input
                id="folder-download-notice-dont-show"
                type="checkbox"
                checked={dontShowAgain}
                onChange={(event) => setDontShowAgain(event.target.checked)}
                className="h-4 w-4 cursor-pointer rounded"
                style={{ accentColor: 'var(--primary)', borderColor: 'var(--border)' }}
              />
              <label
                htmlFor="folder-download-notice-dont-show"
                className="text-sm cursor-pointer"
                style={{ color: 'var(--foreground)' }}
              >
                Don’t show me this info again
              </label>
            </div>
            {dontShowAgain && (
              <p className="pl-7 text-xs" style={{ color: 'var(--muted-foreground)' }}>
                You can turn it back on in Settings, under General.
              </p>
            )}
          </div>
        </div>

        <div
          className="flex items-center justify-end gap-3 p-6 border-t"
          style={{ borderColor: 'var(--border)' }}
        >
          <Button variant="outline" onClick={onClose} className="min-w-[80px]">
            Cancel
          </Button>
          <Button
            onClick={() => onConfirm(dontShowAgain)}
            className="min-w-[100px] text-white"
            style={{ backgroundColor: 'var(--primary)', borderColor: 'var(--primary)' }}
          >
            Download
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
