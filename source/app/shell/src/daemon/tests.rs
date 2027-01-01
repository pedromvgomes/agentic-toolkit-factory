//! These run the real daemon, which `gmake build-app-daemon-binary` builds, and look for it among the
//! machine's processes. Each test starts it through a link of its own, whose path tells its daemons
//! from those of the tests that run beside it.

use std::cell::Cell;
use std::fs;
use std::io::{ErrorKind, Read, Write};
use std::net::TcpStream;
use std::os::unix::fs::{PermissionsExt, symlink};
use std::sync::OnceLock;
use std::sync::mpsc::Receiver;

use super::*;
use crate::tests::folder;

/// Longer than anything here takes, so that only a hang reaches it.
const PATIENCE: Duration = Duration::from_secs(30);
/// Milliseconds after which a start is disturbed: at once, on its way, and about when the daemon
/// answers.
const DURING_A_START: [u64; 8] = [0, 1, 5, 20, 100, 200, 400, 600];
/// Names the program to the process that `the_app_that_is_killed` starts.
const PROGRAM: &str = "FACTORY_TEST_DAEMON";

/// The real daemon.
const DAEMON: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/binaries/agtk-factory-app-daemon-",
    env!("TAURI_ENV_TARGET_TRIPLE")
);

struct Bench {
    folder: PathBuf,
    supervisor: Supervisor,
    /// Whether the daemon answered, each time the supervisor settled.
    settled: Receiver<bool>,
    /// What there was to show.
    heard: Receiver<notifications::Event>,
}

impl Bench {
    fn new(name: &str, limits: Limits) -> Self {
        let folder = folder(name);
        symlink(DAEMON, folder.join("daemon")).unwrap();
        Self::of(folder, limits)
    }

    /// Runs `script` in the daemon's place, for what the real one does not do on request.
    fn scripted(name: &str, script: &str, limits: Limits) -> Self {
        let folder = folder(name);
        let program = folder.join("daemon");
        let source = folder.join("script");
        fs::write(&source, format!("#!/bin/sh\n{script}\n")).unwrap();
        fs::set_permissions(&source, fs::Permissions::from_mode(0o755)).unwrap();
        // Linux runs no file that a process has open for writing, and one started by another test
        // while this one wrote may hold it. `cp` is a process of its own, whose files nobody inherits.
        run(Command::new("cp").arg(&source).arg(&program));
        Self::of(folder, limits)
    }

    fn of(folder: PathBuf, limits: Limits) -> Self {
        let (settle, settled) = mpsc::channel();
        let (hear, heard) = mpsc::channel();
        let shared: Arc<OnceLock<Arc<Mutex<Status>>>> = Arc::default();
        let status = Arc::clone(&shared);
        let settled_now = move || {
            let up = matches!(*status.wait().lock().unwrap(), Status::Up(_));
            let _ = settle.send(up);
        };
        let supervisor =
            Supervisor::new(folder.join("daemon"), limits, settled_now, move |event| {
                let _ = hear.send(event);
            });
        let _ = shared.set(Arc::clone(&supervisor.status));
        Self {
            folder,
            supervisor,
            settled,
            heard,
        }
    }

    fn settle(&self) -> bool {
        self.settled
            .recv_timeout(PATIENCE)
            .expect("the supervisor settles")
    }

    /// Starts the daemon on mock data and returns its connection and process.
    fn start(&self) -> (Connection, u32) {
        self.supervisor.want(true);
        self.settle();
        self.running()
    }

    /// The one daemon that runs.
    fn running(&self) -> (Connection, u32) {
        let connection = self.supervisor.connection().expect("the daemon answers");
        let processes = processes(&self.folder);
        assert_eq!(processes.len(), 1, "{processes:?}");
        (connection, processes[0])
    }

    /// Waits until the one daemon that runs is in the mode `mock_data`, answers and is none of the
    /// `earlier` ones, and returns its process.
    fn replaced(&self, mock_data: bool, earlier: &[u32]) -> u32 {
        let found = Cell::new(0);
        wait_until("the daemon is replaced", || {
            // The process first: once a new one runs, the connection is not that of an earlier one.
            let [(process, mode)] = daemons(&self.folder)[..] else {
                return false;
            };
            found.set(process);
            mode == mock_data
                && !earlier.contains(&process)
                && self.supervisor.connection().is_some()
        });
        found.get()
    }

