//! Keeps the app to one copy per user, through a lock and a socket in the app's own folder, which no
//! other user can write.

use std::fs::{self, File, TryLockError};
use std::io;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::Path;
use std::thread;
use std::time::Duration;

/// The lock that makes this process the only copy using `folder`, until the file is unlocked or closed,
/// or none when another copy has it. That copy's `opened_again` is then called, on a thread of its own.
///
/// The system releases the lock when the process ends, however it ends, and the daemon does not
/// inherit it, because std opens files close-on-exec.
pub fn claim(folder: &Path, opened_again: impl Fn() + Send + 'static) -> io::Result<Option<File>> {
    fs::create_dir_all(folder)?;
    let socket = folder.join("open.sock");
    let lock = File::create(folder.join("lock"))?;
    match lock.try_lock() {
        Ok(()) => {}
        Err(TryLockError::WouldBlock) => {
            // Nobody answers while the other copy is just starting, and then its window opens anyway.
            let _ = UnixStream::connect(socket);
            return Ok(None);
        }
        Err(TryLockError::Error(error)) => return Err(error),
    }
    // The lock is held, so a socket that is already there belongs to a copy that has ended.
    let _ = fs::remove_file(&socket);
    // macOS limits a socket's path to about 104 bytes. Without a socket, a second copy still ends, but
    // the window does not show.
    if let Ok(listener) = UnixListener::bind(socket) {
        thread::spawn(move || {
            for connection in listener.incoming() {
                match connection {
                    Ok(_) => opened_again(),
                    // An error that lasts, such as too many open files, would keep a processor busy.
                    Err(_) => thread::sleep(Duration::from_secs(1)),
                }
            }
        });
    }
    Ok(Some(lock))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::folder;
    use std::process::Command;
    use std::sync::mpsc;
    use std::time::Instant;

    const PATIENCE: Duration = Duration::from_secs(10);

    #[test]
    fn a_second_copy_reaches_the_first_and_gets_the_lock_only_once_the_first_is_gone() {
        let folder = folder("copies");
        let (opened_again, received) = mpsc::channel();
        let first = claim(&folder, move || opened_again.send(()).unwrap()).unwrap();
        assert!(first.is_some());

        assert!(claim(&folder, || {}).unwrap().is_none());
        received.recv_timeout(PATIENCE).unwrap();

        // Like a daemon that outlives the app for a moment.
        let mut child = Command::new("sleep").arg("60").spawn().unwrap();
        drop(first);
        // A process that another test is starting has every open file until it runs its program.
        let deadline = Instant::now() + PATIENCE;
        let mut next = None;
        while next.is_none() && Instant::now() < deadline {
            next = claim(&folder, || {}).unwrap();
        }
        child.kill().unwrap();
        child.wait().unwrap();
        fs::remove_dir_all(folder).unwrap();
        assert!(next.is_some());
    }

    #[test]
    fn a_copy_that_unlocks_is_followed_by_the_next_while_it_still_runs() {
        let folder = folder("copies-unlock");
        let first = claim(&folder, || {}).unwrap().unwrap();
        first.unlock().unwrap();

        let (opened_again, received) = mpsc::channel();
        let next = claim(&folder, move || opened_again.send(()).unwrap()).unwrap();
        assert!(next.is_some());
        assert!(claim(&folder, || {}).unwrap().is_none());
        received.recv_timeout(PATIENCE).unwrap();
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_socket_left_by_a_crash_is_replaced() {
        let folder = folder("copies-crash");
        drop(UnixListener::bind(folder.join("open.sock")).unwrap());

        let (opened_again, received) = mpsc::channel();
        let first = claim(&folder, move || opened_again.send(()).unwrap()).unwrap();
        assert!(first.is_some());
        assert!(claim(&folder, || {}).unwrap().is_none());
        received.recv_timeout(PATIENCE).unwrap();
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_path_too_long_for_a_socket_still_leaves_one_copy() {
        let folder = folder("copies-long").join("x".repeat(120));
        let first = claim(&folder, || {}).unwrap();
        assert!(first.is_some());
        assert!(!folder.join("open.sock").exists());
        assert!(claim(&folder, || {}).unwrap().is_none());
        fs::remove_dir_all(folder.parent().unwrap()).unwrap();
    }
}
