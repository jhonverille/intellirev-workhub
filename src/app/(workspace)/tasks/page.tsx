"use client";

import { useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { BulkActions } from "@/components/workspace/bulk-actions";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Field } from "@/components/forms/field";
import { TaskForm } from "@/components/forms/task-form";
import { CollectionToolbar } from "@/components/workspace/collection-toolbar";
import { EntityActions } from "@/components/workspace/entity-actions";
import { FormDialog } from "@/components/workspace/form-dialog";
import {
  CalendarIcon,
  CheckIcon,
  CheckSquareIcon,
  FilterIcon,
  PlusIcon,
} from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionHeader } from "@/components/ui/section-header";
import { Select } from "@/components/ui/select";
import { Surface } from "@/components/ui/surface";
import { ScopeFilter, type Scope } from "@/components/workspace/scope-filter";
import { AttributionRow } from "@/components/workspace/attribution-row";
import { getTaskPriorityTone, getTaskStatusTone } from "@/lib/presentation";
import type { Task } from "@/lib/types";
import { filterMineOrAssigned } from "@/lib/visibility";
import { useWorkHub } from "@/lib/work-hub-store";
import { formatDate, isOverdue, safeLower, sortByUpdatedAt } from "@/lib/utils";

import { DetailDialog } from "@/components/workspace/detail-dialog";

