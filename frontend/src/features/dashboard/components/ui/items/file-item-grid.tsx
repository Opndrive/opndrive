import { useState } from 'react';
import { FileIcon } from '@/shared/components/icons/file-icons';
import { HiOutlineDotsVertical, HiOutlineCheck } from 'react-icons/hi';
import { FaUserAlt, FaRegCircle } from 'react-icons/fa';
import { FileThumbnailWithImage } from './file-thumbnail-with-image';
import { FileExtension, FileItem, FileMenuAction } from '@/features/dashboard/types/file';
import type { Folder } from '@/features/dashboard/types/folder';
import { FileOverflowMenu } from '../menus/file-overflow-menu';
import { formatTimeWithTooltip } from '@/shared/utils/time-utils';
import { useFilePreviewActions } from '@/hooks/use-file-preview-actions';
import { getEffectiveExtension } from '@/config/file-extensions';
import { useMultiSelectStore } from '../../../stores/use-multi-select-store';
import { getItemKeyIntent, opensMenuOnKey } from './item-keyboard';
import { isFile } from '@/shared/utils/drive-item';
import { ignoringPortals } from '@/shared/components/ui/popup-layer';

interface FileItemGridProps {
  file: FileItem;
  allFiles?: FileItem[]; // For navigation between files
  /**
   * What a shift-click range is sliced from, when it is more than the files:
   * in the drive's grid, folders then files. `allFiles` stays the files alone,
   * because the preview arrows through it.
   */
  rangeItems?: (FileItem | Folder)[];
  _onAction?: (action: string, file: FileItem) => void;
  index?: number; // For shift-select range
  additionalActions?: FileMenuAction[]; // Additional menu actions
  insertAdditionalActionsAfter?: string; // Where to insert additional actions
}

