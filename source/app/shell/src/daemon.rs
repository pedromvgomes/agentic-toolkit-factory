//! Runs the daemon: starts it with a new credential, starts it again when it ends by itself, and ends
//! it.
//!
//! One thread owns the daemon's process. Requests, the daemon's own output and its end all reach that
//! thread through one channel and are handled one after the other, so a start, a crash, a switch and
//! quitting never overlap, and there is at most one daemon.

use std::io::{self, BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::notifications;

#[cfg(test)]
mod tests;

/// What the daemon is started with in both modes.
const ARGUMENTS: &[&str] = &[
    "serve",
    "--credential-stdin",
    "--port",
    "0",
    "--allow-origin",
    "tauri://localhost",
];

/// Ends by itself within `Limits::window` after which the daemon is not started again.
const MAX_ENDS: usize = 3;

/// Where the daemon listens and what it admits. It has no `Debug`, so that no log or panic shows the
/// credential.
#[derive(Clone, Serialize)]
pub struct Connection {
    pub address: String,
    pub credential: String,
}

#[derive(Clone, Copy)]
pub struct Limits {
    /// How long the daemon may take to print its address.
    pub start: Duration,
    /// How long the daemon may take to end after its standard input closed, before it is killed.
    pub end: Duration,
    /// The time within which `MAX_ENDS` ends stop the restarts.
    pub window: Duration,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            start: Duration::from_secs(10),
            // The daemon gives requests in flight 5 seconds, and a sign-in it still has to store 5 more.
            end: Duration::from_secs(11),
            window: Duration::from_secs(60),
        }
    }
}

enum Status {
    /// No daemon answers: none was asked for yet, it is held or has quit, or it is starting.
    Down,
    Up(Connection),
    /// It ended too often, and this was its last error line.
    GivenUp(String),
}

enum Event {
    /// A daemon is to run, on mock data or not.
    Want(bool),
    Retry,
    /// Answered once the daemon is gone.
    Hold(Sender<()>),
    Release,
    Quit,
    /// The first line a daemon printed, its address.
    Address(u64, String),
    /// What a daemon has to show, which it prints after its address.
    Show(u64, notifications::Event),
    /// A daemon closed its standard output, which it does by ending.
    Ended(u64),
}

/// Runs at most one daemon until `quit`.
pub struct Supervisor {
    events: Sender<Event>,
    status: Arc<Mutex<Status>>,
    thread: Mutex<Option<JoinHandle<()>>>,
}

impl Supervisor {
    /// Runs the daemon `program`, once it is wanted. `settled` is called on the supervisor's thread,
    /// which must not wait for the caller of `quit`, each time a request or a restart is over: the
    /// daemon answers, or has been given up. `heard` is called there with what the daemon has to show,
    /// with `Down` before a daemon starts and once one has ended, and with `Switched` when the mode
    /// changes after a daemon was started, before one of the new mode starts.
    pub fn new(
        program: PathBuf,
        limits: Limits,
        settled: impl Fn() + Send + 'static,
        heard: impl Fn(notifications::Event) + Send + 'static,
    ) -> Self {
        let (events, received) = mpsc::channel();
        let status = Arc::new(Mutex::new(Status::Down));
        let owner = Owner {
            program,
            limits,
            settled: Box::new(settled),
            heard: Box::new(heard),
            status: Arc::clone(&status),
            events: events.clone(),
            daemon: None,
            mock_data: false,
            held: false,
            started: 0,
            ends: Vec::new(),
        };
        let thread = thread::spawn(move || owner.run(&received));
        Self {
            events,
            status,
            thread: Mutex::new(Some(thread)),
        }
    }

    /// Has the daemon run on mock data, or on the real Factory. One that runs in the other mode, or is
    /// starting in it, is ended first.
    pub fn want(&self, mock_data: bool) {
        self.send(Event::Want(mock_data));
    }

    /// Tries again when the daemon has been given up, and does nothing otherwise.
    pub fn retry(&self) {
        self.send(Event::Retry);
    }

    /// Ends the daemon, and returns once its process is gone. Until `release`, none is started, whatever
    /// is asked for.
    pub fn hold(&self) {
        let (answer, ended) = mpsc::channel();
        self.send(Event::Hold(answer));
        // After `quit` the answer is dropped, and there is no daemon either.
        let _ = ended.recv();
    }

    /// Lets the daemon run again after `hold`, and starts it as `want` does.
    pub fn release(&self, mock_data: bool) {
        self.send(Event::Release);
        self.want(mock_data);
    }

    /// Ends the daemon for good, and returns once its process is gone.
    pub fn quit(&self) {
        self.send(Event::Quit);
        if let Some(thread) = self.thread.lock().unwrap().take() {
            let _ = thread.join();
        }
    }

