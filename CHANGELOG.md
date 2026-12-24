# Changelog

## Unreleased

Pending release notes live in [`.changes/`](.changes/README.md). Add a separate
fragment for each change; do not add entries here.

## 0.1.23

- Mark the focused terminal in the workspace session tabs, so split views show
  which pane receives typing without hiding the others. A maximized tab keeps
  its filled background, and a tab can be maximized and focused at once.

- Collect release notes in separate files per change so ordinary pull requests
  no longer edit the same changelog section. Preview pending notes and combine
  them into the versioned changelog during release preparation.

- Break the line on **Ctrl/Cmd+Enter** as well as Shift+Enter in terminals, so
  multiline prompts work with either habit. Plain Enter, Ctrl+J, Alt+Enter and
  Ctrl+C keep their existing behavior.

- Update development tooling to patched brace-expansion releases, fixing
  reported denial-of-service vulnerabilities.

- Publish a tested unsigned beta installer for each main merge with an automatic
  patch version and release notes.

- Show background-session Stop and Remove confirmations in a visible dialog
  above the workspace, with cancellation, progress and retryable errors. Stopped
  terminals offer Remove in their header, and successful removal also clears the
  saved view without interrupting other sessions.

- Keep background terminal text aligned when maximizing panes or using wide
  windows. The display now matches the session server's screen dimensions and
  restores saved output at its original size before resizing, without restarting
  the running process.

- Keep checkbox marks centered and consistently sized across platforms and align
  background-session options with their labels.

- Preserve background SSH and Tailscale machine names in private per-user
  storage across updates and separate preview profiles. Recover existing
  Tailscale pairings without a new code, and allow saved machine names to be
  edited. Recovered connections wait for an explicit Connect action; credentials
  stay outside projects.

- Right-click an editor line number, or press Shift+F10 in the editor, to see
  the line's Git author, date, commit ID and message. Unsaved lines and files
  without committed history are identified without saving or changing the file.

- Hide individual local, remote and background terminals without stopping them.
  Hidden sessions leave the session list, tabs and split layout; restore one or
  all from Hidden sessions. Visibility is remembered per project, while terminal
  output, scrollback, background attachments and status notifications continue.

- Hide or show the workspace list by clicking SPACES while keeping Sessions,
  search and attention controls visible. The choice is remembered without
  restarting terminals or disconnecting background sessions.

- Talk to an IDE-level assistant with continuous on-device speech recognition,
  spoken answers, and your signed-in Codex CLI. Ask about active sessions and
  review messages before sending them to a chosen terminal, including Claude
  Code terminals. The speech model downloads on first use and runs locally
  afterward.

- Keep the historical terminal line being read visible when panes resize, while
  continuing to follow output at the bottom. User scrolling takes precedence
  over pending layout restoration in ordinary and background terminals.
- Arrange background terminals in rows, columns, grids or custom splits, with
  drag-and-drop placement, resizable dividers and keyboard controls. Keep
  running processes and input leases intact across layout changes.
- Use local and remote background sessions alongside ordinary terminals in
  Workspaces, with machine-qualified discovery, live status and explicit attach
  controls. Remember views without automatically launching agents.
- Collapse background machine settings or reduce the Workspaces sidebar to
  compact job tiles while retaining status colors, attention indicators and
  keyboard access. Remember each sidebar's visibility preference.
- Open each project folder in one window. Reopening an owned folder, including
  through a second app launch, restores and focuses its existing window while
  preserving unsaved edits and terminals.

- Bring the current branch up to date with `main` from one toolbar button beside
  the branch selector: both branches are fast-forwarded from their tracked
  branches, then `main` is merged in. The run is refused before it starts if the
  working tree is dirty, nothing is stashed, and conflicts open Source Control.
- Shelve selected changes into a local per-user store, restoring the committed
  content and clearing the index so the working tree is genuinely clean.
  Unshelving reports a file that changed in the meantime instead of overwriting
  it, and keeps that shelf. Shelves never touch the repository and are not
  pushed anywhere.
- Stabilize workspace status color tests by waiting for terminal focus after
  selecting a session, then checking sidebar focus through keyboard navigation.
- Clear Claude's Working state when its foreground turn completes, including
  modern done footers with background shells, custom status lines and unsent
  drafts. Retained completion history cannot finish a newly submitted task.
- Stabilize the dotenv color regression check across file/theme switches by
  waiting for one consistent snapshot of the expected theme's token colors.
- Track Codex workspace activity through its terminal-title updates, retaining
  Working during streaming and detecting completion, approval requests and
  freeform or multi-step questions. Recognize dimmed composer placeholders and
  stop treating Codex's pre-answer divider as completion.
- Keep selected session titles, outlines and backgrounds consistent with their
  activity color, including keyboard focus, instead of the global green accent.
- Fix false Ready statuses while agents are working: recognize changing spinner
  labels, tall live screens and wrapped controls; invalidate stale prompts on
  submission, and report uncertain activity instead of guessing completion.
