use std::collections::VecDeque;
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, ChildStderr, ChildStdout, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::Manager;

const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);
const PATH_TIMEOUT: Duration = Duration::from_secs(2);
const STDERR_TAIL: usize = 20;
const FALLBACK_PATH: &str = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin";
/// Marks the PATH line in the login shell output so rc-file chatter is ignored.
const PATH_SENTINEL: &str = "__TRIAGE_PATH__";

/// The one line the Go sidecar prints on stdout before it serves requests.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Handshake {
    pub port: u16,
    pub token: String,
}

/// Owns the bundled `triage-server` child and the handshake it reported.
struct Sidecar {
    child: Mutex<Option<Child>>,
    stopping: AtomicBool,
    handshake: Mutex<Option<Result<Handshake, String>>>,
    ready: Condvar,
    stderr: Mutex<VecDeque<String>>,
}

impl Default for Sidecar {
    fn default() -> Self {
        Self {
            child: Mutex::new(None),
            stopping: AtomicBool::new(false),
            handshake: Mutex::new(None),
            ready: Condvar::new(),
            stderr: Mutex::new(VecDeque::new()),
        }
    }
}

impl Sidecar {
    /// Starts the sidecar on its own thread so window creation is not delayed by
    /// resolving the login shell PATH.
    fn start(self: Arc<Self>) {
        // In dev, `make app` runs the Go server itself and Vite serves the
        // handshake, so the shell must not spawn a second server. Resolve a
        // clear error anyway: a debug build that loads production assets
        // (e.g. `tauri build --debug`) calls the `handshake` command and would
        // otherwise block the full timeout on a sidecar that never starts.
        if cfg!(debug_assertions) {
            self.resolve(Err(
                "triage-server is not spawned in a debug build; the Vite dev server serves the handshake"
                    .to_string(),
            ));
            return;
        }
        thread::spawn(move || self.spawn());
    }

    fn spawn(self: Arc<Self>) {
        let path = match sidecar_path() {
            Some(path) => path,
            None => {
                self.resolve(Err(
                    "triage-server is missing from the app bundle".to_string()
                ));
                return;
            }
        };

        let mut command = Command::new(&path);
        command
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .env("PATH", login_path())
            // The sidecar polls this pid so it cannot outlive an app killed
            // without running its exit handler. It must be set before spawn so
            // a death during sidecar startup is caught too.
            .env("TRIAGE_PARENT_PID", std::process::id().to_string());
        if let Ok(shell) = std::env::var("SHELL") {
            command.env("SHELL", shell);
        }
        if let Ok(home) = std::env::var("HOME") {
            command.env("HOME", home);
        }
        if let Ok(tmp) = std::env::var("TMPDIR") {
            command.env("TMPDIR", tmp);
        }

        // Hold the child slot across spawn and store so stop() cannot run in the
        // window where the process exists but nothing owns it.
        let (stdout, stderr) = {
            let mut slot = self.child.lock().unwrap();
            if self.stopping.load(Ordering::SeqCst) {
                drop(slot);
                // Nothing was spawned, so resolve now. Otherwise a handshake
                // waiter blocks the full timeout for a child that never starts.
                self.resolve(Err(
                    "triage-server was stopped before it started".to_string()
                ));
                return;
            }
            let mut child = match command.spawn() {
                Ok(child) => child,
                Err(error) => {
                    drop(slot);
                    self.resolve(Err(format!(
                        "failed to start triage-server at {}: {error}",
                        path.display()
                    )));
                    return;
                }
            };
            let stdout = child.stdout.take();
            let stderr = child.stderr.take();
            *slot = Some(child);
            (stdout, stderr)
        };

        if let Some(stderr) = stderr {
            let sidecar = Arc::clone(&self);
            thread::spawn(move || drain_stderr(sidecar, stderr));
        }
        if let Some(stdout) = stdout {
            let sidecar = Arc::clone(&self);
            thread::spawn(move || read_handshake(sidecar, stdout));
        } else {
            self.resolve(Err("triage-server stdout is not piped".to_string()));
        }
    }

