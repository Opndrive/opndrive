'use client';

import { useState, Fragment, useEffect } from 'react';
import { LayoutToggle } from '@/features/dashboard/components/ui/layout-toggle';
import { useCurrentLayout } from '@/hooks/use-current-layout';
import type { FileItem } from '@/features/dashboard/types/file';
import { FileItemGrid, FileItemList, FileItemMobile } from '../../ui';
import { cn } from '@/shared/utils/utils';
import { ProcessedDragData } from '@/features/upload/types/folder-upload-types';
import { AriaLabel } from '@/shared/components/custom-aria-label';
import { useMultiSelectStore } from '../../../stores/use-multi-select-store';
import { useListingDrop } from '@/features/dashboard/hooks/use-listing-drop';
import { keyBelongsToPopup } from '@/shared/components/ui/popup-layer';

interface SuggestedFilesProps {
  files: FileItem[];
  onFileClick?: (file: FileItem) => void;
  onFileAction?: (action: string, file: FileItem) => void;
  onViewMore?: () => void;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  className?: string;
  hideTitle?: boolean;
  onFilesDropped?: (processedData: ProcessedDragData) => void;
  /**
   * What this section is called.
   *
   * These components were written for Home and then reused wholesale by My
   * Drive, heading and all - so the browse tree announced the literal contents
   * of a bucket as "Suggested files". Nothing about a folder listing is a
   * suggestion. Home keeps the suggesting; browse passes its own plain label.
   */
  title?: string;
  /**
   * A line beside the title, saying what the suggestions were drawn from when
   * that is not the whole folder.
   */
  note?: string;
  /**
   * Leave the layout toggle to whichever section leads the page.
   *
   * This table owned it in both layouts, and in grid it is the second section,
   * so switching from list to grid moved the toggle down past the whole folder
   * grid - out from under the pointer that had just clicked it. In grid the
   * folders section renders it instead; here it would be a second copy.
   */
  hideLayoutToggle?: boolean;
}