- Highlight workspace session states with colored borders, icons and readable
  badges. Distinguish approval requests from detected questions waiting for an
  answer, and include both in the attention count and filter.
- Keep editor selections visible on the current line in dark, light and graphite
  themes, including after focus and theme changes, without resetting undo
  history.
- Discard tracked changes from Source Control for one file or all files, with an
  explicit restore/delete preview, protection for unsaved editor buffers and
  changed-on-disk files, and support for staged edits, renames and deletions.
- Launch Windows debug builds as desktop applications without an extra console
  window whose Close button also terminates the IDE.
- Highlight environment files (`.env`, `.env.*`, and `*.env`), including keys,
  values, comments, export prefixes and quoted multiline values in every theme.
- Give the Windows Bun shell smoke test a bounded 60-second process budget and
  report launch errors, timeout details and captured output instead of a null
  exit-status assertion. Missing Bun now fails this required integration check.
- Restore Ctrl/Cmd+V and Ctrl+Shift+V paste in regular and background terminals,
  including clipboard images/files. Send a distinct Shift+Enter key for
  multiline prompts and preserve Enter, Ctrl+J, Alt+Enter and Ctrl+C behavior.
- Accept file drops and pasted image/file data in local terminal panes, with
  quoted paths, private temporary storage, bounded uploads and no automatic
  prompt submission. Explain unsupported file transfer in remote/background
  panes.
- Show agent-reported terminal titles in pane headers, agent cards, session tabs
  and background sessions. Keep manually assigned names, and preserve running
  terminals when their titles change.
- Keep the New terminal menu inside the window: open below or above the toolbar
  as space allows, scroll in short windows, and support keyboard navigation.
- Preserve colors in new terminal and agent panes even when Emdeck was started
  from a launcher with color output disabled. Apply the same behavior to
  background sessions while retaining explicit per-command color preferences.
- Add community feedback routes, structured bug/feature forms, a public roadmap,
  maintainer ownership, and a reviewed fork-to-dev contribution process.
- Protect unsaved manual merge drafts when closing immediately after typing,
  including before React finishes updating the interface.