    fn assert_none_runs(&self) {
        assert!(self.supervisor.connection().is_none());
        let processes = processes(&self.folder);
        assert!(processes.is_empty(), "{processes:?}");
    }
}

impl Drop for Bench {
    fn drop(&mut self) {
        self.supervisor.quit();
        let _ = fs::remove_dir_all(&self.folder);
    }
}

fn run(command: &mut Command) -> String {
    let child = spawn(command.stdout(Stdio::piped())).unwrap();
    let output = child.wait_with_output().unwrap();
    assert!(output.status.success(), "{command:?}");
    String::from_utf8(output.stdout).unwrap()
}

/// The processes that were started from `folder`.
fn processes(folder: &Path) -> Vec<u32> {
    daemons(folder)
        .into_iter()
        .map(|(process, _)| process)
        .collect()
}

/// The processes that were started from `folder`, each with whether it is on mock data.
fn daemons(folder: &Path) -> Vec<(u32, bool)> {
    let program = format!("{}/", folder.display());
    run(Command::new("ps").args(["-axww", "-o", "pid=,command="]))
        .lines()
        .filter(|line| line.contains(&program))
        .map(|line| {
            let process = line.split_whitespace().next().unwrap().parse().unwrap();
            (process, line.contains(" --mock"))
        })
        .collect()
}

fn kill(process: u32) {
    run(Command::new("kill").args(["-KILL", &process.to_string()]));
}

fn wait_until(what: &str, condition: impl Fn() -> bool) {
    let deadline = Instant::now() + PATIENCE;
    while !condition() {
        assert!(Instant::now() < deadline, "timed out waiting until {what}");
        thread::sleep(Duration::from_millis(5));
    }
}

/// The status line of the daemon's answer to a request with `credential`.
fn request(address: &str, credential: &str) -> io::Result<String> {
    let host = address.strip_prefix("http://").unwrap();
    let mut stream = TcpStream::connect(host)?;
    write!(
        stream,
        "GET /api/v1/version HTTP/1.1\r\nHost: {host}\r\nAuthorization: Bearer {credential}\r\n\
         Connection: close\r\n\r\n"
    )?;
    let mut answer = String::new();
    stream.read_to_string(&mut answer)?;
    Ok(answer.lines().next().unwrap_or_default().to_owned())
}

#[test]
fn the_daemon_runs_from_the_first_want_until_quitting_and_admits_its_credential() {
    let bench = Bench::new("wanted", Limits::default());
    bench.assert_none_runs();

    let (connection, process) = bench.start();
    assert_eq!(connection.credential.len(), 64);
    let answer = request(&connection.address, &connection.credential).unwrap();
    assert!(answer.contains(" 200 "), "{answer}");
    let answer = request(&connection.address, "another").unwrap();
    assert!(answer.contains(" 401 "), "{answer}");

    bench.supervisor.want(true);
    bench.settle();
    assert_eq!(bench.running().1, process);

    bench.supervisor.quit();
    bench.assert_none_runs();
    let refused = request(&connection.address, &connection.credential).unwrap_err();
    assert_eq!(refused.kind(), ErrorKind::ConnectionRefused);
}

#[test]
fn a_switch_replaces_the_daemon_with_one_in_the_other_mode() {
    let bench = Bench::new("switch", Limits::default());
    bench.supervisor.want(false);
    assert!(bench.settle());
    let real = bench.replaced(false, &[]);
    let first = bench.supervisor.connection().unwrap();
    // A right credential would have the daemon read the sign-in of whoever runs the test.
    let answer = request(&first.address, "another").unwrap();
    assert!(answer.contains(" 401 "), "{answer}");

    bench.supervisor.want(true);
    assert!(bench.settle());
    bench.replaced(true, &[real]);
    let second = bench.supervisor.connection().unwrap();
    assert!(second.credential != first.credential);
    let answer = request(&second.address, &second.credential).unwrap();
    assert!(answer.contains(" 200 "), "{answer}");
}

