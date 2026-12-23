# Emdeck governance

Emdeck is an Apache-2.0 open-source project maintained by Erdos Miller. Everyone
may use the source, fork it, report bugs, discuss ideas, and propose changes.
Public visibility does not grant write or merge access to the official
repository.

## Maintainers

- [neek922](https://github.com/neek922)
- [ken-at-em](https://github.com/ken-at-em)
- [mikeyhowk](https://github.com/mikeyhowk)
- [aerdos](https://github.com/aerdos)
- [AnatoliiMotornyi](https://github.com/AnatoliiMotornyi)

These maintainers own triage, technical decisions, reviews, merges, and
releases. `.github/CODEOWNERS` lists them for all paths, including workflows and
governance files. Changes to maintainership follow the same reviewed
pull-request process.

## Change process

1. Discuss substantial new behavior in an issue or Ideas discussion before
   implementing it. Small fixes can arrive directly as pull requests.
2. Work in a fork or, with write access, any non-`main` branch in the official
   repository. Open a PR from any branch or fork when the change is ready for
   `main`; direct pushes to `main` are blocked.
3. A maintainer inspects external pull requests before approving their workflows
   to run. This authorizes the checks, not the proposed change or merge.
4. Pass the fast Windows, both macOS, Linux, and security/license checks.
   Resolve review conversations and update against the target branch when
   required. Run the full local suite for code changes; release packaging
   validates the native application on each platform.
5. Obtain at least one independent maintainer approval. The author cannot
   approve their own PR. New commits rerun checks without automatically
   dismissing earlier approvals; reviewers can reassess substantive changes.
6. A designated maintainer merges the PR into `main`. `dev` may be used for
   integration but is not a required intermediate branch.

`main` is the reviewed release source and remains protected from force pushes
and deletion. Other branches may be created and updated by people with write
access. Checks and reviews on `main` also apply to administrators; auto-merge
and automatic branch deletion remain disabled. Organization owners retain
control over repository settings and access.

## Feedback and decisions

[Discussions](https://github.com/Erdos-Miller/emdeck/discussions) hosts
questions, ideas, and announcements.
[Issues](https://github.com/Erdos-Miller/emdeck/issues) tracks reproducible bugs
and concrete feature requests. Maintainers record scope, status, and reasons for
declining or deferring work in those public threads.

Reactions inform priorities alongside reliability, security, cross-platform
behavior, and Emdeck's lightweight design. They do not promise a release date.
The [roadmap](docs/ROADMAP.md) links to current status queues. Maintainers mark
well-scoped tasks as `help wanted` or `good first issue`; a new request is not
automatically an accepted task.

Follow the [Code of Conduct](CODE_OF_CONDUCT.md). Report vulnerabilities through
the private process in [SECURITY.md](SECURITY.md), never through public
feedback.
