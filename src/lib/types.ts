export type TaskPriority = "low" | "medium" | "high";
export type TaskStatus = "to do" | "in progress" | "done" | "blocked";
export type ProjectStatus = "planned" | "active" | "paused" | "completed";
export type ThemePreference = "system" | "light" | "dark";

export type ItemUpdate = {
  id: string;
  authorId: string;
  authorName: string;
  authorPhotoURL: string | null;
  content: string;
  createdAt: string;
};

export type Task = {
  id: string;
  title: string;
  description: string;
  priority: TaskPriority;
  status: TaskStatus;
  dueDate: string | null;
  projectId: string | null;
  completed: boolean;
  assigneeIds: string[]; // Added for collaboration
  visibility?: "public" | "private";
  ownerId?: string;
  createdAt: string;
  updatedAt: string;
  updates?: ItemUpdate[]; // History of updates/comments
};

export type Project = {
  id: string;
  name: string;
  description: string;
  status: ProjectStatus;
  deadline: string | null;
  assigneeIds: string[]; // Added for collaboration
  visibility?: "public" | "private";
  ownerId?: string;
  createdAt: string;
  updatedAt: string;
  updates?: ItemUpdate[]; // History of updates/comments
};

export type Note = {
  id: string;
  title: string;
  content: string;
  tags: string[];
  assigneeIds: string[];       // shared/collaborative note access
  visibility?: "public" | "private";
  ownerId?: string;
  createdAt: string;
  updatedAt: string;
  updates?: ItemUpdate[]; // History of updates/comments
};

export type QuickLink = {
  id: string;
  title: string;
  url: string;
  category: string;
  visibility?: "public" | "private";
  ownerId?: string;
  createdAt: string;
  updatedAt: string;
};

export type WorkspaceSettings = {
  theme: ThemePreference;
  profileName: string;
  profileRole: string;
  preferences: {
    compactMode: boolean;
    showCompletedTasks: boolean;
    startWeekOnMonday: boolean;
  };
};

export type Role = "owner" | "member";

export type Member = {
  uid: string;
  email: string;
  displayName: string | null;
  photoURL: string | null;
  role: Role;
  joinedAt: string;
  /** Invite that admitted this member. firestore.rules verifies it on join. */
  inviteId?: string;
};

export type Workspace = {
  id: string;
  name: string;
  description?: string;         // short team bio shown in Directory
  ownerId: string;
  members: Record<string, Member>;
  createdAt: string;
  updatedAt: string;
  settings: WorkspaceSettings; // Or keep this separated
};

export type UserDoc = {
  uid: string;
  email: string;
  currentWorkspaceId: string;
  workspaceIds: string[];
};

export type WorkspaceData = {
  id?: string;
  /**
   * Storage layout of the workspace document. Absent or 1 means content is
   * held in the arrays below; 2 means it lives in the `items` subcollection.
   */
  schemaVersion?: number;
  name?: string;
  ownerId?: string;
  members?: Record<string, Member>;
  tasks: Task[];
  projects: Project[];
  notes: Note[];
  links: QuickLink[];
  trash: {
    tasks: Task[];
    projects: Project[];
    notes: Note[];
    links: QuickLink[];
  };
  settings: WorkspaceSettings;
  assignmentRequests?: AssignmentRequest[];
};

export type TaskDraft = Omit<
  Task,
  "id" | "createdAt" | "updatedAt" | "completed"
> & {
  completed?: boolean;
};

export type ProjectDraft = Omit<Project, "id" | "createdAt" | "updatedAt">;
export type NoteDraft = Omit<Note, "id" | "createdAt" | "updatedAt">;
export type QuickLinkDraft = Omit<
  QuickLink,
  "id" | "createdAt" | "updatedAt"
>;

export type ActivityEvent = {
  id: string;
  workspaceId: string;
  userId: string;
  userDisplayName: string;
  userPhotoURL: string | null;
  action: "created" | "updated" | "deleted" | "completed";
  entityType: "project" | "task" | "note" | "link";
  entityName: string;
  timestamp: string;
};

export type AssignmentRequest = {
  id: string;
  itemId: string;
  itemType: "project" | "task";
  itemName: string;
  fromId: string;
  fromName: string;
  toId: string;
  status: "pending" | "accepted" | "declined";
  timestamp: string;
  /** Set on an acceptance: the id of the request it answers. */
  replyTo?: string;
};