- Resolve conflicts in a file-list modal with complete Ours/Theirs choices and a
  three-pane manual merge editor. Results are staged per file, with draft
  preservation, stale-version checks, binary/deletion handling and explicit
  rebase labels. See
  [merge conflict resolution](https://github.com/Erdos-Miller/emdeck/blob/main/docs/MERGE-CONFLICTS.md).
- Keep the Welcome page fully scrollable in short panes and show shared
  scrollbars only while hovering containers with overflowing content.

- Use `main` for reviewed source and `dev` for ongoing development; validate
  both branches and keep routine dependency updates on `dev`.
- Allow the Bun shell integration test to use its existing 15-second child
  process budget on Windows CI instead of timing out after five seconds.
- Publication scans cover every tracked file and publishable new source file,
  plus all fetched Git history, without path exclusions or inline suppressions.
  Local credential/configuration folders are ignored, and documentation omits
  internal project names and directory structures.
- Experimental Emdeck-owned headless session server and optional Background
  sessions view. Local/SSH workspace inventories, unattached agent status,
  explicit control ownership, detach/stop, and cold layout restoration.
- Authenticated bounded JSON API and CLI for pane creation, input, prompts,
  waits and lifecycle reports. Opt-in Claude hook adapter and registered native
  Claude/Codex resume; standalone Rust binary has no Tauri/WebView dependency.

- Optional Workspaces terminal view with working-directory spaces, session tabs,
  attention filtering, and preserved terminal/editor lifetime.
- Saved, explicit connections to existing cmux TUI and tmux sessions over SSH,
  with custom SSH shell/command support, disconnect and reconnect controls.
- Claude Remote Control and other HTTPS provider-session links open their
  official browser interfaces. Remote status/usage capabilities are labeled.
- Native argv validation and per-window ownership; no automatic connection,
  remote server installation, provider login, or local usage probing for
  remotes.

- Keep local and background sessions together when returning to Split view after
  focusing a session. Selecting a session no longer silently narrows All
  sessions to one workspace, and selecting outside a workspace filter reveals
  the combined view without restarting or reconnecting terminals.

- Keep dialog titles, text, fields and actions inside the window. Long paths
  wrap without scrolling confirmations sideways, and settings, connection forms
  and merge dialogs remain scrollable in small or zoomed windows.

- Show the current branch first and main next in the local branch dropdown.
  Nested current branches show their full path at the top without duplicate
  entries; filtering and branch switches keep the ordering up to date.

- Update the TLS libraries used by remote sessions with upstream security fixes.

- Keep the Git blame popup inside short windows when commit details change its
  height.

- Refresh supported JavaScript and Rust dependency patches after the security
  audit so the IDE and its test tooling use fixed releases where compatible.
- Set the macOS deployment target to 11.0 so the native voice library compiles
  on both Intel and Apple Silicon builds.

- Project settings are stored in a gitignored `.emdeck/` folder, so each project
  keeps its own accent, theme, layout and run configurations across restarts.
  Settings you have not overridden still follow your global defaults. A setting
  changed moments before you close a window or reload is written on the way out
  instead of being discarded with the pending save.

- Give narrow terminal panes a two-line task name above their status and
  controls, keeping local and background tasks identifiable in crowded split
  views.
- Truncate long session tabs with an ellipsis and show the full task name on
  hover.

- Add a remote compute connection to browse an agent pool, watch workers, launch
  sessions and review reports. Each user chooses their client and workspace.

- Improve remote terminal responsiveness by reusing authenticated TLS
  connections, disabling packet coalescing delays and batching queued keyboard
  input. Older session servers remain compatible; update both machines to enable
  connection reuse.
- Fix terminal launch menu actions being dismissed before they run on macOS. Add
  WebKit regression coverage for terminal creation and menu navigation.

- Shorten the assistant's speech pause and transcription time, show each setup
  stage, and add live microphone and playback waveforms. Use a local Kokoro
  natural voice after its first download, with a system-voice fallback while it
  loads. Assistant replies continue to use the signed-in Codex subscription.

- Play distinct sounds when local or connected background sessions need input,
  finish, or fail. Settings includes a master switch, event switches, volume,
  sound previews and an option to notify only while the window is unfocused.
  Opening, reconnecting and repeated status updates stay silent.

- Configure the terminal font family and line height in Settings for ordinary
  and background terminals. Leave the font blank to use the default font stack.

- Click local HTML file paths in terminal output to open them in the default
  browser, including Windows paths and generated documents outside the project.
  Ctrl-click or Cmd-click keeps opening project source references in the editor.

- Keep a project's terminals when you close it. Reopening the folder restores
  the panes it had, with their names, commands, folders, shells, colors and
  remote connections. Claude and Codex panes come back on the conversation they
  were on rather than starting a new one.

- Name a terminal from the terminal itself: click its title in the pane header,
  or double-click its session tab in the Workspaces view. Naming was previously
  reachable only from the Agents overview. A fixed name keeps overriding the
  title the agent reports, and clearing it follows that title again.

- Copy selected text from background sessions and use Command+C in macOS
  terminals.
- Paste clipboard images and files into background sessions, including connected
  machines, through bounded uploads that are removed with the session.
- Read interactive shell configuration when launching agents through bash or
  zsh, and show normal Windows paths in new PowerShell terminal prompts.

## 0.1.22 — First public beta

- Lightweight file editing, Markdown previews, and independent project windows.
- Multiple terminal agents with configurable layouts and usage summaries.
- Git branch trees and action submenus, diff tabs, merge conflict tools and
  worktrees.
- Detected/custom run commands, recent commands, and Bun support.
- Dark/light themes, persistent layout, and last-project restoration.
- Organized feature architecture and typed native command boundaries.
- Open-source license, contributor/security/privacy documentation, and bundled
  dependency notices.
- Patched test dependencies, source/history secret scans, Rust advisory checks,
  and immutable CI action references.
- Four-target build/release workflows, signing integration, checksums, installer
  checks and an opt-in terminal soak test.
- Atomic saves retry brief Windows file locks while preserving external-change
  checks and unsaved editor content.
- Terminal layout and size changes keep following live output when the pane was
  at the bottom, while preserving deliberate scrollback reading.
- Windows terminals preserve launch-environment overrides, including tools added
  to `PATH` by a shell or tool manager.

**Unsigned beta:** Windows builds are unsigned; macOS builds use ad-hoc signing
without notarization. Operating-system warnings or device policy may prevent
launching them.

Test environments: Windows 11 x64 locally and Windows Server 2025 x64 in CI,
macOS 15.7.9 on Apple Silicon and Intel, and Ubuntu 24.04.5 x64. Linux downloads
are Ubuntu `.deb` packages. Other OS versions/distributions are not covered by
these results.

Auto-update, durable recovery of unsaved files, and agent reattachment after a
restart are not included. Provider usage fields depend on the installed CLI and
account. See [Validation](docs/VALIDATION.md) and the release's validation
record for completed checks and measurement scope.

## 0.1.21 — Unpublished release candidate

Installed Windows validation found that the terminal library replaced inherited
`PATH` entries with registry defaults, hiding Bun installed by the CI setup.
Publication was held for the 0.1.22 fix; the existing candidate tag was
preserved.

## 0.1.20 — Unpublished release candidate

Release validation found that resizing streaming terminal panes could leave
their views in older scrollback. Output remained intact. Publication was held
for the 0.1.21 fix; the existing candidate tag was preserved.

Earlier versions were local development builds. Their validation history remains
in `docs/VALIDATION.md`.