#[test]
fn a_switch_while_a_daemon_starts_leaves_only_the_mode_asked_for_last() {
    for last in [true, false] {
        let bench = Bench::new(&format!("switch-start-{last}"), Limits::default());
        bench.supervisor.want(last);
        let mut process = bench.replaced(last, &[]);
        for delay in DURING_A_START {
            bench.supervisor.want(!last);
            thread::sleep(Duration::from_millis(delay));
            bench.supervisor.want(last);
            process = bench.replaced(last, &[process]);
        }
    }
}

#[test]
fn a_switch_during_a_restart_leaves_only_the_mode_asked_for() {
    let bench = Bench::new("switch-restart", Limits::default());
    for delay in DURING_A_START {
        bench.supervisor.want(true);
        kill(bench.replaced(true, &[]));
        thread::sleep(Duration::from_millis(delay));
        bench.supervisor.want(false);
        bench.replaced(false, &[]);
    }
}

#[test]
fn a_held_daemon_is_gone_and_starts_again_only_after_its_release() {
    let bench = Bench::new("held", Limits::default());
    bench.start();
    bench.supervisor.hold();
    bench.assert_none_runs();

    bench.supervisor.want(true);
    bench.supervisor.retry();
    // It returns once the two before it are handled.
    bench.supervisor.hold();
    bench.assert_none_runs();

    bench.supervisor.release(true);
    assert!(bench.settle());
    bench.running();

    bench.supervisor.hold();
    bench.supervisor.release(false);
    assert!(bench.settle());
    bench.replaced(false, &[]);

    bench.supervisor.hold();
    bench.supervisor.quit();
    bench.supervisor.hold();
}

#[test]
fn a_switch_while_held_is_heard_at_once_and_starts_no_daemon() {
    use notifications::Event::{Down, Switched};

    let bench = Bench::new("held-switch", Limits::default());
    bench.start();
    bench.supervisor.hold();
    bench.heard.try_iter().for_each(drop);

    bench.supervisor.want(false);
    // It returns once the want before it is handled.
    bench.supervisor.hold();
    assert_eq!(bench.heard.try_iter().collect::<Vec<_>>(), [Switched, Down]);
    bench.assert_none_runs();

    bench.supervisor.release(false);
    assert!(bench.settle());
    bench.replaced(false, &[]);
    assert!(bench.heard.try_iter().all(|event| event != Switched));
}

#[test]
fn no_process_starts_while_other_work_starts_its_own() {
    let (started, starts) = mpsc::channel();
    let starting = in_place_of_spawn(|| {
        let starting = thread::spawn(move || {
            run(&mut Command::new("true"));
            started.send(()).unwrap();
        });
        assert!(starts.recv_timeout(Duration::from_millis(200)).is_err());
        starting
    });
    starting.join().unwrap();
    starts.recv().unwrap();
}

#[test]
fn a_crashed_daemon_is_replaced_and_its_credential_is_not_used_again() {
    let bench = Bench::new("crash", Limits::default());
    let (first, process) = bench.start();
    kill(process);
    bench.settle();

    let (second, replacement) = bench.running();
    assert_ne!(replacement, process);
    assert!(second.credential != first.credential);
    let answer = request(&second.address, &first.credential).unwrap();
    assert!(answer.contains(" 401 "), "{answer}");
}

#[test]
fn three_crashes_within_the_window_end_the_restarts_until_the_next_try() {
    let bench = Bench::new("three-crashes", Limits::default());
    let (_, mut process) = bench.start();
    for _ in 0..2 {
        kill(process);
        bench.settle();
        assert!(bench.supervisor.failure().is_none());
        process = bench.running().1;
    }
    kill(process);
    bench.settle();
    bench.assert_none_runs();
    assert!(bench.supervisor.failure().is_some());

    bench.supervisor.retry();
    bench.settle();
    assert!(bench.supervisor.failure().is_none());
    let (_, process) = bench.running();

    // The ends before the new try count no more.
    kill(process);
    bench.settle();
    bench.running();
}