export function FileItemGrid({
  file,
  allFiles = [],
  rangeItems,
  _onAction,
  index = 0,
  additionalActions,
  insertAdditionalActionsAfter,
}: FileItemGridProps) {
  const range = rangeItems ?? allFiles;
  const { openFilePreview } = useFilePreviewActions();
  const { selectItem, isSelected, getSelectionCount } = useMultiSelectStore();

  const selected = isSelected(file);
  const hasSelection = getSelectionCount() > 0;

  // Long press detection for mobile
  const [pressTimer, setPressTimer] = useState<NodeJS.Timeout | null>(null);
  const [isLongPress, setIsLongPress] = useState(false);

  /**
   * Selecting runs on pointer down rather than click, because that is when the
   * menu itself opens: Radix's trigger calls onOpenToggle from onPointerDown.
   * Selecting on click left the multi-select bar trailing the menu by the whole
   * length of the press - the menu was already unfolding while the row was
   * still unselected.
   *
   * Not on touch. There a tap opens an item and selection sits behind a long
   * press, and once anything is selected a tap selects instead of opening - so
   * selecting here would quietly change what every later tap does.
   */
  const handleMenuPointerDown = (event: React.PointerEvent) => {
    // The same guard Radix puts on its own trigger. A secondary click, or a
    // macOS ctrl-click, does not open the menu, so it must not select either.
    if (event.button !== 0 || event.ctrlKey) return;

    const isTouchDevice = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    if (!isTouchDevice) {
      selectItem(file, index, false, false, range);
    }
  };

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (!opensMenuOnKey(event)) return;

    selectItem(file, index, false, false, range);
  };

  const handleMenuClick = (event: React.MouseEvent) => {
    // Still load-bearing after the selection moved off it: the row opens the
    // item on click, so the click that opened the menu must not reach it.
    event.stopPropagation();
  };

  const handleTouchStart = () => {
    setIsLongPress(false);
    const timer = setTimeout(() => {
      setIsLongPress(true);
      // Trigger selection on long press - start selection mode with ctrlKey=true to toggle/add
      selectItem(file, index, true, false, range); // true = toggle/add to selection
      // Haptic feedback if available (wrapped in try-catch to avoid console errors)
      try {
        if (navigator.vibrate) {
          navigator.vibrate(50);
        }
      } catch (e) {
        // Silently ignore vibration errors
        console.error('Vibration error:', e);
      }
    }, 500); // 500ms for long press
    setPressTimer(timer);
  };

  const handleTouchEnd = () => {
    if (pressTimer) {
      clearTimeout(pressTimer);
      setPressTimer(null);
    }
  };

  const handleFileClick = (event: React.MouseEvent) => {
    // On mobile (touch devices), use different logic
    const isTouchDevice = 'ontouchstart' in window || navigator.maxTouchPoints > 0;

    if (isTouchDevice) {
      // Mobile: If there's a selection, add to it (toggle like Ctrl+Click)
      if (hasSelection) {
        event.preventDefault();
        event.stopPropagation();
        selectItem(file, index, true, false, range); // true = toggle/add to selection
        setIsLongPress(false);
        return; // Stop here, don't open file
      }

      // If this was a long press, don't open file
      if (isLongPress) {
        event.preventDefault();
        event.stopPropagation();
        setIsLongPress(false);
        return;
      }

      // No selection and not a long press - open file
      if (isFile(file)) {
        openFilePreview(file, allFiles);
      }
      setIsLongPress(false);
    } else {
      // Desktop: Single click to select
      selectItem(file, index, event.ctrlKey || event.metaKey, event.shiftKey, range);
    }
  };

  const handleDoubleClick = () => {
    // Only open preview for non-folder items on double click (desktop only)
    const isTouchDevice = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    if (!isTouchDevice && isFile(file)) {
      openFilePreview(file, allFiles);
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const intent = getItemKeyIntent(event);
    if (!intent) return;

    // Space would scroll the page otherwise
    event.preventDefault();

    if (intent === 'select') {
      selectItem(file, index, event.ctrlKey || event.metaKey, event.shiftKey, range);
      return;
    }

    if (isFile(file)) {
      openFilePreview(file, allFiles);
    }
  };

  const timeInfo = formatTimeWithTooltip(file.lastModified);

  return (
    <div
      data-file-item
      role="button"
      tabIndex={0}
      aria-label={`${file.name}, file${selected ? ', selected' : ''}`}
      /* overflow-hidden because the thumbnail is a square box sitting flush in
         the top corners, so without it the card's radius is only on the
         background and the image paints straight over the curve. It shows up
         worst when selected, where the outline traces a clean rounded corner
         and the image crosses it. The grid skeleton already draws its
         placeholder with rounded-t-lg, which is the shape being matched here.
         Nothing else is clipped by this: the focus ring is a box-shadow and
         the selected outline is drawn outside the border box, and the overflow
         menu portals out to the body. */
      className="group relative overflow-hidden rounded-lg bg-secondary/50 hover:bg-secondary/80 transition-all cursor-pointer select-none focus-visible:ring-2 focus-visible:ring-primary"
      style={{
        outline: selected ? '2px solid var(--primary)' : 'none',
        background: selected ? 'var(--accent)' : undefined,
      }}
      // The row renders its own menu and the dialogs that open from it, so
      // React bubbles their events here. Only the row's own count.
      onClick={ignoringPortals(handleFileClick)}
      onDoubleClick={ignoringPortals(handleDoubleClick)}
      onKeyDown={handleKeyDown}
      onTouchStart={ignoringPortals(handleTouchStart)}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
    >
      {/* Selection indicator - show circle when selection mode is active */}
      {hasSelection &&
        (selected ? (
          <div
            className="absolute top-2 left-2 z-10 w-6 h-6 rounded-full flex items-center justify-center"
            style={{
              background: 'var(--primary)',
              color: 'var(--primary-foreground)',
            }}
          >
            <HiOutlineCheck size={16} />
          </div>
        ) : (
          <div className="absolute top-2 left-2 z-10">
            <FaRegCircle className="w-6 h-6 text-muted-foreground" />
          </div>
        ))}
      <FileThumbnailWithImage
        extension={getEffectiveExtension(file.name, file.extension).extension as FileExtension}
        filename={getEffectiveExtension(file.name, file.extension).filename}
        name={file.name}
        file={file}
      />

      <div className="p-3">
        <div className="flex items-start justify-between gap-2 mb-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {(() => {
              const { extension, filename } = getEffectiveExtension(file.name, file.extension);

              return (
                <FileIcon
                  extension={extension as FileExtension}
                  filename={filename}
                  className="h-4 w-4 flex-shrink-0"
                />
              );
            })()}
            <span className="text-sm font-medium text-foreground truncate">{file.name}</span>
          </div>

          <FileOverflowMenu
            file={file}
            allFiles={allFiles}
            additionalActions={additionalActions}
            insertAdditionalActionsAfter={insertAdditionalActionsAfter}
            triggerLabel="More actions"
            trigger={
              <button
                className="p-1 rounded-full cursor-pointer hover:bg-secondary/80 transition-colors"
                aria-label={`More actions for ${file.name}`}
                onPointerDown={handleMenuPointerDown}
                onKeyDown={handleMenuKeyDown}
                onClick={handleMenuClick}
              >
                <HiOutlineDotsVertical size={18} className=" text-muted-foreground" />
              </button>
            }
          />
        </div>

        <div className="space-y-1">
          {/* Top row: Owner and time */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="h-4 w-4 rounded-full bg-card-foreground/70 flex items-center justify-center">
                <FaUserAlt size={8} className="text-background" />
              </div>
              <span className="text-xs text-muted-foreground truncate">me</span>
            </div>
            <span className="text-xs text-muted-foreground truncate" title={timeInfo.tooltip}>
              {timeInfo.display}
            </span>
          </div>

          {/* Bottom row: File size - subtle and minimal */}
          <div className="flex justify-center">
            <span className="text-xs text-muted-foreground/70">
              {file.size.value} {file.size.unit}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
