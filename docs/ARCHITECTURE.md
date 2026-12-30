# Emdeck architecture

Emdeck is one standalone desktop product, using Tauri 2/Rust, React/TypeScript,
CodeMirror and xterm. It uses the system webview and adds no indexing service,
language server or database. Its optional headless server owns ordinary CLI
processes; it does not replace their agent runtimes.

## Project conventions

Emdeck's contributor requirements are defined in [AGENTS.md](../AGENTS.md) and
enforced by the configuration and checks in this repository:

- One-way UI → domain dependencies, injected ports and plain request/result
  types keep services independent of React and native transport.
- Typed imports, named JSX handlers and stable native identifiers make ownership
  and lifecycle behavior explicit.
- Bun 1.3.6, Node 22, layered tests, formatting and dependency guards provide a
  consistent development environment.
- Components and hooks have a 500-line limit, services 700 and tests 900, with
  no legacy exemptions.

## Ownership and dependencies

```text
src/
  App.tsx                 Application view composition
  app/
    components/           Workspace chrome and cross-feature view composition
    hooks/                Window lifecycle and workspace action coordination
  features/
    agents/               Terminal sessions, agent cards and usage presentation
    editor/               Documents, CodeMirror and Markdown
    explorer/             Lazy file tree
    git/                  Branches, changes, comparisons and worktrees
    projects/             Project picker and startup preferences
    runs/                 Discovery, custom commands and history
    settings/             Preferences and themes
  shared/
    contracts/            Serializable data, dialog and IPC contracts
    lib/                  Neutral path helpers
    ui/                   Domain-independent dialog and file-icon primitives
  platform/
    desktop/              Typed Tauri transport
    preview/              Explicit browser demo adapter
    storage/              Resilient local preference persistence
    audio/                Notification tone playback through Web Audio
  styles/                 Styles split by ownership; ordered from styles.css
src-tauri/src/
  lib.rs                  Registration and application startup
  commands/               Window authorization, IPC arguments and dispatch
  services/               Files, Git, worktrees, PTYs, Markdown and usage
  state/                  Per-window project authorization and lifetime
src-tauri/runtime/        Independent session server, CLI, protocol, PTYs,
                         private storage, lifecycle evidence and SSH bridge
tests/
  unit/                   In-memory services and transformations
  integration/            Real local process execution
  e2e/                    Browser workflows and typed desktop fixtures
```

The app composes features. Features cannot import another feature or the app.
Domain services depend on plain contracts, neutral helpers and their own service
modules; React and platform IO stay outside. Platform adapters depend on shared
contracts, never on views. These rules apply to type imports and dynamic
imports, and cycles are rejected by `architecture:check`.

`useWorkspaceState` owns one window's coordinated workspace state. The action
hooks accept explicit `Pick` contracts rather than importing a global mutable
store. This keeps project replacement, active tabs and unsaved-file protection
coordinated without adding a state-management runtime. Smaller feature services
handle document reconciliation and run discovery through typed inputs/ports.

`shared/contracts/desktop.ts` maps each command to its argument and result
types. The bridge infers results from command names; callers cannot invent a
response type. The architecture check compares that command list with Rust
registration. Rust remains authoritative for access control, revision checks,
Git locking and terminal ownership. The check catches name drift, not every
Rust/TS field-type change; native tests and browser adapter tests cover payload
behavior.

## Lifetime and performance

The optional Background sessions view is a client of `src-tauri/runtime`. That
independent crate owns PTYs and bounded VT screen state; desktop windows own
only connections and input leases. Native session commands scope connection IDs
to the invoking window and add its identity to input ownership. The local
capability never reaches React. SSH transports the same concurrent JSON RPC
without installing or authenticating remote software implicitly. Structural
server mutations are serialized independently of screen reads and input. The
standalone server has no Tauri dependency; Windows' embedded fallback runs from
a private copy so the IDE remains replaceable while agents work. See
[persistence and automation](PERSISTENT-AGENTS.md).

The runtime's `remote` module owns optional Tailscale-address binding, TLS,
single-use pairing, revocable device trust and native client credential files.
Its authenticated transport forwards bounded requests to the existing local
engine, namespaces input leases by device, and denies remote sharing management.
Local capability checks precede all host-management actions. The desktop native
session service resolves opaque pairing IDs and preserves window ownership;
React receives public machine metadata only. Sharing is opt-in and cannot alter
firewall settings or install network software. See
[direct remote connections](TAILSCALE-SESSIONS.md).