#[test]
fn crashes_further_apart_than_the_window_do_not_add_up() {
    let limits = Limits {
        window: Duration::ZERO,
        ..Limits::default()
    };
    let bench = Bench::new("apart", limits);
    let (_, mut process) = bench.start();
    for _ in 0..4 {
        kill(process);
        bench.settle();
        process = bench.running().1;
    }
}

#[test]
fn quitting_during_a_restart_leaves_no_daemon() {
    for delay in DURING_A_START {
        let bench = Bench::new(&format!("quit-{delay}"), Limits::default());
        let (_, process) = bench.start();
        kill(process);
        thread::sleep(Duration::from_millis(delay));
        bench.supervisor.quit();
        bench.assert_none_runs();

        bench.supervisor.want(true);
        bench.supervisor.quit();
        bench.assert_none_runs();
    }
}

#[test]
fn the_last_error_line_tells_why_the_daemon_was_given_up() {
    let script = "case \"$*\" in *--mock*) ;; *) echo http://127.0.0.1:1; cat; exit;; esac
        echo first >&2; echo 'the port is taken' >&2; echo >&2; exit 1";
    let bench = Bench::scripted("error-line", script, Limits::default());
    bench.supervisor.want(true);
    bench.settle();
    assert_eq!(
        bench.supervisor.failure().as_deref(),
        Some("the port is taken")
    );
    bench.assert_none_runs();

    // The other mode is not held to the ends of this one.
    bench.supervisor.want(false);
    assert!(bench.settle());
    assert!(bench.supervisor.failure().is_none());
}

#[test]
fn a_program_that_cannot_be_started_is_given_up() {
    let bench = Bench::of(folder("missing"), Limits::default());
    bench.supervisor.want(true);
    bench.settle();
    let failure = bench.supervisor.failure().unwrap();
    assert!(
        failure.starts_with("The daemon could not be started: "),
        "{failure}"
    );
}

#[test]
fn a_daemon_that_never_prints_its_address_is_ended() {
    let limits = Limits {
        start: Duration::from_millis(100),
        ..Limits::default()
    };
    let bench = Bench::scripted("silent", "cat > /dev/null", limits);
    bench.supervisor.want(true);
    bench.settle();
    assert_eq!(
        bench.supervisor.failure().as_deref(),
        Some("The daemon did not print its address.")
    );
    bench.assert_none_runs();
}

#[test]
fn a_daemon_that_outlives_its_input_is_killed() {
    let limits = Limits {
        end: Duration::from_millis(100),
        ..Limits::default()
    };
    let script = "echo http://127.0.0.1:1; while :; do sleep 0.1; done";
    let bench = Bench::scripted("stubborn", script, limits);
    bench.start();
    bench.supervisor.quit();
    bench.assert_none_runs();
}

#[test]
fn a_daemon_that_prints_much_is_not_blocked() {
    // More than a pipe holds, on both outputs, before the line that shows it got through.
    let script = "echo http://127.0.0.1:1
        i=0; while [ $i -lt 3000 ]; do
            echo 0123456789012345678901234567890123456789
            echo 0123456789012345678901234567890123456789 >&2
            i=$((i+1))
        done
        echo done >&2";
    let limits = Limits {
        end: PATIENCE,
        ..Limits::default()
    };
    let bench = Bench::scripted("much", script, limits);
    bench.supervisor.want(true);
    wait_until("it has ended three times", || {
        bench.supervisor.failure().is_some()
    });
    assert_eq!(bench.supervisor.failure().as_deref(), Some("done"));
}

