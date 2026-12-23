# Dependency review

Reviewed for the first public beta candidate on 2026-09-09.

## JavaScript

Vitest was upgraded from 3.2.7 to 4.1.11 to address
[GHSA-82fw-gwwq-j7x9](https://github.com/advisories/GHSA-82fw-gwwq-j7x9). This
was a development-server/test-mocking advisory, not an identified runtime
exploit in the packaged IDE. The upgraded unit and integration tests pass.
`bun audit` is a blocking CI check, including development dependencies.

The Kokoro voice worker uses the web export of Transformers.js 3.8.1. Its
declared `sharp` and `onnxruntime-node` dependencies serve only the Node export.
The Bun lockfile pins `sharp` 0.35.5 and `tar` 8.0.2 through overrides to
replace the vulnerable versions pulled in by those Node dependencies. Neither
package enters Emdeck's browser bundle; review these pins when Transformers.js
updates.

Reviewed again on 2026-10-20 for PR #50: Vite 7.3.7 and source-map-js 1.2.2
address the launch-editor advisories
[GHSA-587h-7wmj-h5pm](https://github.com/advisories/GHSA-587h-7wmj-h5pm),
[GHSA-698v-4r3x-3vcv](https://github.com/advisories/GHSA-698v-4r3x-3vcv),
[GHSA-r825-w8mm-5pxw](https://github.com/advisories/GHSA-r825-w8mm-5pxw), and
the source-map parsing advisory
[GHSA-68fv-2mgg-jv7q](https://github.com/advisories/GHSA-68fv-2mgg-jv7q). Only
the development dependency graph changes; production notices are unchanged.

## Rust

Tauri 2.12 moves the desktop runtime to `tao` 0.37.3, which fixes
[RUSTSEC-2026-0717](https://rustsec.org/advisories/RUSTSEC-2026-0717.html). This
raises the minimum Rust version for Emdeck from 1.89 to 1.90. Compatible patch
releases also update cookie, rustix, serde_json, tokio and url; trash 5.4.2
replaces its unmaintained chrono dependency with jiff. The new Tauri urlpattern
graph also removes the five `unic-*` maintenance notices, so their obsolete
audit acknowledgments were removed. The JavaScript Tauri API is pinned to 2.12.0
to match the native runtime's major and minor version.

The macOS deployment target is 11.0 in Cargo's CMake environment and the app
bundle. Whisper's bundled C++ code uses filesystem APIs unavailable under the
previous 10.13 target; macOS 11 also supports both Intel and Apple Silicon.

The 2026-10-20 review updates rustls to 0.23.46 and rustls-webpki to 0.103.16.
These compatible patches address
[RUSTSEC-2026-0346](https://rustsec.org/advisories/RUSTSEC-2026-0346.html),
[RUSTSEC-2026-0347](https://rustsec.org/advisories/RUSTSEC-2026-0347.html),
[RUSTSEC-2026-0348](https://rustsec.org/advisories/RUSTSEC-2026-0348.html),
[RUSTSEC-2026-0349](https://rustsec.org/advisories/RUSTSEC-2026-0349.html), and
[RUSTSEC-2026-0382](https://rustsec.org/advisories/RUSTSEC-2026-0382.html). None
of these vulnerability IDs is ignored.

The four-target audit found maintenance advisories for the following transitive
dependencies. The reviewed graph has no compatible replacement for these
packages through Tauri.

GitHub additionally identified
[RUSTSEC-2024-0429](https://rustsec.org/advisories/RUSTSEC-2024-0429.html) in
GLib 0.18.5. The initial audit's default excluded transitive unsoundness
notices; `unsound = "all"` now makes these blocking. Tauri's Linux GTK3 stack
requires this GLib version family, so Emdeck vendors the published crate with
the upstream two-line iterator fix as `0.18.5+emdeck.1`. See
[the backport record](../src-tauri/vendor/README.md). The audit verifies source
hashes and the resolved Cargo graph because cargo-deny does not match registry
advisories against local path packages. Linux CI exercises a string iterator
regression with optimization. No GLib advisory is ignored in the audit
configuration.

| Advisory                                                              | Package          | Dependency path                       |
| --------------------------------------------------------------------- | ---------------- | ------------------------------------- |
| [RUSTSEC-2024-0370](https://rustsec.org/advisories/RUSTSEC-2024-0370) | proc-macro-error | Linux GTK3 build macros through Tauri |
| [RUSTSEC-2026-0370](https://rustsec.org/advisories/RUSTSEC-2026-0370) | zvariant         | Linux Tauri single-instance → zbus 5  |
| [RUSTSEC-2026-0371](https://rustsec.org/advisories/RUSTSEC-2026-0371) | zbus_names       | Linux Tauri single-instance → zbus 5  |
| [RUSTSEC-2026-0372](https://rustsec.org/advisories/RUSTSEC-2026-0372) | zvariant_derive  | Linux Tauri single-instance → zbus 5  |

The three zbus-related notices were reviewed on 2026-10-20. Upstream
[merged these crates into zbus 6](https://github.com/z-galaxy/zbus/issues/2043).
The locked single-instance plugin 2.4.4 uses zbus 5; the latest released plugin
[2.5.4 also requires zbus ^5.9](https://crates.io/api/v1/crates/tauri-plugin-single-instance/2.5.4/dependencies).
A compatible plugin update therefore cannot remove these crates yet. These
specific maintenance acknowledgments remain until Tauri supports zbus 6; no
vulnerability or unsoundness advisory is waived.

`deny.toml` acknowledges only these exact maintenance IDs with reasons. All new
advisories remain blocking. Unused acknowledgments fail CI, so they must be
removed when an upstream update eliminates the dependency. Review this table
with every Tauri update and before each release; an acknowledgment is not a fix
for abandoned upstream maintenance.

## Licenses and source availability

JavaScript release tooling checks SPDX expressions for installed production and
development packages and gathers full supplied notices for production packages.
The Kokoro voice worker uses the web export of Transformers.js 3.8.1. Its
`sharp` and `onnxruntime-node` dependencies serve the Node export and are
excluded from the JavaScript notice graph because neither enters Emdeck's
browser assets. The exclusion is version-pinned so an upstream update requires
review. The `guid-typescript` 1.0.9 tarball declares ISC but omits its license
file. Its pinned notice uses the standard ISC text with the
[upstream author's name](https://github.com/snico-dev/guid-typescript) and must
be reviewed if that package changes. The ONNX Runtime web and common npm
tarballs also omit license files; their pinned notices use the
[MIT license from the upstream repository](https://github.com/microsoft/onnxruntime/blob/main/LICENSE).
Rust tooling checks all planned target graphs and includes native/build notices.
The speech dependency graph adds `webpki-roots` under
[CDLA Permissive 2.0](https://cdla.dev/permissive-2-0/) for certificate data and
`whisper-rs`/`whisper-rs-sys` under [Unlicense](https://unlicense.org/). Both
terms were reviewed before adding their exact SPDX identifiers to the Rust
license allowlists; generated notices retain their full texts. MPL-2.0
dependencies remain unmodified; the notices link to their corresponding source
crate archives. Creative Commons attribution data in development tooling is not
bundled into the IDE. Review any newly introduced license before adding it to an
allowlist.

The generated reports cover package-manager dependencies. Platform system
components require a packaging review; the beta distributes an Ubuntu `.deb`
using system-managed shared libraries. AppImage distribution is deferred; do not
treat these reports as an inventory of every byte in an installer. Tauri's
distribution dependencies and separately installed Git/agent CLIs retain their
own license terms.
