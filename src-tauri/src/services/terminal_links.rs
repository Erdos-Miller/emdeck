use crate::services::workspace::{self, err, Result};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

fn is_html(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            extension.eq_ignore_ascii_case("html") || extension.eq_ignore_ascii_case("htm")
        })
}

// Absolute local HTML links are an explicit browser-open request, including
// generated documents outside the project. This does not authorize editor IO.
fn html_path(root: &Path, cwd: &str, value: &str) -> Result<PathBuf> {
    if value.is_empty()
        || value.len() > 32768
        || value.chars().any(char::is_control)
        || value.starts_with("\\\\")
        || value.starts_with("//")
        || !is_html(Path::new(value))
    {
        return Err("Choose a local .html or .htm file to open in the browser.".into());
    }
    let path = Path::new(value);
    let resolved = if path.is_absolute() {
        path.canonicalize().map_err(err)?
    } else {
        let directory = workspace::resolve(root, cwd, false)?;
        if !directory.is_dir() {
            return Err("Terminal working directory must be a folder.".into());
        }
        let relative = Path::new(cwd).join(path);
        workspace::resolve(root, &relative.to_string_lossy(), false)?
    };
    #[cfg(windows)]
    if resolved.to_string_lossy().starts_with("\\\\?\\UNC\\") {
        return Err("Only files on this computer can open from a terminal HTML link.".into());
    }
    if !resolved.is_file() || !is_html(&resolved) {
        return Err("The link must point to an existing HTML file.".into());
    }
    Ok(resolved)
}

pub fn open_html(root: &Path, cwd: &str, value: &str) -> Result<()> {
    let path = html_path(root, cwd, value)?;
    #[cfg(windows)]
    let mut command = {
        use std::os::windows::process::CommandExt;
        let mut command = Command::new("explorer.exe");
        command
            .arg(path.to_string_lossy().trim_start_matches("\\\\?\\"))
            .creation_flags(0x08000000);
        command
    };
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = Command::new("open");
        command.arg(&path);
        command
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut command = {
        let mut command = Command::new("xdg-open");
        command.arg(&path);
        command
    };
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(err)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_relative_reports_from_the_terminal_directory_and_absolute_reports_outside_project()
    {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("project");
        std::fs::create_dir_all(root.join("reports")).unwrap();
        let root = root.canonicalize().unwrap();
        let report = root.join("reports").join("Integration plan.HTML");
        let outside = temp.path().join("outside.htm");
        for path in [&report, &outside] {
            std::fs::write(path, "<html>Test document</html>").unwrap();
        }
        assert_eq!(
            html_path(&root, "reports", "Integration plan.HTML").unwrap(),
            report.canonicalize().unwrap()
        );
        assert_eq!(
            html_path(&root, "", &outside.to_string_lossy()).unwrap(),
            outside.canonicalize().unwrap()
        );
    }

    #[test]
    fn rejects_non_html_missing_directories_remote_paths_and_relative_escapes() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        std::fs::create_dir(root.join("folder.html")).unwrap();
        std::fs::write(root.join("script.cmd"), "@echo test").unwrap();
        for value in [
            "",
            "missing.html",
            "folder.html",
            "script.cmd",
            "../outside.html",
            "https://example.test/report.html",
            "file:///report.html",
            "//server/report.html",
            "\\\\server\\share\\report.html",
            "report.html\n",
            "report.html\0.exe",
        ] {
            assert!(html_path(&root, "", value).is_err(), "{value:?}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn rejects_html_symlinks_to_executables_or_relative_targets_outside_the_project() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("project");
        std::fs::create_dir(&root).unwrap();
        let root = root.canonicalize().unwrap();
        let executable = root.join("script.sh");
        std::fs::write(&executable, "echo test").unwrap();
        std::os::unix::fs::symlink(&executable, root.join("script.html")).unwrap();
        assert!(html_path(&root, "", "script.html").is_err());
        let outside = temp.path().join("outside.html");
        std::fs::write(&outside, "Test").unwrap();
        std::os::unix::fs::symlink(outside, root.join("outside.html")).unwrap();
        assert!(html_path(&root, "", "outside.html").is_err());
    }
}
