'use client';

import React, { useMemo, useState } from 'react';
import type { Folder, FolderMenuAction } from '@/features/dashboard/types/folder';
import { Download, Edit3, Trash2 } from 'lucide-react';
import { useDeleteWithProgress } from '@/features/dashboard/hooks/use-delete-with-progress';
import { useIsFileDownloading } from '@/features/dashboard/hooks/use-download';
import { useFolderDownload } from '@/features/dashboard/hooks/use-folder-download';
import { folderDownloadId } from '@/features/dashboard/services/download-service';
import {
  setFolderDownloadNoticeShown,
  shouldShowFolderDownloadNotice,
} from '@/features/dashboard/services/folder-download/notice-preference';
import { FolderDownloadNotice } from '@/features/dashboard/components/dialogs/folder-download-notice';
import { useRename } from '@/context/rename-context';
import { useDriveStore } from '@/context/data-context';
import { useRouter } from 'next/navigation';
import { generateFolderUrl } from '@/features/folder-navigation/folder-navigation';
import {
  CreditWarningDialog,
  shouldShowCreditWarning,
} from '@/shared/components/ui/credit-warning-dialog';
import { AriaLabel } from '@/shared/components/custom-aria-label';
import { confirmAction } from '@/shared/components/ui/confirm-dialog';
import { FaFolderOpen } from 'react-icons/fa';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/shared/components/ui/dropdown-menu';
import { menuContentClass, menuItemClass } from './menu-styles';

interface OverflowMenuProps {
  folder: Folder;
  /**
   * The button that opens the menu, rendered as the trigger itself rather than
   * placed beside it. The menu used to be positioned by hand against an
   * `anchorElement` prop, which is what Radix does for us now.
   */
  trigger: React.ReactNode;
  /** Tooltip for the trigger. Omit to render the trigger without one. */
  triggerLabel?: string;
  className?: string;
  additionalActions?: FolderMenuAction[]; // Additional menu actions
  insertAdditionalActionsAfter?: string; // Where to insert additional actions (default: 'open')
  onOpenChange?: (open: boolean) => void;
}