export default function TasksPage() {
  const {
    data,
    user,
    canManageItem,
    canContributeTo,
    openItem,
    setOpenItem,
    createTask,
    updateTask,
    deleteItems,
    toggleTaskCompletion,
  } = useWorkHub();
  const [localSearch, setLocalSearch] = useState("");
  const [scope, setScope] = useState<Scope>("everyone");
  const [statusFilter, setStatusFilter] = useState("all");
  const [priorityFilter, setPriorityFilter] = useState("all");
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isBulkDeleteOpen, setIsBulkDeleteOpen] = useState(false);
  const [selectedDetailId, setSelectedDetailId] = useState<string | null>(null);

  const scopedTasks = scope === "mine" ? filterMineOrAssigned(data.tasks, user?.uid) : data.tasks;
  // An item chosen from search opens as soon as its page does.
  const detailId = selectedDetailId ?? (openItem?.type === "tasks" ? openItem.id : null);

  const query = safeLower(localSearch.trim());
  const tasks = sortByUpdatedAt(scopedTasks).filter((task) => {
    const matchesQuery = query
      ? [task.title, task.description]
          .join(" ")
          .toLocaleLowerCase()
          .includes(query)
      : true;
    const matchesStatus = statusFilter === "all" ? true : task.status === statusFilter;
    const matchesPriority =
      priorityFilter === "all" ? true : task.priority === priorityFilter;
    // Asking for finished tasks shows them, whatever the preference.
    const showCompleted =
      data.settings.preferences.showCompletedTasks || statusFilter === "done" || !task.completed;

    return matchesQuery && matchesStatus && matchesPriority && showCompleted;
  });
  const hasActiveFilters = Boolean(
    localSearch || scope !== "everyone" || statusFilter !== "all" || priorityFilter !== "all",
  );

  // Only what this member may delete can be ticked.
  const selectable = tasks.filter(canManageItem);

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
      setSelectedIds(new Set(selectable.map((t) => t.id)));
    }
  };

  const spacing = data.settings.preferences.compactMode ? "gap-3" : "gap-4";

  return (
    <div className="space-y-8">
      <SectionHeader
        eyebrow="Execution"
        title="Tasks"
        description="Track what is next, what is blocked, and what is finished without losing the shape of the day."
        action={
          <Button icon={<PlusIcon className="h-4 w-4" />} onClick={() => setIsCreateOpen(true)}>
            New task
          </Button>
        }
      />

      <CollectionToolbar
        searchValue={localSearch}
        onSearchChange={setLocalSearch}
        searchPlaceholder="Search title or description"
        totalLabel="task"
        totalCount={tasks.length}
        hasActiveFilters={hasActiveFilters}
        onReset={() => {
          setLocalSearch("");
          setScope("everyone");
          setStatusFilter("all");
          setPriorityFilter("all");
        }}
        filters={
          <>
            <ScopeFilter value={scope} onChange={setScope} />
            <Field label="Status">
              {(fieldProps) => (
                <Select
                  {...fieldProps}
                  value={statusFilter}
                  onChange={(event) => setStatusFilter(event.target.value)}
                >
                  <option value="all">All statuses</option>
                  <option value="to do">To do</option>
                  <option value="in progress">In progress</option>
                  <option value="blocked">Blocked</option>
                  <option value="done">Done</option>
                </Select>
              )}
            </Field>
            <Field label="Priority">
              {(fieldProps) => (
                <Select
                  {...fieldProps}
                  value={priorityFilter}
                  onChange={(event) => setPriorityFilter(event.target.value)}
                >
                  <option value="all">All priorities</option>
                  <option value="low">Low priority</option>
                  <option value="medium">Medium priority</option>
                  <option value="high">High priority</option>
                </Select>
              )}
            </Field>
          </>
        }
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

      {data.tasks.length === 0 ? (
        <EmptyState
          icon={<CheckSquareIcon className="h-5 w-5" />}
          title="No tasks yet"
          description="Start with one clear next action. The rest of the system gets easier once something real is on the board."
          action={
            <Button icon={<PlusIcon className="h-4 w-4" />} onClick={() => setIsCreateOpen(true)}>
              Create your first task
            </Button>
          }
        />
      ) : tasks.length === 0 && !hasActiveFilters ? (
        <EmptyState
          icon={<CheckSquareIcon className="h-5 w-5" />}
          title="Everything is done"
          description="Your settings hide completed tasks. Choose Done under Status to see them."
        />
      ) : tasks.length === 0 ? (
        <EmptyState
          icon={<FilterIcon className="h-5 w-5" />}
          title="No tasks match these filters"
          description="Try clearing a filter or broadening the search to bring hidden tasks back into view."
        />
      ) : (
        <div className={`grid ${spacing}`}>
          {tasks.map((task) => {
            const project = data.projects.find((item) => item.id === task.projectId);

            return (
              <Surface
                key={task.id}
                className="p-5 cursor-pointer hover:border-[var(--accent)] transition-colors duration-200"
                onClick={(e) => {
                  if (
                    (e.target as HTMLElement).closest("button") ||
                    (e.target as HTMLElement).closest("input[type='checkbox']") ||
                    (e.target as HTMLElement).closest("a")
                  ) {
                    return;
                  }
                  setSelectedDetailId(task.id);
                }}
              >
                <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                  <div className="flex flex-1 gap-4">
                    <div className="flex flex-col items-center gap-3 mt-1" onClick={(e) => e.stopPropagation()}>
                      {canManageItem(task) && (
                        <Checkbox
                          checked={selectedIds.has(task.id)}
                          onChange={() => toggleSelection(task.id)}
                          aria-label={`Select ${task.title}`}
                        />
                      )}
                      <button
                        onClick={() => toggleTaskCompletion(task.id)}
                        aria-pressed={task.completed}
                        disabled={!canContributeTo(task)}
                        className={`disabled:cursor-not-allowed disabled:opacity-50 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border ${
                          task.completed
                            ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-foreground)]"
                            : "border-[var(--muted)] bg-[var(--surface-strong)] text-[var(--muted)] enabled:hover:border-[var(--accent)] enabled:hover:text-[var(--accent)]"
                        }`}
                        aria-label={task.completed ? "Mark incomplete" : "Mark complete"}
                        title={task.completed ? "Mark incomplete" : "Mark complete"}
                      >
                        <CheckIcon className="h-4 w-4" />
                      </button>
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-lg font-semibold text-[var(--foreground)]">
                          {task.title}
                        </h2>
                        <Badge tone={getTaskStatusTone(task.status)}>{task.status}</Badge>
                        <Badge tone={getTaskPriorityTone(task.priority)}>
                          {task.priority}
                        </Badge>
                        {project ? <Badge tone="neutral">{project.name}</Badge> : null}
                      </div>

                      <p className="mt-3 text-sm leading-6 text-[var(--muted)]">
                        {task.description || "No extra context yet."}
                      </p>

                      <div className="mt-4 flex flex-wrap items-center gap-3 text-sm text-[var(--muted)]">
                        <span className="inline-flex items-center gap-2">
                          <CalendarIcon className="h-4 w-4" />
                          {task.dueDate ? formatDate(task.dueDate) : "No due date"}
                        </span>
                        {isOverdue(task.dueDate) && !task.completed ? (
                          <span className="rounded-full bg-[var(--danger-soft)] px-3 py-1 text-xs font-semibold text-[var(--danger)]">
                            Overdue
                          </span>
                        ) : null}
                        {task.assigneeIds?.length > 0 && (
                          <span className="rounded-full bg-[var(--surface-strong)] px-2 py-0.5 text-[10px] font-semibold">
                            {task.assigneeIds.length} Assignee{task.assigneeIds.length > 1 ? "s" : ""}
                          </span>
                        )}
                      </div>

                      <AttributionRow
                        ownerId={task.ownerId}
                        assigneeIds={task.assigneeIds}
                        createdAt={task.createdAt}
                        isPrivate={task.visibility === "private"}
                        members={data.members || {}}
                      />
                    </div>
                  </div>

                  <div onClick={(e) => e.stopPropagation()}>
                    <EntityActions
                      onEdit={() => setEditingTask(task)}
                      onDelete={() => {
                        setSelectedIds(new Set([task.id]));
                        setIsBulkDeleteOpen(true);
                      }}
                      canEdit={canManageItem(task)}
                    />
                  </div>
                </div>
              </Surface>
            );
          })}
        </div>
      )}

      <BulkActions
        selectedCount={selectedIds.size}
        onClear={() => setSelectedIds(new Set())}
        onDelete={() => setIsBulkDeleteOpen(true)}
        noun="task"
      />

      <FormDialog
        open={isCreateOpen}
        mode="create"
        noun="task"
        createDescription="Add a task with enough detail to make the next move obvious."
        editDescription="Update status, due date, or details without losing context."
        onClose={() => setIsCreateOpen(false)}
      >
        <TaskForm
          projects={data.projects}
          members={Object.values(data.members || {})}
          onSubmit={(value) => {
            createTask(value);
            setIsCreateOpen(false);
          }}
          onCancel={() => setIsCreateOpen(false)}
        />
      </FormDialog>

      <FormDialog
        open={Boolean(editingTask)}
        mode="edit"
        noun="task"
        createDescription="Add a task with enough detail to make the next move obvious."
        editDescription="Update status, due date, or details without losing context."
        onClose={() => setEditingTask(null)}
      >
        {editingTask ? (
          <TaskForm
            initialValue={editingTask}
            projects={data.projects}
            members={Object.values(data.members || {})}
            onSubmit={(value) => {
              updateTask(editingTask.id, value);
              setEditingTask(null);
            }}
            onCancel={() => setEditingTask(null)}
          />
        ) : null}
      </FormDialog>

      <ConfirmDialog
        open={isBulkDeleteOpen}
        title={`Delete ${selectedIds.size === 1 ? "task" : "tasks"}`}
        description={`Are you sure you want to delete ${
          selectedIds.size === 1 ? "this task" : `${selectedIds.size} tasks`
        }?`}
        onCancel={() => {
          setIsBulkDeleteOpen(false);
          if (selectedIds.size === 1) setSelectedIds(new Set());
        }}
        onConfirm={() => {
          deleteItems("tasks", Array.from(selectedIds));
          setSelectedIds(new Set());
          setIsBulkDeleteOpen(false);
        }}
      />

      <DetailDialog
        open={Boolean(detailId)}
        onClose={() => {
          setSelectedDetailId(null);
          setOpenItem(null);
        }}
        itemType="task"
        itemId={detailId}
      />
    </div>
  );
}