    fn resolve(&self, result: Result<Handshake, String>) {
        let mut slot = self.handshake.lock().unwrap();
        if slot.is_none() {
            *slot = Some(result);
        }
        self.ready.notify_all();
    }

    /// Blocks until the sidecar reports a handshake. On timeout the child is
    /// stopped so a sidecar that never reported cannot hold its port for the
    /// rest of the session.
    fn wait_for_handshake(&self) -> Result<Handshake, String> {
        let deadline = Instant::now() + HANDSHAKE_TIMEOUT;
        let mut slot = self.handshake.lock().unwrap();
        loop {
            if let Some(result) = slot.as_ref() {
                return result.clone();
            }
            let now = Instant::now();
            if now >= deadline {
                drop(slot);
                self.stop();
                return Err(format!(
                    "triage-server did not report a handshake within {}s{}",
                    HANDSHAKE_TIMEOUT.as_secs(),
                    self.stderr_tail()
                ));
            }
            let (next, _) = self.ready.wait_timeout(slot, deadline - now).unwrap();
            slot = next;
        }
    }

    fn stderr_tail(&self) -> String {
        let tail = self.stderr.lock().unwrap();
        if tail.is_empty() {
            String::new()
        } else {
            format!(
                " (stderr: {})",
                tail.iter().cloned().collect::<Vec<_>>().join(" | ")
            )
        }
    }

    fn stop(&self) {
        let child = {
            let mut slot = self.child.lock().unwrap();
            self.stopping.store(true, Ordering::SeqCst);
            slot.take()
        };
        // A stopped sidecar will never report a handshake, so wake any waiter
        // now instead of leaving it blocked for the full timeout.
        self.resolve(Err("triage-server was stopped".to_string()));
        if let Some(mut child) = child {
            terminate(&mut child);
        }
    }
}

/// Runs on the async runtime's blocking pool: `wait_for_handshake` may block
/// for the full timeout, which must never happen on the main event-loop thread.
#[tauri::command]
async fn handshake(state: tauri::State<'_, Arc<Sidecar>>) -> Result<Handshake, String> {
    let sidecar = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || sidecar.wait_for_handshake())
        .await
        .map_err(|error| format!("handshake task failed: {error}"))?
}

fn read_handshake(sidecar: Arc<Sidecar>, stdout: ChildStdout) {
    let mut reader = BufReader::new(stdout);
    let mut line = String::new();
    match reader.read_line(&mut line) {
        Ok(0) => sidecar.resolve(Err(format!(
            "triage-server exited before printing a handshake{}",
            sidecar.stderr_tail()
        ))),
        Ok(_) => {
            let parsed = parse_handshake(&line);
            match &parsed {
                Ok(handshake) => sidecar.resolve(Ok(handshake.clone())),
                Err(error) => sidecar.resolve(Err(format!("{error}{}", sidecar.stderr_tail()))),
            }
            // The sidecar never writes another stdout line, but drain it so a
            // full pipe can never block the child.
            for line in reader.lines().map_while(Result::ok) {
                eprintln!("triage-server: {line}");
            }
        }
        Err(error) => sidecar.resolve(Err(format!(
            "failed to read the triage-server handshake: {error}"
        ))),
    }
}

fn drain_stderr(sidecar: Arc<Sidecar>, stderr: ChildStderr) {
    for line in BufReader::new(stderr).lines().map_while(Result::ok) {
        eprintln!("triage-server: {line}");
        let mut tail = sidecar.stderr.lock().unwrap();
        if tail.len() == STDERR_TAIL {
            tail.pop_front();
        }
        tail.push_back(line);
    }
}