export const FolderOverflowMenu: React.FC<OverflowMenuProps> = ({
  folder,
  trigger,
  triggerLabel,
  className = '',
  additionalActions = [],
  insertAdditionalActionsAfter = 'open',
  onOpenChange,
}) => {
  const [pendingAction, setPendingAction] = useState<'rename' | 'delete' | null>(null);
  const [showDownloadNotice, setShowDownloadNotice] = useState(false);

  const { downloadFolder } = useFolderDownload();
  // A boolean, so this row re-renders when its own download starts or stops,
  // not on every progress update.
  const isDownloading = useIsFileDownloading(folderDownloadId(folder));

  const { deleteFolder, isDeleting } = useDeleteWithProgress();
  const { isRenaming, showRenameDialog: openRenameDialog } = useRename();
  const currentPrefix = useDriveStore((state) => state.currentPrefix);
  const router = useRouter();

  const executeRename = () => {
    openRenameDialog(folder, 'folder', currentPrefix || '');
  };

  const executeDelete = async () => {
    const confirmDelete = await confirmAction({
      title: 'Delete folder forever?',
      description: `"${folder.name}" and everything inside it will be deleted forever. This action cannot be undone.`,
      confirmLabel: 'Delete forever',
      destructive: true,
    });

    if (confirmDelete) {
      try {
        await deleteFolder(folder);
      } catch (error) {
        console.error('Delete failed:', error);
      }
    }
  };

  // Selecting an item closes the menu on its own now, so these only decide
  // whether the credit warning stands between the click and the work.
  const handleRename = () => {
    if (shouldShowCreditWarning('folder-rename')) {
      setPendingAction('rename');
    } else {
      executeRename();
    }
  };

  const handleDelete = () => {
    if (shouldShowCreditWarning('folder-delete')) {
      setPendingAction('delete');
    } else {
      void executeDelete();
    }
  };

  // Straight from the click either way: see useFolderDownload.
  const handleDownload = () => {
    if (shouldShowFolderDownloadNotice()) {
      setShowDownloadNotice(true);
    } else {
      downloadFolder(folder);
    }
  };

  const handleDownloadNoticeConfirm = (dontShowAgain: boolean) => {
    if (dontShowAgain) setFolderDownloadNoticeShown(false);
    setShowDownloadNotice(false);
    downloadFolder(folder);
  };

  const handleCreditWarningConfirm = () => {
    if (pendingAction === 'rename') {
      executeRename();
    } else if (pendingAction === 'delete') {
      void executeDelete();
    }
    setPendingAction(null);
  };

  const actions = useMemo(() => {
    const defaultActions: FolderMenuAction[] = [
      {
        id: 'open',
        label: 'Open',
        icon: <FaFolderOpen className="h-4 w-4 shrink-0" />,
        onClick: () => {
          router.push(generateFolderUrl({ prefix: folder.Prefix }));
        },
      },
      {
        id: 'download',
        label: isDownloading ? 'Downloading...' : 'Download',
        icon: <Download className="h-4 w-4 shrink-0" />,
        disabled: isDownloading,
        onClick: handleDownload,
      },
      {
        id: 'rename',
        label: 'Rename',
        icon: <Edit3 className="h-4 w-4 shrink-0" />,
        disabled: isRenaming(folder.id || folder.Prefix || folder.name),
        onClick: handleRename,
      },
      {
        id: 'delete',
        label: isDeleting(folder.id || folder.Prefix || folder.name)
          ? 'Deleting...'
          : 'Delete forever',
        icon: <Trash2 className="h-4 w-4 shrink-0" />,
        variant: 'destructive' as const,
        disabled: isDeleting(folder.id || folder.Prefix || folder.name),
        onClick: handleDelete,
      },
    ];

    if (additionalActions.length === 0) {
      return defaultActions;
    }

    const insertIndex = defaultActions.findIndex(
      (action) => action.id === insertAdditionalActionsAfter
    );

    if (insertIndex === -1) {
      // If insertion point not found, append at the beginning
      return [...additionalActions, ...defaultActions];
    }

    return [
      ...defaultActions.slice(0, insertIndex + 1),
      ...additionalActions,
      ...defaultActions.slice(insertIndex + 1),
    ];
    // handleRename/handleDelete/handleDownload are redefined every render and only read state
    // through the hooks above, so listing them would rebuild this every time
    // without changing what it produces.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    folder,
    additionalActions,
    insertAdditionalActionsAfter,
    isRenaming,
    isDeleting,
    isDownloading,
    // The download reads the session through this; an old one would start
    // it with the keys of a bucket no longer open.
    downloadFolder,
    router,
  ]);

  const triggerNode = <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>;

  return (
    <>
      {/* modal={false}: a dropdown should not freeze the whole page. Each menu
          used to set document.body.style.overflow itself, which is half of the
          scroll locking mess in #86. */}
      <DropdownMenu modal={false} onOpenChange={onOpenChange}>
        {triggerLabel ? (
          <AriaLabel label={triggerLabel} position="top">
            {triggerNode}
          </AriaLabel>
        ) : (
          triggerNode
        )}

        {/* Beside the button rather than under it, since dropping below covers
            the rows underneath along with their own menu buttons.

            Asks for the right and lets Radix flip it to the left when there is
            no room, which is what the hand-rolled version worked out by hand:
            it tried `rect.right + padding` first and only used
            `rect.left - menuWidth - padding` when that ran off screen.
            `align="start"` lines the top up with the button, and Radix nudges
            it up or down to keep it in view. */}
        <DropdownMenuContent
          side="right"
          align="start"
          sideOffset={8}
          collisionPadding={8}
          className={`${menuContentClass} ${className}`}
          aria-label={`Actions for ${folder.name}`}
        >
          {actions.map((action, index) => (
            <React.Fragment key={action.id}>
              {index === actions.length - 1 && <DropdownMenuSeparator />}
              <DropdownMenuItem
                className={menuItemClass}
                variant={action.variant === 'destructive' ? 'destructive' : 'default'}
                disabled={action.disabled}
                onSelect={() => action.onClick?.(folder)}
              >
                <span className="shrink-0">{action.icon}</span>
                <span className="flex-1">{action.label}</span>
              </DropdownMenuItem>
            </React.Fragment>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      {showDownloadNotice && (
        <FolderDownloadNotice
          isOpen
          folderName={folder.name}
          onClose={() => setShowDownloadNotice(false)}
          onConfirm={handleDownloadNoticeConfirm}
        />
      )}

      {pendingAction && (
        <CreditWarningDialog
          isOpen
          onClose={() => setPendingAction(null)}
          onConfirm={handleCreditWarningConfirm}
          operationType={pendingAction === 'rename' ? 'folder-rename' : 'folder-delete'}
        />
      )}
    </>
  );
};