The runtime's machine registry stores public connection metadata in private
per-user `machines.json`, alongside (never inside) the project configuration. An
OS file lock serializes read/modify/atomic-write operations across windows and
preview instances. Legacy WebView profiles migrate additively; recoverable
pairing files restore missing entries without network access. Removed profile
IDs prevent stale browser data from restoring forgotten SSH connections. Corrupt
or newer-format registries are left untouched and reported in the UI. Only the
originating WebView retains automatic reconnect consent; recovered machines wait
for an explicit Connect. No tokens or certificates reach React.

Each paired credential owns a small native pool of idle TLS connections. The
optional reuse flag is acknowledged by the host; older hosts continue using one
request per connection. Pool locks never span network IO, keeping screen and
snapshot long polls independent from terminal input. The host rechecks device
trust and the sharing epoch on every request, retains frame/deadline limits and
expires idle sockets. Failed requests are never automatically replayed. Terminal
input uses a bounded ordered queue that combines keys received during an
in-flight write, splits large pastes at Unicode-safe boundaries and stops on
detach or error.

Opening a second project defaults to a new native window. Replacement resets
that window's views only after the existing confirmation flow. Native project
roots and terminal groups are keyed by the invoking window, not
renderer-provided IDs.

Each project folder has one active window. `windows.rs` composes native routing,
window focus and creation; the filesystem identity service canonicalizes paths
and compares file identities to handle case differences and folder aliases. A
routing mutex serializes lookup and creation, reserving the folder before its
renderer starts. Window destruction releases the reservation. Native window
events never acquire the routing mutex. Authorization remains scoped to the
calling window and never grants access when another window owns the folder.

Opening an owned folder shows, restores and focuses its existing window. The
renderer checks before a replacement confirmation and handles a native focused
result afterward, preserving drafts and terminals if another window claimed the
folder during confirmation. Initial renderers still initialize their own
reserved folder. Tauri's single-instance plugin forwards subsequent launches to
this same router on a blocking task, avoiding window creation on the native
event thread. A launch without a folder focuses the most recently focused
window; `emdeck --project <folder>` or one folder argument opens or focuses that
folder. Session-server and reporter CLI modes dispatch before the GUI plugin.
The production app identifier and storage keys are unchanged. Native acceptance
builds use an explicitly separate test identifier and WebView profile.

Terminal launch inputs are sampled when its identity/restart counter changes.
Appearance updates reconfigure the existing terminal. Hidden and maximized panes
remain mounted. CodeMirror samples a document on tab switches and separately
applies content/theme updates, preserving per-file undo history.

Session sounds use the agents feature's pure transition tracker and a typed
sound port. The app feeds existing local observations and connected machine
snapshots, including sessions outside the visible layout; it adds no polling or
connections. First snapshots, reconnects and generation changes establish a
silent baseline. Ambiguous redraws retain previous evidence, and muted
transitions still advance the baseline. Waiting, completion and failed-process
events have distinct tones; simultaneous events share the most urgent enabled
sound. The platform owns one Web Audio context, unlocked by interaction, with
short generated tones and no downloaded assets. Notification preferences live in
`relay:settings` and cannot be overridden by project files. Appearance and audio
updates preserve terminals.

xterm ignores the scroll event that follows its own viewport updates, including
any wheel movement the browser merged into it. Both terminal views repeat that
event after an upward wheel scroll so streaming output cannot undo it.

The shared terminal fitter preserves either output following or a marker at the
historical line being read. Markers track reflow and trimming through rapid
resizes and are released after restoration, cancellation or disposal.
Restoration waits for xterm's viewport synchronization and never carries a
position into a different buffer. Both terminal views cancel pending restoration
on wheel, pointer, keyboard and touch interaction so user input takes
precedence.

Background displays share protocol 1's 10–300 column and 2–120 row limits with
the runtime PTY and screen parser. Initial and resynchronized snapshots are
decoded at their reported dimensions before fitting the view; layout observers
wait for replay to finish. Resize requests run in order and coalesce pending
drag updates, so a slow remote request cannot overwrite a newer size. These
changes preserve the mounted xterm and the running session server.

The session desk owns explicit Stop and Remove operations. Their confirmation
dialog is portaled above the workspace so terminal clipping and view changes
cannot conceal it. Requests disable repeat submission and retain errors for
retry; only successful removal clears the saved attachment. Header and machine
list actions use the same controller. Native running-state checks still reject
removing a live process.

