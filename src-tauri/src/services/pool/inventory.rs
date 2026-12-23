// Select only fields rendered by the UI. The client can add metadata to the
// wire format without exposing private briefs, attachments or delivery details.
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
pub(super) struct Frame {
    pub(super) v: u32,
    seq: u64,
    generation: String,
    #[serde(flatten)]
    event: Event,
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Event {
    Snapshot {
        viewer: Viewer,
        capabilities: Capabilities,
        complete: bool,
        agents: Vec<Agent>,
        sessions: Vec<Session>,
    },
    #[serde(rename = "agent.upsert")]
    AgentUpsert {
        agent: Agent,
    },
    #[serde(rename = "agent.delete")]
    AgentDelete {
        name: String,
    },
    #[serde(rename = "session.upsert")]
    SessionUpsert {
        session: Box<Session>,
    },
    #[serde(rename = "session.delete")]
    SessionDelete {
        id: String,
    },
    Heartbeat,
    Error {
        message: String,
        fatal: bool,
    },
}

#[derive(Serialize, Deserialize)]
struct Viewer {
    person: String,
    workspace: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Capabilities {
    idempotency_key: bool,
    from_revision: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Agent {
    name: String,
    label: Option<String>,
    workspace: String,
    repo: String,
    state: String,
    harness: String,
    parent_agent: Option<String>,
    current_session: Option<String>,
    unacked_alerts: u64,
    pending_messages: u64,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Session {
    id: String,
    workspace: String,
    task: String,
    repo: String,
    step: String,
    agent: Option<String>,
    status: Option<String>,
    agent_name: Option<String>,
    parent_session: Option<String>,
    branch: Option<String>,
    base: Option<String>,
    pushed: Option<String>,
    has_report: bool,
    harness: Option<String>,
    outcome: Option<Outcome>,
    requested_at: u64,
    attach_access: Access,
}

#[derive(Serialize, Deserialize)]
struct Outcome {
    kind: String,
}

#[derive(Serialize, Deserialize)]
struct Access {
    watch: bool,
    drive: bool,
    shell: bool,
    reason: Option<String>,
}