/// Parses the sidecar's handshake line. The webview expects exactly a numeric
/// `port` and a string `token`; everything else is an error.
fn parse_handshake(line: &str) -> Result<Handshake, String> {
    let value: serde_json::Value = serde_json::from_str(line.trim())
        .map_err(|error| format!("handshake is not JSON: {error}"))?;
    let port = value
        .get("port")
        .and_then(serde_json::Value::as_u64)
        .filter(|port| *port > 0 && *port <= u16::MAX as u64)
        .ok_or_else(|| "handshake is missing a valid port".to_string())?;
    let token = value
        .get("token")
        .and_then(serde_json::Value::as_str)
        .filter(|token| !token.is_empty())
        .ok_or_else(|| "handshake is missing a token".to_string())?;
    Ok(Handshake {
        port: port as u16,
        token: token.to_string(),
    })
}

/// The bundled binary sits next to the main executable inside the app.
fn sidecar_path() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let candidate = exe.parent()?.join("triage-server");
    candidate.is_file().then_some(candidate)
}

/// Resolves the user's interactive PATH once. A GUI launch inherits a minimal
/// PATH, which hides `git`, `gh`, `sem`, `claude` and `opencode` from the Go
/// sidecar. The bound is deliberate: a slow rc file can delay the sidecar start
/// by up to `PATH_TIMEOUT`, well inside `HANDSHAKE_TIMEOUT`, and the alternative
/// (caching PATH across launches) hides tools installed since the last launch.
fn login_path() -> String {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".to_string());

    // Capture to a file, not a pipe. An interactive rc file can leave stdout
    // open in a background process, which would block a pipe read forever.
    let output_path = std::env::temp_dir().join(format!(
        "triage-path-{}-{}",
        std::process::id(),
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |since| since.as_nanos())
    ));
    let output_file = match File::create(&output_path) {
        Ok(file) => file,
        Err(error) => {
            eprintln!("triage: cannot create a file for the login shell PATH: {error}");
            return FALLBACK_PATH.to_string();
        }
    };

    let mut child = match Command::new(&shell)
        .args(["-ilc", "printf '__TRIAGE_PATH__%s\\n' \"$PATH\""])
        .stdout(Stdio::from(output_file))
        .stderr(Stdio::null())
        .spawn()
    {
        Ok(child) => child,
        Err(error) => {
            eprintln!("triage: cannot run the login shell {shell} for PATH: {error}");
            let _ = std::fs::remove_file(&output_path);
            return FALLBACK_PATH.to_string();
        }
    };

    let deadline = Instant::now() + PATH_TIMEOUT;
    let exited_cleanly = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status.success(),
            Ok(None) if Instant::now() < deadline => {
                thread::sleep(Duration::from_millis(50));
            }
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                break false;
            }
            Err(_) => break false,
        }
    };

    let mut fallback_reason = None;
    let output = if exited_cleanly {
        std::fs::read_to_string(&output_path).unwrap_or_default()
    } else {
        fallback_reason = Some("the login shell failed or timed out");
        String::new()
    };
    let _ = std::fs::remove_file(&output_path);

    // Take the text after the sentinel, not the last line with a slash: an rc
    // file can print a directory or a warning that would otherwise be read as
    // PATH.
    if let Some(path) = parse_login_path(&output) {
        return path.to_string();
    }
    match fallback_reason {
        Some(reason) => eprintln!("triage: {reason}; using the fallback PATH"),
        None => {
            eprintln!("triage: the login shell reported no PATH; using the fallback PATH")
        }
    }
    FALLBACK_PATH.to_string()
}

/// Extracts PATH from the login shell output. Takes the text after the last
/// sentinel, so rc-file chatter and a line written without a trailing newline
/// are both ignored.
fn parse_login_path(output: &str) -> Option<&str> {
    output
        .lines()
        .rev()
        .find_map(|line| line.rsplit_once(PATH_SENTINEL).map(|(_, path)| path))
        .map(str::trim)
        .filter(|path| !path.is_empty())
}

