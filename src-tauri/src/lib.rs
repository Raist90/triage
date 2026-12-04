use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read};
use std::path::PathBuf;
use std::process::{Child, ChildStderr, ChildStdout, Command, Stdio};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::Manager;

const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);
const PATH_TIMEOUT: Duration = Duration::from_secs(2);
const STDERR_TAIL: usize = 20;
const FALLBACK_PATH: &str = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin";

/// The one line the Go sidecar prints on stdout before it serves requests.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Handshake {
    pub port: u16,
    pub token: String,
}

/// Owns the bundled `triage-server` child and the handshake it reported.
struct Sidecar {
    child: Mutex<Option<Child>>,
    handshake: Mutex<Option<Result<Handshake, String>>>,
    ready: Condvar,
    stderr: Mutex<VecDeque<String>>,
}

impl Default for Sidecar {
    fn default() -> Self {
        Self {
            child: Mutex::new(None),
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
        // handshake, so the shell must not spawn a second server.
        if cfg!(debug_assertions) {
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
            .env("PATH", login_path());
        if let Ok(shell) = std::env::var("SHELL") {
            command.env("SHELL", shell);
        }
        if let Ok(home) = std::env::var("HOME") {
            command.env("HOME", home);
        }
        if let Ok(tmp) = std::env::var("TMPDIR") {
            command.env("TMPDIR", tmp);
        }

        let mut child = match command.spawn() {
            Ok(child) => child,
            Err(error) => {
                self.resolve(Err(format!(
                    "failed to start triage-server at {}: {error}",
                    path.display()
                )));
                return;
            }
        };

        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        *self.child.lock().unwrap() = Some(child);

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

    fn wait_for_handshake(&self) -> Result<Handshake, String> {
        let deadline = Instant::now() + HANDSHAKE_TIMEOUT;
        let mut slot = self.handshake.lock().unwrap();
        loop {
            if let Some(result) = slot.as_ref() {
                return result.clone();
            }
            let now = Instant::now();
            if now >= deadline {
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
        let child = self.child.lock().unwrap().take();
        if let Some(mut child) = child {
            terminate(&mut child);
        }
    }
}

#[tauri::command]
fn handshake(state: tauri::State<'_, Arc<Sidecar>>) -> Result<Handshake, String> {
    state.wait_for_handshake()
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
/// sidecar.
fn login_path() -> String {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".to_string());
    let mut child = match Command::new(&shell)
        .args(["-ilc", "printf %s \"$PATH\""])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
    {
        Ok(child) => child,
        Err(_) => return FALLBACK_PATH.to_string(),
    };

    let deadline = Instant::now() + PATH_TIMEOUT;
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break,
            Ok(Some(_)) | Err(_) => return FALLBACK_PATH.to_string(),
            Ok(None) if Instant::now() < deadline => {
                thread::sleep(Duration::from_millis(50));
            }
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                return FALLBACK_PATH.to_string();
            }
        }
    }

    let mut output = String::new();
    if child
        .stdout
        .take()
        .is_some_and(|mut stdout| stdout.read_to_string(&mut output).is_ok())
    {
        if let Some(path) = output.lines().rev().find(|line| line.contains('/')) {
            let path = path.trim();
            if !path.is_empty() {
                return path.to_string();
            }
        }
    }
    FALLBACK_PATH.to_string()
}

/// Asks for SIGTERM, waits briefly for the Go graceful shutdown, then kills.
fn terminate(child: &mut Child) {
    let _ = Command::new("kill")
        .arg("-TERM")
        .arg(child.id().to_string())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();

    let deadline = Instant::now() + Duration::from_secs(2);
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
}
