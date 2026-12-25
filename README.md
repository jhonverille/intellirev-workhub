# Work Hub

Work Hub is a collaborative productivity workspace built with Next.js, TypeScript, Tailwind CSS, and Firebase. It combines tasks, projects, notes, quick links, and real-time collaboration into one seamless workspace.

## What it includes

- **Dashboard**: High-level focus with recent activity and project status
- **Task & Project Management**: Track progress with deadlines, priorities, and assignees
- **Calendar View**: Interactive timeline to visualize upcoming deadlines
- **Markdown Notes**: Rich-text note taking with live preview and syntax highlighting
- **Team Collaboration**: One-time invite links, removing members, and several workspaces per person
- **Trash**: Restore accidentally deleted tasks, projects, notes, and links
- **Backups**: Export what you can see as JSON; the workspace owner can restore from a file
- **Settings**: Personal theme and list preferences
- **Real-time Sync**: Workspace data synced via Firestore
- **Works Offline**: The app opens without a connection. Changes are kept in the browser and combined with everyone else's when you reconnect
- **Authentication**: Google sign-in via Firebase Auth

## Run locally

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

## Scripts

```bash
npm run dev        # Start development server
npm run build      # Build for production
npm run start      # Start production server
npm run lint       # Lint code
npm run test       # Run unit tests (Vitest)
npm run test:rules # Test the security rules in the Firestore emulator (needs Java 21)
```

## Project structure

```text
src/
  app/
    (workspace)/        Dashboard and all app pages
    invite/             Workspace invite acceptance flow
  components/
    forms/              Entity forms for tasks, projects, notes, and links
    ui/                 Reusable UI primitives
  lib/
    default-data.ts     Seed data and localStorage key
    firebase.ts         Firebase client initialization
    navigation.ts       Route metadata and filter options
    presentation.ts     Shared badge/status presentation helpers
    types.ts            TypeScript domain models
    utils.ts            Formatting and small helpers
    visibility.ts       Who may see a private item (one definition)
    workspace-items.ts  Item-document storage shape, merge and diff
    workspaces.ts       Creating, joining, leaving, and renaming workspaces
    work-hub-store.tsx  Client-side store, Firestore sync, and auth
```

## Data model

Firestore holds these per workspace:

- `workspaces/{id}` — name, members, and `schemaVersion`. Only the owner may
  change these, except that members can join with an invite and leave.
- `workspaces/{id}/items/{itemId}` — shared tasks, projects, notes, and links,
  one document each, tagged with `kind` and a `deleted` flag for the recycle bin.
  One document per item means two members editing different items never write the
  same document.
- `workspaces/{id}/private_items/{itemId}` — private items shared with specific
  people. Only the owner of the item and those people can read them.
- `workspaces/{id}/requests/{requestId}` — pending assignment requests, readable by
  the two people involved.
- `private_workspaces/{id}_{uid}` — that member's private items, in a map by id so
  that two of their devices can save different items, and their personal settings
  (theme, list preferences). Documents that older builds filled with lists are
  converted when they are next opened.

An item changing between shared and private is written to both places in one batch.

Workspaces written by older builds kept all content in arrays on the workspace
document. They are read as-is until the owner next opens them, at which point the
content is copied into item documents and `schemaVersion` is set to 2.

New items start as shared with the workspace, except tasks added to a private
project, which are private too.

An item can be edited and deleted by its owner, and by the workspace owner if it is
not private. People assigned to it can change its status and comment.

Security rules are enforced server-side and are the only access control in the
app, since the client is a static export. After changing `firestore.rules`:

```bash
firebase deploy --only firestore:rules
```



## Deployment

Deployed via Firebase Hosting. Run `npm run deploy` to publish. Always build with
`npm run build`, not `next build`: it also corrects the names of the preload files
when building on Windows.