/// Asks for SIGTERM, waits for the Go graceful shutdown (its own budget is 5s),
/// then kills.
fn terminate(child: &mut Child) {
    // Send the signal directly: the app process may have a stripped PATH, which
    // hides the `kill` binary and leaves the sidecar running until the fallback.
    let _ = unsafe { libc::kill(child.id() as libc::pid_t, libc::SIGTERM) };

    // One second of slack over `shutdownTimeout` in backend/cmd/triage-server.
    let deadline = Instant::now() + Duration::from_secs(6);
    loop {
        match child.try_wait() {
            Ok(Some(_)) | Err(_) => return,
            Ok(None) if Instant::now() < deadline => {
                thread::sleep(Duration::from_millis(50));
            }
            Ok(None) => break,
        }
    }
    let _ = child.kill();
    let _ = child.wait();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(Arc::new(Sidecar::default()))
        .invoke_handler(tauri::generate_handler![handshake])
        .setup(|app| {
            app.state::<Arc<Sidecar>>().inner().clone().start();
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|handle, event| {
        if let tauri::RunEvent::Exit = event {
            handle.state::<Arc<Sidecar>>().stop();
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_a_valid_handshake() {
        let handshake = parse_handshake(r#"{"port":4242,"token":"abc"}"#).unwrap();
        assert_eq!(
            handshake,
            Handshake {
                port: 4242,
                token: "abc".to_string()
            }
        );
    }

    #[test]
    fn rejects_a_malformed_line() {
        assert!(parse_handshake("not json").is_err());
    }

    #[test]
    fn rejects_a_missing_token() {
        assert!(parse_handshake(r#"{"port":1}"#).is_err());
        assert!(parse_handshake(r#"{"port":1,"token":""}"#).is_err());
    }

    #[test]
    fn rejects_a_missing_port() {
        assert!(parse_handshake(r#"{"token":"abc"}"#).is_err());
        assert!(parse_handshake(r#"{"port":0,"token":"abc"}"#).is_err());
    }

    #[test]
    fn reads_path_after_the_sentinel() {
        assert_eq!(parse_login_path("__TRIAGE_PATH__/a:/b\n"), Some("/a:/b"));
    }

    #[test]
    fn ignores_chatter_that_looks_like_a_path() {
        let output = "/some/dir\nwarning: something\n__TRIAGE_PATH__/opt/homebrew/bin:/usr/bin\n";
        assert_eq!(parse_login_path(output), Some("/opt/homebrew/bin:/usr/bin"));
    }

    #[test]
    fn returns_a_stored_error_without_waiting_for_the_timeout() {
        let sidecar = Sidecar::default();
        sidecar.resolve(Err("triage-server is missing".to_string()));

        let started = Instant::now();
        assert_eq!(
            sidecar.wait_for_handshake(),
            Err("triage-server is missing".to_string())
        );
        assert!(started.elapsed() < Duration::from_secs(1));
    }

    #[test]
    fn stop_wakes_a_handshake_waiter() {
        let sidecar = Arc::new(Sidecar::default());
        let waiter = {
            let sidecar = Arc::clone(&sidecar);
            thread::spawn(move || sidecar.wait_for_handshake())
        };

        // Whether the waiter reaches the Condvar before or after this, stop()
        // must leave an error in the slot that resolves it immediately.
        sidecar.stop();

        assert_eq!(
            waiter.join().unwrap(),
            Err("triage-server was stopped".to_string())
        );
    }

    #[cfg(debug_assertions)]
    #[test]
    fn debug_build_resolves_the_handshake_without_spawning() {
        let sidecar = Arc::new(Sidecar::default());
        sidecar.clone().start();

        let started = Instant::now();
        assert!(sidecar.wait_for_handshake().is_err());
        assert!(started.elapsed() < Duration::from_secs(1));
    }

    #[test]
    fn rejects_output_without_a_usable_path() {
        assert_eq!(parse_login_path("Last login: /Users/x\n"), None);
        assert_eq!(parse_login_path("__TRIAGE_PATH__\n"), None);
    }
}