    /// The running daemon's connection, or none while no daemon answers.
    pub fn connection(&self) -> Option<Connection> {
        match &*self.status.lock().unwrap() {
            Status::Up(connection) => Some(connection.clone()),
            _ => None,
        }
    }

    /// The daemon's last error line, when it has been given up.
    pub fn failure(&self) -> Option<String> {
        match &*self.status.lock().unwrap() {
            Status::GivenUp(line) => Some(line.clone()),
            _ => None,
        }
    }

    /// After `quit` nobody receives, and nothing is left to do.
    fn send(&self, event: Event) {
        let _ = self.events.send(event);
    }
}

/// A daemon's process and what belongs to it.
struct Daemon {
    process: Child,
    /// The only write end: the daemon ends when it closes, also because the app was killed.
    input: ChildStdin,
    last_error: JoinHandle<Option<String>>,
    credential: String,
    /// When the start counts as failed, until the daemon has printed its address.
    deadline: Option<Instant>,
}

/// What the supervisor's thread owns.
struct Owner {
    program: PathBuf,
    limits: Limits,
    settled: Box<dyn Fn() + Send>,
    heard: Box<dyn Fn(notifications::Event) + Send>,
    status: Arc<Mutex<Status>>,
    events: Sender<Event>,
    daemon: Option<Daemon>,
    /// Whether each start is on mock data.
    mock_data: bool,
    /// Whether no daemon may start.
    held: bool,
    /// How many daemons were started. It tells the current one's events from those of an earlier one.
    started: u64,
    /// When the daemon ended by itself.
    ends: Vec<Instant>,
}

impl Owner {
    fn run(mut self, received: &Receiver<Event>) {
        loop {
            match self.next(received) {
                Ok(Event::Quit) => break,
                Ok(Event::Hold(answer)) => {
                    self.held = true;
                    self.end();
                    let _ = answer.send(());
                }
                Ok(Event::Release) => self.held = false,
                Ok(Event::Retry) if self.held => {}
                // The mode is taken on at once, so that nothing of the other one stays while held.
                Ok(Event::Want(mock_data)) if self.held => self.switch_to(mock_data),
                Ok(Event::Want(mock_data))
                    if self.daemon.is_none() || mock_data != self.mock_data =>
                {
                    // Said before the daemon ends, which takes time: what the app is told once a
                    // quit has begun is lost, and the other mode's notifications would stay.
                    self.switch_to(mock_data);
                    self.end();
                    self.start_afresh();
                }
                // A daemon that is starting settles when it answers.
                Ok(Event::Want(_)) if self.is_starting() => {}
                Ok(Event::Want(_)) => (self.settled)(),
                Ok(Event::Retry) if self.has_given_up() => self.start_afresh(),
                Ok(Event::Address(daemon, address)) if daemon == self.started => {
                    self.answer(address);
                }
                Ok(Event::Show(daemon, event))
                    if daemon == self.started && self.daemon.is_some() =>
                {
                    (self.heard)(event);
                }
                Ok(Event::Ended(daemon)) if daemon == self.started && self.daemon.is_some() => {
                    self.recover("The daemon ended without an error.");
                }
                Ok(Event::Retry | Event::Address(..) | Event::Show(..) | Event::Ended(_)) => {}
                Err(_) => self.recover("The daemon did not print its address."),
            }
        }
        self.end();
    }

    /// The next event, or an error once a start has taken too long.
    fn next(&self, received: &Receiver<Event>) -> Result<Event, RecvTimeoutError> {
        match self.daemon.as_ref().and_then(|daemon| daemon.deadline) {
            Some(deadline) => {
                received.recv_timeout(deadline.saturating_duration_since(Instant::now()))
            }
            None => received.recv().map_err(RecvTimeoutError::from),
        }
    }

    fn is_starting(&self) -> bool {
        self.daemon
            .as_ref()
            .is_some_and(|daemon| daemon.deadline.is_some())
    }

    fn has_given_up(&self) -> bool {
        matches!(*self.status.lock().unwrap(), Status::GivenUp(_))
    }

    fn set(&self, status: Status) {
        *self.status.lock().unwrap() = status;
    }

    /// Takes on the mode of the next start, and says so when the last daemon's was another.
    fn switch_to(&mut self, mock_data: bool) {
        if self.started > 0 && mock_data != self.mock_data {
            (self.heard)(notifications::Event::Switched);
        }
        self.mock_data = mock_data;
    }

    /// Starts the daemon without holding its earlier ends against it.
    fn start_afresh(&mut self) {
        self.ends.clear();
        self.set(Status::Down);
        self.start();
    }

    fn start(&mut self) {
        self.started += 1;
        match self.launch() {
            Ok(daemon) => self.daemon = Some(daemon),
            Err(error) => self.recover(&format!("The daemon could not be started: {error}")),
        }
    }

