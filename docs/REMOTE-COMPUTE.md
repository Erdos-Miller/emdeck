# Remote compute connections

An agent pool is one remote connection. A local command-line client manages the
endpoint, credentials, permissions and machines. Emdeck uses its version 1
inventory stream and starts a local terminal when you attach.

![A running task under a parked agent in the demo workspace](screenshots/remote-compute.png)

This example uses a synthetic project. The worker can keep running while its
parent agent is parked. Watching the worker leaves the parent parked.

## Add a connection

1. Install a compatible client on the Emdeck search path. Configure the service
   endpoint and sign in with that client.
2. Open a project. In the terminal toolbar, choose **Remote connections** and
   **Add connection**.
3. Select **Remote compute · agent pool**. Enter a display name, the client
   executable name and the workspace identifier. Save the connection.
4. Select **Connect**. Emdeck shows the connection under its display name in the
   terminal menu. You can also open it from **Workspaces → Connections**.
5. Select a running session to watch it. If the client does not allow Watch,
   Emdeck shows the session details. Use **Needs attention** to find alerts,
   waiting agents and failed tasks.

Connections belong to the local user. Saving a connection, opening a project and
restarting Emdeck do not connect. Disconnect before editing, removing or
switching a pool in the same window. The client and workspace come from the
saved connection. A repository cannot define the executable.

### Client requirements

The client must support the version 1 agent pool interface. A generic shell, an
SSH host or a browser URL cannot supply this interface.

- `watch --json --workspace <id>` emits one JSON object per line. Each snapshot
  identifies the viewer and workspace. Changes carry a generation and sequence
  number. The desktop app accepts only the inventory fields it displays.
- `attach <session-id>` uses one of `--watch`, `--drive` or `--shell`. The
  client must detach locally when its terminal closes. Session IDs and agent
  names must identify a single target across the client's workspaces.
- `task` and `open` accept `--repo`, `--from`, `--idempotency-key` and `--json`.
  The repository selects the launch workspace. The inventory filter does not
  limit which repository the client can start.
- `report`, `say`, `stop` and `agent wake|park|say` must accept `--json`. The
  client must check permissions for each action.

## Work with a session

- **Watching** means the terminal is read-only. The remote screen can be smaller
  than the pane. Use **Take control** to type or **Shell** to open a shell on
  the worker. Select **Watch** to return to read-only mode.
- Use **Message** to send instructions. Open **More actions** for session
  details, **Park** or **Stop task**. The client controls access.
- Each project window has one pool terminal. Switching views keeps it attached.
  Opening another pool terminal replaces the local attachment. Disconnecting
  leaves the remote session running. Select the same session to reconnect.
- Inspecting a parked agent leaves it parked. **Wake** starts a machine. Sending
  a message to a durable agent can also wake it. Confirm these actions only when
  you want the machine to run. **Park** and **Stop task** change remote state
  and require confirmation.
- If the client returns a partial inventory, Emdeck marks retained entries as
  stale. Wait for a complete snapshot before starting another operation. If the
  inventory process stops, select **Reconnect inventory**. The open terminal
  stays connected while the inventory refreshes. Signing out or switching
  projects closes the pool.

## Start and review work

1. Select **New pool session**. Choose **Task** or **Interactive**.
2. Check the repository and remote branch or commit. Local edits stay on this
   computer. Starting a session can incur charges.
3. If the reply is lost, check the inventory. Retrying the same form without
   edits reuses the request key. A new form or an edit creates a new key.
4. Expand **Recent** to see finished tasks. The section starts collapsed. Search
   and **Needs attention** reveal matches. Clear the filters to restore your
   earlier choice.
5. Select a finished task to read its report when available. **Compare last
   push** shows the difference between the base and pushed commits. Open the
   matching repository and fetch both commits first.
