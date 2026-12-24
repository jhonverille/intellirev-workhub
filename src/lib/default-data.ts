import type { WorkspaceData } from "@/lib/types";

export const STORAGE_KEY = "work-hub-data-v1";
/** Ids of items sent to the server but not confirmed when the page last ran. */
export const UNSAVED_KEY = "work-hub-unsaved-v1";

export const emptyWorkspaceData: WorkspaceData = {
  tasks: [],
  projects: [],
  notes: [],
  links: [],
  trash: { tasks: [], projects: [], notes: [], links: [] },
  settings: {
    theme: "system",
    preferences: {
      compactMode: false,
      showCompletedTasks: true,
      startWeekOnMonday: true,
    },
  },
  assignmentRequests: [],
};

export function normalizeWorkspaceData(value: unknown): WorkspaceData {
  if (!value || typeof value !== "object") {
    return emptyWorkspaceData;
  }

  const candidate = value as Partial<WorkspaceData>;
  return {
    id: candidate.id,
    schemaVersion: candidate.schemaVersion,
    name: candidate.name,
    ownerId: candidate.ownerId,
    members: candidate.members,
    tasks: Array.isArray(candidate.tasks)
      ? candidate.tasks.map(t => ({ ...t, assigneeIds: t.assigneeIds || [] }))
      : [],
    projects: Array.isArray(candidate.projects)
      ? candidate.projects.map(p => ({ ...p, assigneeIds: p.assigneeIds || [] }))
      : [],
    notes: Array.isArray(candidate.notes)
      ? candidate.notes.map(n => ({ ...n, assigneeIds: n.assigneeIds || [] }))
      : [],
    links: Array.isArray(candidate.links) ? candidate.links : [],
    trash: {
      tasks: Array.isArray(candidate.trash?.tasks) ? candidate.trash!.tasks : [],
      projects: Array.isArray(candidate.trash?.projects)
        ? candidate.trash!.projects
        : [],
      notes: Array.isArray(candidate.trash?.notes) ? candidate.trash!.notes : [],
      links: Array.isArray(candidate.trash?.links) ? candidate.trash!.links : [],
    },
    assignmentRequests: Array.isArray(candidate.assignmentRequests)
      ? candidate.assignmentRequests
      : [],
    settings: {
      ...emptyWorkspaceData.settings,
      ...(candidate.settings ?? {}),
      preferences: {
        ...emptyWorkspaceData.settings.preferences,
        ...(candidate.settings?.preferences ?? {}),
      },
    },
  };
}