    fn launch(&self) -> io::Result<Daemon> {
        let credential = new_credential()?;
        let mut process = spawn(
            Command::new(&self.program)
                .args(ARGUMENTS)
                .args(self.mock_data.then_some("--mock"))
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped()),
        )?;
        let mut input = process.stdin.take().expect("standard input is piped");
        let output = process.stdout.take().expect("standard output is piped");
        let errors = process.stderr.take().expect("standard error is piped");

        let (events, daemon) = (self.events.clone(), self.started);
        thread::spawn(move || {
            let mut lines = lines(output);
            if let Some(address) = lines.next() {
                let _ = events.send(Event::Address(daemon, address));
            }
            // To the end, whatever a line holds: a daemon whose output nobody reads blocks.
            for line in lines {
                if let Ok(event) = serde_json::from_str(&line) {
                    let _ = events.send(Event::Show(daemon, event));
                }
            }
            let _ = events.send(Event::Ended(daemon));
        });
        let last_error =
            thread::spawn(move || lines(errors).filter(|line| !line.trim().is_empty()).last());

        // A daemon that has already ended refuses this, and its end arrives as an event with the reason
        // on its standard error.
        let _ = input.write_all(format!("{credential}\n").as_bytes());
        Ok(Daemon {
            process,
            input,
            last_error,
            credential,
            deadline: Some(Instant::now() + self.limits.start),
        })
    }

    fn answer(&mut self, address: String) {
        if let Some(daemon) = &mut self.daemon {
            daemon.deadline = None;
            let credential = daemon.credential.clone();
            self.set(Status::Up(Connection {
                address,
                credential,
            }));
            (self.settled)();
        }
    }

    /// Starts the daemon again after an end nobody asked for, or gives it up. `reason` is shown when
    /// the daemon left no error line.
    fn recover(&mut self, reason: &str) {
        let line = self.end().unwrap_or_else(|| reason.to_owned());
        let now = Instant::now();
        self.ends
            .retain(|end| now.duration_since(*end) < self.limits.window);
        self.ends.push(now);
        if self.ends.len() < MAX_ENDS {
            self.start();
        } else {
            self.set(Status::GivenUp(line));
            (self.settled)();
        }
    }

    /// Ends the daemon, if there is one, and returns its last error line once its process is gone.
    fn end(&mut self) -> Option<String> {
        self.set(Status::Down);
        (self.heard)(notifications::Event::Down);
        let Daemon {
            mut process,
            input,
            last_error,
            ..
        } = self.daemon.take()?;
        drop(input);
        wait_or_kill(&mut process, self.limits.end);
        last_error.join().ok().flatten()
    }
}

/// The lines of `output` until its end. Bytes that are no text do not stop the reading, because a
/// daemon whose output nobody reads blocks.
fn lines(output: impl Read) -> impl Iterator<Item = String> {
    BufReader::new(output)
        .split(b'\n')
        .map_while(Result::ok)
        .map(|line| String::from_utf8_lossy(&line).into_owned())
}

/// 32 random bytes as 64 hexadecimal digits.
fn new_credential() -> io::Result<String> {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes)?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

/// Held while a process starts.
static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());

/// Starts a process. Every process of the app starts here or inside `in_place_of_spawn`, one at a time: macOS creates a pipe and
/// keeps it from other processes in two steps, and a process started between them would hold the
/// daemon's standard input open after the app is gone.
pub fn spawn(command: &mut Command) -> io::Result<Child> {
    let _guard = ONE_AT_A_TIME.lock().unwrap();
    command.spawn()
}

/// Runs `work`, which starts processes by itself, while `spawn` starts none. `spawn` inside `work`
/// never returns.
pub fn in_place_of_spawn<T>(work: impl FnOnce() -> T) -> T {
    let _guard = ONE_AT_A_TIME.lock().unwrap();
    work()
}

/// Returns once `process` is gone, which is killed when it has not ended within `patience`.
fn wait_or_kill(process: &mut Child, patience: Duration) {
    let deadline = Instant::now() + patience;
    while matches!(process.try_wait(), Ok(None)) {
        if Instant::now() >= deadline {
            let _ = process.kill();
            let _ = process.wait();
            break;
        }
        thread::sleep(Duration::from_millis(5));
    }
}

/// What the daemon `program` says its version is, or none when it does not say it and end within
/// `patience`.
pub fn version(program: &Path, patience: Duration) -> Option<String> {
    #[derive(Deserialize)]
    struct Build {
        version: String,
    }
    let mut process = spawn(
        Command::new(program)
            .args(["version", "--json"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null()),
    )
    .ok()?;
    // Reading waits for the end of the output, so it comes after the process is gone. The pipe holds
    // the one line until then.
    wait_or_kill(&mut process, patience);
    let build: Build = serde_json::from_reader(process.stdout.take()?).ok()?;
    Some(build.version)
}
