"use client";

import { TrashIcon, XIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Surface } from "@/components/ui/surface";
import { motion, AnimatePresence } from "framer-motion";
import { useWorkHub } from "@/lib/work-hub-store";
import { cn } from "@/lib/utils";

type BulkActionsProps = {
  selectedCount: number;
  onClear: () => void;
  onDelete: () => void;
  noun: string;
};

export function BulkActions({
  selectedCount,
  onClear,
  onDelete,
  noun,
}: BulkActionsProps) {
  const { lastDeletion } = useWorkHub();

  return (
    <AnimatePresence>
      {selectedCount > 0 && (
        <motion.div
          initial={{ y: 100, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 100, opacity: 0 }}
          className={cn(
            "fixed left-1/2 z-50 w-max max-w-[calc(100vw-1rem)] -translate-x-1/2",
            // Clear of the Undo message, which sits at the bottom.
            lastDeletion ? "bottom-28" : "bottom-8",
          )}
        >
          <Surface className="flex items-center gap-3 px-4 py-4 shadow-2xl sm:gap-6 sm:px-6">
            <div className="flex items-center gap-3 border-r border-[var(--line)] pr-3 sm:pr-6">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--accent)] text-xs font-bold text-[var(--accent-foreground)]">
                {selectedCount}
              </span>
              <span className="sr-only text-sm font-medium text-[var(--foreground)] sm:not-sr-only">
                {noun}{selectedCount === 1 ? "" : "s"} selected
              </span>
            </div>

            <div className="flex items-center gap-2">
              <Button
                variant="primary"
                size="sm"
                className="bg-[var(--danger)] hover:bg-[var(--danger-strong)] border-none"
                icon={<TrashIcon className="h-4 w-4" />}
                onClick={onDelete}
              >
                Delete {selectedCount === 1 ? "item" : "items"}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                icon={<XIcon className="h-4 w-4" />}
                onClick={onClear}
              >
                Cancel
              </Button>
            </div>
          </Surface>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