#[test]
fn what_a_daemon_shows_is_heard_and_only_a_switch_of_mode_takes_it_back() {
    use notifications::Event::{Count, Down, Remove, Summary, Switched};

    // It waits without a process of its own, which would keep the output open once it is killed.
    let script = r#"echo http://127.0.0.1:1
        case "$*" in *--mock*) count=2;; *) count=3;; esac
        echo "{\"event\":\"count\",\"count\":$count}"
        echo 'no json'; echo '{"event":"another"}'; echo; printf '\377\n'
        echo '{"event":"summary","count":5}'
        echo '{"event":"remove","id":"a"}'
        while read -r _; do :; done"#;
    let bench = Bench::scripted("heard", script, Limits::default());
    let next = || bench.heard.recv_timeout(PATIENCE).expect("it is heard");
    for (mock_data, count) in [(true, 2), (false, 3)] {
        bench.supervisor.want(mock_data);
        // The app's first daemon follows none of another mode.
        if !mock_data {
            assert_eq!(next(), Switched);
        }
        assert_eq!(next(), Down);
        assert_eq!(next(), Count { count });
        assert_eq!(next(), Summary { count: 5 });
        assert_eq!(next(), Remove { id: "a".to_owned() });
    }
    kill(processes(&bench.folder)[0]);
    assert_eq!(next(), Down);
    assert_eq!(next(), Count { count: 3 });
}

#[test]
fn the_daemon_ends_when_the_app_is_killed() {
    let bench = Bench::new("killed", Limits::default());
    let test = concat!(module_path!(), "::the_app_that_is_killed");
    let test = test.split_once("::").unwrap().1;
    let mut app = spawn(
        Command::new(std::env::current_exe().unwrap())
            .args(["--exact", test, "--ignored", "--nocapture"])
            .env(PROGRAM, bench.folder.join("daemon"))
            .stdout(Stdio::piped()),
    )
    .unwrap();
    let mut output = lines(app.stdout.take().unwrap());
    assert!(output.any(|line| line.contains("the daemon answers")));
    assert_eq!(processes(&bench.folder).len(), 1);

    app.kill().unwrap();
    app.wait().unwrap();
    wait_until("the daemon has ended", || {
        processes(&bench.folder).is_empty()
    });
}

/// Not a test: the app that `the_daemon_ends_when_the_app_is_killed` kills.
#[test]
#[ignore = "started by the_daemon_ends_when_the_app_is_killed"]
fn the_app_that_is_killed() {
    let Some(program) = std::env::var_os(PROGRAM) else {
        return;
    };
    let settled = || println!("the daemon answers");
    let supervisor = Supervisor::new(program.into(), Limits::default(), settled, |_| {});
    supervisor.want(true);
    thread::sleep(PATIENCE);
}

#[test]
fn the_daemon_says_its_version() {
    let bench = Bench::new("version", Limits::default());
    let version = version(&bench.folder.join("daemon"), PATIENCE).unwrap();
    assert!(!version.is_empty());
}

#[test]
fn a_program_that_never_says_its_version_is_killed() {
    let script = "while :; do sleep 0.1; done";
    let bench = Bench::scripted("version-hangs", script, Limits::default());
    let program = bench.folder.join("daemon");
    let (answer, answered) = mpsc::channel();
    thread::spawn(move || answer.send(version(&program, Duration::from_millis(100))));
    let version = answered.recv_timeout(PATIENCE).expect("the wait ends");
    assert!(version.is_none());
    bench.assert_none_runs();
}

#[test]
fn a_program_that_prints_no_json_has_no_version() {
    let bench = Bench::scripted("version-text", "echo 1.0.0", Limits::default());
    assert!(version(&bench.folder.join("daemon"), PATIENCE).is_none());
}

#[test]
fn a_version_that_cannot_be_read_is_unknown_until_it_can() {
    let bench = Bench::of(folder("version-unknown"), Limits::default());
    let program = bench.folder.join("daemon");
    let shell = crate::Shell {
        settings: Mutex::default(),
        settings_file: bench.folder.join("settings.json"),
        supervisor: Supervisor::new(program.clone(), Limits::default(), || {}, |_| {}),
        daemon: program.clone(),
        daemon_version: OnceLock::new(),
        updates: Default::default(),
        page: Default::default(),
        panel: Default::default(),
    };
    assert_eq!(shell.daemon_version(), "unknown");

    symlink(DAEMON, program).unwrap();
    assert_ne!(shell.daemon_version(), "unknown");
}
