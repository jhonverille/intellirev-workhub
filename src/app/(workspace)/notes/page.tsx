"use client";

import { useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { BulkActions } from "@/components/workspace/bulk-actions";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { NoteForm } from "@/components/forms/note-form";
import { CollectionToolbar } from "@/components/workspace/collection-toolbar";
import { EntityActions } from "@/components/workspace/entity-actions";
import { FormDialog } from "@/components/workspace/form-dialog";
import {
  FilterIcon,
  NoteIcon,
  PlusIcon,
} from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionHeader } from "@/components/ui/section-header";
import { Surface } from "@/components/ui/surface";
import { Markdown } from "@/components/ui/markdown";
import type { Note } from "@/lib/types";
import { filterMineOrAssigned } from "@/lib/visibility";
import { useWorkHub } from "@/lib/work-hub-store";
import { formatDate, safeLower, sortByUpdatedAt } from "@/lib/utils";
import { ScopeFilter, type Scope } from "@/components/workspace/scope-filter";
import { AttributionRow } from "@/components/workspace/attribution-row";

import { DetailDialog } from "@/components/workspace/detail-dialog";

export default function NotesPage() {
  const {
    data,
    user,
    canManageItem,
    openItem,
    setOpenItem,
    createNote,
    updateNote,
    deleteItems,
  } = useWorkHub();
  const members = Object.values(data.members || {}).filter(m => m.uid !== user?.uid);
  const [localSearch, setLocalSearch] = useState("");
  const [scope, setScope] = useState<Scope>("everyone");
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [editingNote, setEditingNote] = useState<Note | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  // What the delete dialog is asking about: one item, or everything ticked.
  const [idsToDelete, setIdsToDelete] = useState<string[] | null>(null);
  const [selectedDetailId, setSelectedDetailId] = useState<string | null>(null);

  const scopedNotes = scope === "mine" ? filterMineOrAssigned(data.notes, user?.uid) : data.notes;
  // An item chosen from search opens as soon as its page does.
  const detailId = selectedDetailId ?? (openItem?.type === "notes" ? openItem.id : null);

  const query = safeLower(localSearch.trim());
  const notes = sortByUpdatedAt(scopedNotes).filter((note) => {
    const haystack = [note.title, note.content, note.tags.join(" ")].join(" ");
    return query ? haystack.toLocaleLowerCase().includes(query) : true;
  });

  // Only what this member may delete can be ticked.
  const selectable = notes.filter(canManageItem);

  const toggleSelection = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    setSelectedIds(next);
  };

  const toggleAll = () => {
    if (selectedIds.size === selectable.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(selectable.map((n) => n.id)));
    }
  };

  return (
    <div className="space-y-8">
      <SectionHeader
        eyebrow="Reference"
        title="Notes"
        description="Capture ideas, decisions, and useful context in a format that stays easy to revisit."
        action={
          <Button icon={<PlusIcon className="h-4 w-4" />} onClick={() => setIsCreateOpen(true)}>
            New note
          </Button>
        }
      />

      <CollectionToolbar
        searchValue={localSearch}
        onSearchChange={setLocalSearch}
        searchPlaceholder="Search titles, content, or tags"
        totalLabel="note"
        totalCount={notes.length}
        hasActiveFilters={Boolean(localSearch || scope !== "everyone")}
        onReset={() => {
          setLocalSearch("");
          setScope("everyone");
        }}
        filters={<ScopeFilter value={scope} onChange={setScope} />}
      />

      {selectable.length > 0 && (
        <div className="flex items-center gap-2 px-1">
          <Checkbox
            checked={selectedIds.size === selectable.length}
            onChange={toggleAll}
            aria-label="Select all"
          />
          <span className="text-sm font-medium text-[var(--muted)]">Select all you can delete</span>
        </div>
      )}

      {data.notes.length === 0 ? (
        <EmptyState
          icon={<NoteIcon className="h-5 w-5" />}
          title="No notes yet"
          description="Keep reusable ideas, questions, and context close to the work instead of spread across tabs and documents."
          action={
            <Button icon={<PlusIcon className="h-4 w-4" />} onClick={() => setIsCreateOpen(true)}>
              Create your first note
            </Button>
          }
        />
      ) : notes.length === 0 ? (
        <EmptyState
          icon={<FilterIcon className="h-5 w-5" />}
          title="No notes match these filters"
          description="Try fewer keywords, search for a tag, or show everyone's notes."
        />
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          {notes.map((note) => (
            <Surface
              key={note.id}
              className="p-5 cursor-pointer hover:border-[var(--accent)] transition-colors duration-200"
              onClick={(e) => {
                if (
                  (e.target as HTMLElement).closest("button") ||
                  (e.target as HTMLElement).closest("input[type='checkbox']") ||
                  (e.target as HTMLElement).closest("a")
                ) {
                  return;
                }
                setSelectedDetailId(note.id);
              }}
            >
              <div className="flex items-start justify-between gap-4">
                <div className="flex gap-4">
                  <div className="pt-1" onClick={(e) => e.stopPropagation()}>
                    {canManageItem(note) && (
                      <Checkbox
                        checked={selectedIds.has(note.id)}
                        onChange={() => toggleSelection(note.id)}
                        aria-label={`Select ${note.title}`}
                      />
                    )}
                  </div>
                  <div className="space-y-3">
                    <div>
                      <h2 className="mb-1 text-2xl text-[var(--foreground)]">{note.title}</h2>
                      <p className="mt-1 text-sm text-[var(--muted)]">
                        Updated {formatDate(note.updatedAt)}
                      </p>
                    </div>
                    <Markdown 
                      content={note.content} 
                      className="text-sm leading-7 text-[var(--muted)]" 
                    />
                    <div className="flex flex-wrap gap-2">
                      {note.tags.length ? (
                        note.tags.map((tag) => (
                          <Badge key={tag} tone="accent">
                            {tag}
                          </Badge>
                        ))
                      ) : (
                        <Badge tone="neutral">No tags</Badge>
                      )}
                    </div>

                    <AttributionRow
                      ownerId={note.ownerId}
                      assigneeIds={note.assigneeIds}
                      createdAt={note.createdAt}
                      isPrivate={note.visibility === "private"}
                      members={data.members || {}}
                    />
                  </div>
                </div>

                <div onClick={(e) => e.stopPropagation()}>
                  <EntityActions
                    onEdit={() => setEditingNote(note)}
                    onDelete={() => setIdsToDelete([note.id])}
                    canEdit={canManageItem(note)}
                  />
                </div>
              </div>
            </Surface>
          ))}
        </div>
      )}

      <BulkActions
        selectedCount={selectedIds.size}
        onClear={() => setSelectedIds(new Set())}
        onDelete={() => setIdsToDelete(Array.from(selectedIds))}
        noun="note"
      />

      <FormDialog
        open={isCreateOpen}
        mode="create"
        noun="note"
        createDescription="Write it once in a place you can quickly come back to."
        editDescription="Keep the note readable and easy to search later."
        size="lg"
        onClose={() => setIsCreateOpen(false)}
      >
        <NoteForm
          members={members}
          onSubmit={(value) => {
            createNote(value);
            setIsCreateOpen(false);
          }}
          onCancel={() => setIsCreateOpen(false)}
        />
      </FormDialog>

      <FormDialog
        open={Boolean(editingNote)}
        mode="edit"
        noun="note"
        createDescription="Write it once in a place you can quickly come back to."
        editDescription="Keep the note readable and easy to search later."
        size="lg"
        onClose={() => setEditingNote(null)}
      >
        {editingNote ? (
          <NoteForm
            initialValue={editingNote}
            members={members}
            onSubmit={(value) => {
              updateNote(editingNote.id, value);
              setEditingNote(null);
            }}
            onCancel={() => setEditingNote(null)}
          />
        ) : null}
      </FormDialog>

      <ConfirmDialog
        open={idsToDelete !== null}
        title={`Delete ${idsToDelete?.length === 1 ? "note" : "notes"}`}
        description={`Are you sure you want to delete ${
          idsToDelete?.length === 1 ? "this note" : `${idsToDelete?.length} notes`
        }?`}
        onCancel={() => setIdsToDelete(null)}
        onConfirm={() => {
          if (!idsToDelete) return;
          deleteItems("notes", idsToDelete);
          setSelectedIds(new Set([...selectedIds].filter((id) => !idsToDelete.includes(id))));
          setIdsToDelete(null);
        }}
      />

      <DetailDialog
        open={Boolean(detailId)}
        onClose={() => {
          setSelectedDetailId(null);
          setOpenItem(null);
        }}
        itemType="note"
        itemId={detailId}
      />
    </div>
  );
}