Background pane layout belongs to the agents feature. Pure tree and geometry
services handle presets, docking, swapping, minimum sizes and split ratios; the
view persists a validated layout under `relay:session-layout`. A flat set of
keyed terminal views receives new rectangles without changing its React parent
or attachment lifetime. Workspace filters prune only the visible projection.
Pointer capture handles internal pane dragging independently of native file
drops. Rearranging panes never mutates server workspaces or starts processes;
each device remembers its own view arrangement.

`SessionSidebar` owns sidebar visibility, filters and machine-group disclosures;
`SessionMachineCard` presents sessions and explicit connection controls. Hiding
the sidebar changes its width and content visibility without unmounting forms or
the sibling terminal canvas. Machine connections remain owned by
`useSessionMachines`, independent of sidebar visibility. The additive
`relay:session-sidebar-collapsed` preference leaves existing session and layout
keys intact.

`TerminalContent` composes one flat terminal canvas across Panes, Workspaces and
Background sessions. `useTerminalSessions` coordinates foreground selection with
`useSessionDesk`, the single owner of background connections and attachments.
Workspaces lists server sessions by machine and workspace, with explicit attach
and machine-management actions; the ordinary grid and background split tree
change presentation without moving a terminal to a different React parent.
Background layouts and attached-view keys retain their existing storage format.
The pure background-workspace projection keeps machine-qualified IDs distinct;
the status presenter uses server evidence and labels disconnected snapshots as
offline. Merely listing a session does not take an input lease or launch it.

Focusing a session preserves an All sessions selection, so clearing a maximized
pane restores the mixed local/background split. A specific workspace filter is
kept when the chosen session belongs to it; choosing a session outside that
filter reveals All sessions. Focus and workspace filtering never remount panes
or reattach an already-open background session.

Individual session visibility is a project-scoped view preference under
`relay:hidden-sessions:<encoded project root>`. Hiding removes a pane from the
visible canvas projection, Workspaces rail, tabs and agent overview, while its
keyed terminal stays mounted and notification observations continue. The shared
Hidden sessions disclosure restores one or all panes, clears solo filters and
reveals a compatible view without reattaching or restarting anything. Background
machine management can explicitly reopen a hidden attachment. Project
replacement loads its own visibility preference without changing terminal
ownership.

The Workspaces rail remembers its compact mode under the additive
`relay:workspace-sidebar-collapsed` preference. `SessionRailJob` presents the
same status model and theme tokens in both sizes. Collapse only changes sidebar
presentation; it does not touch the sibling terminal canvas or its connections.
The compact list pauses the hidden text search while retaining the explicit
attention filter, so an old query cannot conceal a waiting job. Expanded search
text is restored on expansion. Mini jobs retain status icons, accessible names,
full hover details and keyboard focus; their list scrolls independently.

The SPACES heading separately hides the workspace list with the additive
`relay:workspace-spaces-hidden` preference. It preserves the selected workspace,
session search and attention filter, and does not affect terminal mounts or
background connections. The control and its expanded state remain accessible
when the list is hidden; compact sidebar mode retains its own preference.

Desktop terminals observe xterm's OSC title events and publish bounded plain
text metadata without changing pane identity or launch inputs. The agents
service selects a manual name, reported title or launch label, in that order.
The session server captures the same title sequences through its VT parser and
includes optional title metadata in snapshots and reads, including for detached
clients. Title changes notify snapshot listeners without triggering disk writes.
New process generations clear the previous title; older stored sessions without
the field remain compatible.

Terminal attachment listeners share the xterm lifetime. Native drop coordinates
select the visible pane under the pointer; browser clipboard/file events feed a
serialized, bounded staging queue. Native commands authorize the invoking
window's live PTY before storing bytes or quoting paths for its launch shell.
Each PTY owns a private temporary attachment directory, removed with the
process. Paths are inserted through xterm's paste API without a newline. Pending
uploads cannot write into a closed or restarted pane. WebKitGTK omits images
from paste events, so a Linux paste with no files or plain text reads the image
through the async clipboard API and joins the same queue. Background sessions
use the same clipboard events and send base64 chunks below the session
protocol's 128 KiB request cap. The server checks the input lease on every
chunk, stages bytes in a private per-pane directory, and removes unfinished
uploads on detach or takeover. Ordinary SSH and WSL panes still reject local
file transfers.

Local foreground terminal file links recognize Windows and POSIX paths. A plain
click on an HTML document requests its default browser handler; Ctrl/Cmd-click
retains editor navigation. The native command authorizes the window's project
before resolving the file. Relative HTML paths stay inside that project and use
the pane's working directory; explicit absolute local HTML paths may point to
generated documents elsewhere. This browser-open permission does not grant
editor access outside the project. Remote terminal paths remain remote.

