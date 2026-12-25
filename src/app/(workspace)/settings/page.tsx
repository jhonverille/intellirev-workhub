"use client";

import { useRef, useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Field } from "@/components/forms/field";
import { DownloadIcon, UploadIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { SectionHeader } from "@/components/ui/section-header";
import { Select } from "@/components/ui/select";
import { Surface } from "@/components/ui/surface";
import { Toggle } from "@/components/ui/toggle";
import type { WorkspaceData, WorkspaceSettings } from "@/lib/types";
import { useWorkHub } from "@/lib/work-hub-store";

export default function SettingsPage() {
  const { data, userRole, updateSettings, importData, isLoaded } = useWorkHub();

  return (
    <SettingsEditor
      key={data.id}
      data={data}
      onSave={updateSettings}
      canImport={userRole === "owner"}
      isLoaded={isLoaded}
      onImport={importData}
    />
  );
}

function SettingsEditor({
  data,
  onSave,
  canImport,
  isLoaded,
  onImport,
}: {
  data: WorkspaceData;
  onSave: (value: WorkspaceSettings) => void;
  /** An import changes the workspace for everyone, so only its owner may. */
  canImport: boolean;
  isLoaded: boolean;
  onImport: (value: WorkspaceData) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Null until something is changed here, so the form follows the saved settings.
  const [draft, setDraft] = useState<WorkspaceSettings | null>(null);
  const form = draft ?? data.settings;
  const setForm = (change: (current: WorkspaceSettings) => WorkspaceSettings) => setDraft(change(form));
  const [saved, setSaved] = useState(false);
  const [pendingImport, setPendingImport] = useState<WorkspaceData | null>(null);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const hasChanges = JSON.stringify(form) !== JSON.stringify(data.settings);

  return (
    <div className="space-y-8">
      <SectionHeader
        eyebrow="Preferences"
        title="Settings"
        description="Your theme and list preferences, and a copy of your data."
      />

      <div className="grid gap-6 xl:grid-cols-2 xl:items-start">
        <Surface className="p-6">
          <h2 className="text-3xl text-[var(--foreground)]">
            Preferences
          </h2>
          <p className="mt-1 text-sm text-[var(--muted)]">
            These apply only to you, in this workspace, on every device you sign in on.
          </p>

          <div className="mt-6 space-y-5">
            <Field label="Theme preference">
              {(fieldProps) => (
                <Select
                  {...fieldProps}
                  value={form.theme}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      theme: event.target.value as WorkspaceSettings["theme"],
                    }))
                  }
                >
                  <option value="system">System</option>
                  <option value="light">Light</option>
                  <option value="dark">Dark</option>
                </Select>
              )}
            </Field>

            <Toggle
              checked={form.preferences.compactMode}
              onChange={(next) =>
                setForm((current) => ({
                  ...current,
                  preferences: {
                    ...current.preferences,
                    compactMode: next,
                  },
                }))
              }
              label="Compact list spacing"
              description="Tighten vertical spacing across list-heavy screens."
            />
            <Toggle
              checked={form.preferences.showCompletedTasks}
              onChange={(next) =>
                setForm((current) => ({
                  ...current,
                  preferences: {
                    ...current.preferences,
                    showCompletedTasks: next,
                  },
                }))
              }
              label="Show completed tasks"
              description="Keep finished work visible in the main tasks list."
            />
            <Toggle
              checked={form.preferences.startWeekOnMonday}
              onChange={(next) =>
                setForm((current) => ({
                  ...current,
                  preferences: {
                    ...current.preferences,
                    startWeekOnMonday: next,
                  },
                }))
              }
              label="Start the week on Monday"
              description="Changes how the calendar is laid out."
            />
          </div>

          <div className="mt-6 flex items-center justify-between">
            <p className="text-sm text-[var(--muted)]">
              {saved
                ? "Preferences saved."
                : hasChanges
                  ? "Unsaved changes are ready to save."
                  : "Everything is up to date."}
            </p>
            <div className="flex items-center gap-3">
              <Button
                variant="ghost"
                onClick={() => setDraft(null)}
                disabled={!hasChanges}
              >
                Reset
              </Button>
              <Button
                onClick={() => {
                  onSave(form);
                  setDraft(null);
                  setSaved(true);
                  window.setTimeout(() => setSaved(false), 1800);
                }}
                disabled={!hasChanges}
              >
                Save settings
              </Button>
            </div>
          </div>
        </Surface>

        <Surface className="p-6">
          <h2 className="text-3xl text-[var(--foreground)]">
            Your data
          </h2>
          <p className="mt-1 text-sm text-[var(--muted)]">
            Your work is saved to your account and shared with your workspace.
            Export downloads a copy of everything you can see.
          </p>

          <div className="mt-6 flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <Button
                variant="secondary"
                size="sm"
                className="gap-2"
                onClick={() => {
                  // Content only: member names and emails stay out of the file.
                  const { tasks, projects, notes, links, trash, settings } = data;
                  const content = { tasks, projects, notes, links, trash, settings };
                  const blob = new Blob([JSON.stringify(content, null, 2)], {
                    type: "application/json",
                  });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = `work-hub-export-${new Date().toISOString().split("T")[0]}.json`;
                  a.click();
                  URL.revokeObjectURL(url);
                }}
              >
                <DownloadIcon className="h-4 w-4" />
                Export
              </Button>

              <input
                ref={fileInputRef}
                type="file"
                accept=".json"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (!file) return;

                  const reader = new FileReader();
                  reader.onload = (e) => {
                    try {
                      const content = e.target?.result as string;
                      const parsed = JSON.parse(content);
                      const looksLikeExport =
                        parsed &&
                        typeof parsed === "object" &&
                        Array.isArray(parsed.tasks) &&
                        Array.isArray(parsed.projects) &&
                        Array.isArray(parsed.notes) &&
                        Array.isArray(parsed.links) &&
                        Boolean(parsed.settings);

                      if (looksLikeExport) {
                        // Confirm before applying: an import changes workspace
                        // content, and that change syncs to every member.
                        setImportStatus(null);
                        setPendingImport(parsed as WorkspaceData);
                      } else {
                        setImportStatus(
                          "That file does not look like a Work Hub export.",
                        );
                      }
                    } catch {
                      setImportStatus("Could not read the selected file.");
                    }
                  };
                  reader.readAsText(file);
                  // Reset input so the same file can be uploaded again if needed
                  event.target.value = "";
                }}
              />
              {canImport && (
                <Button
                  variant="secondary"
                  size="sm"
                  className="gap-2"
                  disabled={!isLoaded}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <UploadIcon className="h-4 w-4" />
                  Import
                </Button>
              )}
            </div>

            {!canImport && (
              <p className="text-xs text-[var(--muted)]">
                Only the workspace owner can import a copy, because it changes the workspace for everyone.
              </p>
            )}

            {importStatus ? (
              <p className="text-xs text-[var(--muted)]">{importStatus}</p>
            ) : null}
          </div>
        </Surface>
      </div>

      <ConfirmDialog
        open={Boolean(pendingImport)}
        title="Restore from this file?"
        description="Items in the file come back as they were when it was exported."
        confirmLabel="Import"
        body="Anything in the workspace that is not in the file moves to Trash, where it can be restored. This changes the workspace for everyone. Other people's private items are left alone."
        onCancel={() => setPendingImport(null)}
        onConfirm={() => {
          if (pendingImport) onImport(pendingImport);
          setDraft(null);
          setPendingImport(null);
          setImportStatus("Workspace imported.");
        }}
      />
    </div>
  );
}