export function SuggestedFiles({
  files,
  onFileClick,
  onFileAction,
  onViewMore,
  hasMore = false,
  isLoadingMore = false,
  className = '',
  hideTitle = false,
  onFilesDropped,
  title = 'Suggested files',
  note,
  hideLayoutToggle = false,
}: SuggestedFilesProps) {
  const { layout } = useCurrentLayout();
  const [isExpanded, setIsExpanded] = useState(true);
  const { clearSelection } = useMultiSelectStore();
  const {
    isDropTarget,
    onDragOver: handleDragOver,
    onDrop: handleDrop,
  } = useListingDrop(onFilesDropped);

  // Escape clears the selection, unless it was for a popup: closing a dialog
  // must not also drop the selection the dialog was about.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !keyBelongsToPopup(e)) {
        clearSelection();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [clearSelection]);

  const toggleExpanded = () => {
    setIsExpanded(!isExpanded);
  };

  const handleFileClick = (file: FileItem) => {
    onFileClick?.(file);
  };

  const handleFileAction = (action: string, file: FileItem) => {
    onFileAction?.(action, file);
  };

  if (files.length === 0) {
    return (
      <div
        className={cn(`w-full ${className} transition-all duration-200 relative text-center`)}
        style={{ minHeight: '300px' }}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
      >
        {isDropTarget ? (
          <div className="pointer-events-none absolute inset-0 z-10 rounded-lg border-2 border-dashed border-primary bg-primary/5" />
        ) : null}

        {/* An empty directory still gets the layout control. Without it, opening
            one in grid view left no way back to list until the user navigated
            somewhere with contents. */}
        {hideLayoutToggle ? null : (
          <div className="relative z-20 flex min-h-9 items-center justify-end mb-3">
            <LayoutToggle />
          </div>
        )}

        <div className="flex flex-col items-center justify-center h-full py-16">
          <div className="w-16 h-16 mb-4 rounded-full bg-muted/30 flex items-center justify-center">
            <svg
              className="w-8 h-8 text-muted-foreground"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={1.5}
                d="M9 13h6m-3-3v6m5 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
              />
            </svg>
          </div>
          <p className="text-muted-foreground text-sm">No files in this folder</p>
          <p className="text-muted-foreground text-sm mt-2">Drag and drop files here to upload</p>
        </div>
      </div>
    );
  }

  return (
    <div
      className={cn(`w-full ${className} transition-all duration-200 relative`)}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      {/* Behind the rows, not over them: a folder highlighting itself as the
          drop target has to stay legible through this. */}
      {isDropTarget ? (
        <div className="pointer-events-none absolute inset-0 rounded-lg border-2 border-dashed border-primary bg-primary/5" />
      ) : null}
      {/* min-h-9 is the heading button's height, held whether or not there is a
          heading, so the layout toggle sits at the same y in both layouts. */}
      {!hideTitle ? (
        <div className="flex min-h-9 items-center justify-between mb-3">
          <div className="flex min-w-0 items-center gap-2">
            <AriaLabel label={`${title} - Click to expand/collapse`} position="top">
              <button
                className="
                flex items-center cursor-pointer gap-2 p-2
                text-sm font-medium text-foreground
                hover:bg-secondary/80 rounded-lg
                transition-colors duration-200
              "
                onClick={toggleExpanded}
                aria-expanded={isExpanded}
                aria-controls="suggested-files-content"
              >
                <svg
                  className={`w-4 h-4 transition-transform duration-200 ${isExpanded ? 'rotate-90' : 'rotate-0'}`}
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M9 5l7 7-7 7"
                  />
                </svg>
                {title}
              </button>
            </AriaLabel>
            {note ? <span className="truncate text-xs text-muted-foreground">{note}</span> : null}
          </div>

          {isExpanded && !hideLayoutToggle ? <LayoutToggle /> : null}
        </div>
      ) : (
        <div className="flex min-h-9 items-center justify-end mb-3">
          {hideLayoutToggle ? null : <LayoutToggle />}
        </div>
      )}

      {(hideTitle || isExpanded) && (
        <div id="suggested-files-content">
          {layout === 'grid' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {files.map((file, index) => (
                <FileItemGrid
                  key={file.Key}
                  file={file}
                  allFiles={files}
                  _onAction={handleFileAction}
                  index={index}
                />
              ))}
            </div>
          ) : (
            <div>
              <div className="hidden sm:block space-y-1">
                <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10 xl:grid-cols-12 gap-2 sm:gap-3 lg:gap-4 px-3 sm:px-4 py-3.5 text-sm font-medium text-muted-foreground border-b border-border/50">
                  <div className="col-span-2 sm:col-span-3 md:col-span-4 lg:col-span-4 xl:col-span-4">
                    Name
                  </div>
                  <div className="hidden sm:block sm:col-span-2 md:col-span-2 lg:col-span-3 xl:col-span-3">
                    Last Opened
                  </div>
                  <div className="hidden lg:block lg:col-span-2 xl:col-span-2">Owner</div>
                  <div className="hidden xl:block xl:col-span-2">Size</div>
                  <div className="col-span-2 sm:col-span-1 md:col-span-2 lg:col-span-1 xl:col-span-1"></div>
                </div>

                {files.map((file, index) => (
                  <Fragment key={file.Key}>
                    <FileItemList
                      file={file}
                      allFiles={files}
                      _onAction={handleFileAction}
                      index={index}
                    />
                    {index < files.length - 1 && (
                      <div className="mx-4" aria-hidden="true">
                        <div className="h-px bg-gradient-to-r from-transparent via-border/40 to-transparent" />
                      </div>
                    )}
                  </Fragment>
                ))}
              </div>

              <div className="sm:hidden">
                <div className="px-4 py-2 text-xs font-medium text-muted-foreground border-b border-border/50">
                  Files
                </div>
                <div className="divide-y divide-border/30">
                  {files.map((file, index) => (
                    <FileItemMobile
                      key={file.Key}
                      file={file}
                      allFiles={files}
                      index={index}
                      onFileClick={handleFileClick}
                      _onAction={handleFileAction}
                    />
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {(hideTitle || isExpanded) && hasMore && (
        <div className="mt-4 text-center">
          <button
            onClick={onViewMore}
            disabled={isLoadingMore}
            className="px-4 py-2 text-sm cursor-pointer font-medium text-primary hover:bg-primary/20  hover:rounded-2xl  duration-200 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isLoadingMore ? 'Loading...' : 'View More Files'}
          </button>
        </div>
      )}
    </div>
  );
}