Both terminal views use one keyboard adapter owned by the xterm instance. A pure
service selects shortcut ownership. Paste gestures bypass xterm's control
character translation without canceling the webview's native ClipboardEvent,
preserving text, images and file handling. Shift+Enter sends the CSI-u modified
Enter sequence through the existing input stream; it never sends an extra submit
or bypasses background input leases. IME composition and other agent keys retain
xterm handling. Clipboard fixture tests never access the user's system
clipboard.

New desktop and background PTYs share their terminal environment policy in the
session runtime. They advertise `xterm-256color` and true color and clear
inherited `NO_COLOR`, `FORCE_COLOR`, `CLICOLOR`, `CLICOLOR_FORCE` and
`NODE_DISABLE_COLORS` overrides, so a launcher configured for plain logs does
not disable colors inside the IDE. Other environment variables, including
launch-time PATH, remain inherited. Users can still opt out of colors explicitly
in a shell profile or custom launch command. This applies when a process starts;
changing the IDE does not alter running terminal sessions.

Run discovery reads only the root listing and `package.json`. Its injected IO
port makes cancellation and read limits testable without launching an app.
Document reconciliation uses the current buffer when a read completes, keeping
edits made while IO was pending. Git remains explicit or focus-triggered.

Editor line blame is requested only through a line-number context click or
Shift+F10. The editor publishes the current document and line through a plain
contract; `BlameDocument` composes the Git popup and typed native port. Each
request owns its popup lifetime, and closing it or changing the document
invalidates pending responses without replacing CodeMirror or its undo history.
The native command authorizes the invoking window's project, then the Git
service validates a literal text-file path and supplies the bounded editor
contents through stdin to a single-line blame request. No files or index entries
are written, and external diff/text conversion is disabled. Unsaved lines and
files without committed history have explicit non-author states. There is no
automatic blame scan, polling, or remote fetch.

The merge dialog loads only the selected conflicted file. Native `git_conflicts`
reads Git's unmerged index stages and validates the index, HEAD and working-file
revision before applying a choice. Accepting a complete side handles binary
files and deletions; a manual result must be UTF-8 text without remaining
conflict markers. Applying a result stages that path without committing or
continuing the operation. Git mutations share the repository operation guard.
Oversized files, symlinks and submodules report an explicit terminal fallback
instead of attempting text conversion.

The Git feature receives a typed conflict IO port and an editor render slot.
`WorkspaceConflicts` composes the CodeMirror editor without sibling feature
imports. Manual drafts survive file selection and failed saves, and participate
in the native window's unsaved-edit check. Open editor buffers are checked
before reading and applying a resolution; unsaved tabs must be saved or closed.
Shared modal keyboard handling belongs only to the topmost dialog.

The merge review shows read-only source panes and an editable result through the
same typed render slot. The editor feature owns CodeMirror, language loading,
syntax themes, decorations and undo. The Git service uses CodeMirror's pure diff
utility with bounded detailed scanning to compare against the common ancestor.
Marker-free projections locate conflicts in each source without searching for
potentially repeated block text. Navigation reveals corresponding positions in
all three panes; the first per-block choice replaces the selected marker range.
Drafts retain stable block identities and result boundaries after that choice.
The opposite source then offers replacement or appending below that block,
without changing surrounding code. CodeMirror records block metadata alongside
its text history so undo/redo restores both boundaries and available choices.
Edits crossing a block boundary disable its arrows instead of guessing a new
replacement range. Reloaded source versions are compared with the draft's
original sides, preventing undo from re-enabling arrows for outdated versions.
Non-conflicting edits supplied by Git remain in the initial result. All offsets
used for presentation are normalized to CodeMirror's LF positions while saved
drafts retain their original line endings. Review computations run only for the
selected conflict file; no project scanning is introduced.

Discard actions compose in `useDiscardActions`. The native `git_discard` service
prepares an explicit tracked-file selection, including both ends of a rename,
and fingerprints HEAD, the index, status and selected working files. Applying
revalidates that preview under the repository operation guard, then passes only
the confirmed literal paths to Git. Untracked files, links, submodules and Git
metadata are protected. The invoking window's project is authorized by thin
native commands; editor drafts are checked before preview and after
confirmation. Git and document reconciliation refresh the current workspace
after completion. Replacing a shared confirmation cancels the previous promise,
releasing pending operation locks if a native window-close prompt interrupts the
interaction.

Merge draft transitions publish their dirty flag synchronously to a per-window
close guard. Native close events read that guard directly, so closing
immediately after an edit does not depend on a deferred React render or effect.
Draft cleanup clears the guard when the resolver unmounts.

The optional terminal workspace rail filters the existing pane tree; its xterm
instances retain stable parents and keys. Saved remote profiles and view
preferences are explicit UI state. The pure agent-activity service inspects a
bounded live viewport for working, approval, question and ready cues; no
transcript scan or background poll is added. Sidebar status presentation keeps
connection states distinct from detected activity and includes approvals and
questions in the attention filter. Theme-specific colors, icons and labels
provide redundant indicators without changing terminal identity. Pure connection
validation and space grouping live in the agents domain service. The typed
remote command validates the invoking window's project, builds OpenSSH argv
natively, and reuses the owned PTY lifetime. Structured multiplexer fields
reject shell syntax. User-authored custom command text is one remote argument,
never evaluated by a local shell. Remote panes do not start local provider usage
probes. Browser-provider profiles dispatch only an explicitly requested HTTPS
URL through the existing external-URL command. See
[Remote sessions](REMOTE-SESSIONS.md) for capabilities and boundaries.

Desktop activity inspection reads at most 256 live physical rows, joins xterm
soft wraps, and removes trailing blank screen space before classifying a bounded
tail. A per-process domain tracker invalidates old prompt evidence on
submission. Silence cannot complete a task. Claude's new completion row can
finish its foreground turn even with a custom footer, cropped composer, unsent
draft or running background shells. Completion identity excludes decorative
glyphs and background-shell counts; repeated occurrences are tracked so a new
equal-duration turn can finish without accepting retained history after submit.
Ambiguous composers during a turn report unknown activity. The tracker is owned
by the existing terminal lifetime, receives only screen/input events, and stores
no transcripts on disk. Pane exit/error state retains presentation priority.

Codex uses a provider-specific domain tracker that also receives OSC title
events from the existing xterm instance. The default activity prefix and its
removal from the same title provide working/idle evidence without polling or
changing provider configuration. Action-required titles are refined by the
current approval/question controls. A typed optional cell-attribute port lets
screen extraction distinguish Codex's dim placeholder from a draft or disabled
composer. Older pre-answer dividers cannot finish a turn; without title
evidence, only a fresh final completion footer can. The same bounded screen and
process lifetime constraints apply. This adapter does not change the independent
background-session server or infer remote activity from SSH output.

Style imports retain their original cascade order. Responsive overrides load
last. Shared scrollbar styles belong in `styles/scrollbars.css`: containers use
`overflow: auto`, and thumbs are transparent until that container is hovered.
Keep gutter dimensions unchanged on hover so editors and terminals do not
resize. Vertically centered scroll content must fall back to start alignment
when it overflows, keeping both ends reachable at small pane sizes.

The terminal launch menu is portaled to the document body to escape panel
containment and toolbar stacking. Its pure placement helper selects above or
below the trigger and clamps width and scrollable height to the visible
viewport. Resize/scroll observers exist only while the menu is open; positioning
updates its DOM styles without rerendering terminal sessions. Pointer dismissal
uses the pointer target: a WebKit blur with no next focus target does not remove
a launch option before its click runs. Keyboard focus moving outside and Escape
still dismiss the menu. The macOS CI jobs exercise these launch workflows in
WebKit in addition to the main Chromium browser suite.

Linting, type checks, architecture checks and React Doctor are development
tools; none run inside the shipped IDE or analyze projects opened by its users.

## Validation commands

```sh
bun install --frozen-lockfile
bun run check
bun run test:unit
bun run test:integration
bun run test:native
bun run test:e2e
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --locked -- -D warnings
bun run desktop:build
```

`bun run verify` runs the frontend checks and all test tiers. `npm run` aliases
remain usable, but dependency installation uses the single Bun lockfile. The
GitHub workflows build native targets on Windows, macOS and Linux. Browser tests
use Edge on Windows; they run against Vite preview of a production build, so
source edits cannot change the application midway through a test.

React Doctor is an additional advisory audit, pinned to 0.9.13. Disable its
score, telemetry and supply-chain network checks; review diagnostics alongside
ESLint, behavioral tests and the application lifetime requirements. See the
validation log for the audit outcome and [the React audit](REACT-AUDIT.md) for
the command and remaining recommendations.

Reference:
[React Doctor's upstream CLI](https://github.com/millionco/react-doctor).
