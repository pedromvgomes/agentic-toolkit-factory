//! Finds a newer release of the app on GitHub and replaces the app with it through Tauri's updater.
//! `plugins.updater` in `tauri.conf.json` says which key signs an update.
//!
//! Nothing is downloaded before `install` is called. What goes wrong leaves the app running.

use std::fs::File;
use std::path::Path;
use std::process::Command;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::Duration;

use reqwest::{Client, ClientBuilder};
use semver::Version;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Url, async_runtime};
use tauri_plugin_updater::{Error as UpdaterError, Result as UpdaterResult, Update, UpdaterExt};

use crate::{Shell, daemon, show_update};

const RELEASES: &str = "https://api.github.com/repos/pedromvgomes/agentic-toolkit-factory/releases";

/// What a release tagged `source/app/vX.Y.Z` holds for the updater.
const MANIFEST: &str = "latest.json";
const ARCHIVE_ASSET: &str = "factory-app_darwin_arm64.tar.gz";

const INSTALL_COMMAND: &str = "curl -fsSL https://raw.githubusercontent.com/pedromvgomes/agentic-toolkit-factory/main/source/app/install.sh | sh";

const CHECK_EVERY: Duration = Duration::from_secs(6 * 60 * 60);

/// How long a server may stay silent.
const PATIENCE: Duration = Duration::from_secs(30);

/// What the app knows of a newer version of itself.
#[derive(Clone, Default, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum State {
    #[default]
    None,
    Available {
        version: String,
    },
    /// `percent` is how much is downloaded, or none when the server does not say how much there is.
    /// The app ends and the new version starts when this is over.
    Installing {
        version: String,
        percent: Option<u64>,
    },
    /// The install failed. `install` tries again.
    Failed {
        version: String,
        reason: String,
    },
}

#[derive(Default)]
pub struct Updates {
    found: Mutex<Found>,
    /// Whether the app on the disk is the new one, which starts when this one ends.
    installed: AtomicBool,
}

#[derive(Default)]
struct Found {
    state: State,
    /// What `install` installs, there in every state but `None`.
    update: Option<Update>,
}

impl Updates {
    pub fn state(&self) -> State {
        self.found.lock().unwrap().state.clone()
    }

    fn set(&self, state: State) {
        self.found.lock().unwrap().state = state;
    }
}

/// Checks now and every six hours. A check that fails is silent, and the next one tries again.
pub fn watch(app: &AppHandle) {
    if !is_release(&app.package_info().version) {
        return;
    }
    let app = app.clone();
    thread::spawn(move || {
        loop {
            let checked = async_runtime::block_on(check(&app));
            if cfg!(feature = "update-try-out") {
                try_out(&app, checked);
            }
            thread::sleep(CHECK_EVERY);
        }
    });
}

/// Installs what the check found. What happens goes to standard error.
fn try_out(app: &AppHandle, checked: Result<State, String>) {
    let current = &app.package_info().version;
    match checked {
        Ok(State::Available { version }) => {
            eprintln!("version {current} installs version {version}");
            install(app);
        }
        Ok(_) => eprintln!("version {current} found no newer version"),
        Err(reason) => eprintln!("version {current} could not check: {reason}"),
    }
}

/// Looks for a newer version and returns the state that follows, or why it could not look, which
/// leaves the state as it is.
pub async fn check(app: &AppHandle) -> Result<State, String> {
    if !is_release(&app.package_info().version) {
        return Err("This build is not a release, so it does not look for updates.".to_owned());
    }
    let update = find(app)
        .await
        .map_err(|error| format!("Looking for an update failed: {error}"))?;
    let shell = app.state::<Shell>();
    let mut found = shell.updates.found.lock().unwrap();
    // An install that began during the check goes on.
    if !matches!(found.state, State::Installing { .. }) {
        found.state = update
            .as_ref()
            .map_or(State::None, |update| State::Available {
                version: update.version.clone(),
            });
        found.update = update;
    }
    let state = found.state.clone();
    // The menu reads the state.
    drop(found);
    show_update(app);
    Ok(state)
}

/// Starts to install the update that was found, if there is one, and returns at once. `Updates::state`
/// tells how it goes.
pub fn install(app: &AppHandle) {
    let shell = app.state::<Shell>();
    let mut found = shell.updates.found.lock().unwrap();
    if matches!(found.state, State::Installing { .. }) {
        return;
    }
    let Some(update) = found.update.clone() else {
        return;
    };
    let version = update.version.clone();
    found.state = State::Installing {
        version: version.clone(),
        percent: None,
    };
    // The menu reads the state.
    drop(found);
    show_update(app);
    let app = app.clone();
    async_runtime::spawn(async move {
        let result = download_and_replace(&app, update).await;
        let updates = &app.state::<Shell>().updates;
        match result {
            Ok(()) => {
                updates.installed.store(true, Ordering::Release);
                app.exit(0);
            }
            Err(reason) => {
                eprintln!("the update to version {version} failed: {reason}");
                updates.set(State::Failed { version, reason });
                show_update(&app);
            }
        }
    });
}

/// Starts the new app if one was installed. It is the last thing the app does, because the new one
/// takes over the settings and the daemon. Tauri's own restart starts a process outside
/// `daemon::spawn`.
pub fn start_installed(app: &AppHandle) {
    let shell = app.state::<Shell>();
    if !shell.updates.installed.load(Ordering::Acquire) {
        return;
    }
    let _ = app.state::<File>().unlock();
    let Some(bundle) = bundle(&shell.daemon) else {
        return;
    };
    // Without `-n`, `open` turns to this process as long as it runs. It is waited for, because
    // launchd kills what is left of the process group when an app that it started ends.
    let opened = daemon::spawn(Command::new("/usr/bin/open").arg("-n").arg(bundle))
        .and_then(|mut process| process.wait());
    match opened {
        Ok(status) if status.success() => {}
        Ok(status) => eprintln!("the new version could not be started: {status}"),
        Err(error) => eprintln!("the new version could not be started: {error}"),
    }
}

/// The app's bundle: the daemon is in Factory.app/Contents/MacOS.
pub fn bundle(daemon: &Path) -> Option<&Path> {
    daemon.ancestors().nth(3)
}

/// `INSTALL_COMMAND` for the app that holds `daemon`. The script installs to Applications in `home`
/// unless `FACTORY_APP_FOLDER` names another folder.
fn install_command(daemon: &Path, home: Option<&Path>) -> String {
    match bundle(daemon).and_then(Path::parent) {
        Some(folder) if home.is_none_or(|home| folder != home.join("Applications")) => {
            let folder = folder.to_string_lossy().replace('\'', r"'\''");
            let download = INSTALL_COMMAND.trim_end_matches("sh");
            format!("{download}FACTORY_APP_FOLDER='{folder}' sh")
        }
        _ => INSTALL_COMMAND.to_owned(),
    }
}

/// Whether `version` is one that a release can have: `0.0.0` and `0.0.0-dev` are builds without one.
fn is_release(version: &Version) -> bool {
    version.pre.is_empty() && version.build.is_empty() && *version != Version::new(0, 0, 0)
}

async fn find(app: &AppHandle) -> UpdaterResult<Option<Update>> {
    let updater = app.updater_builder().configure_client(patient);
    // The try-out's configuration names its endpoint, and its manifest the archive's address.
    if cfg!(feature = "update-try-out") {
        return updater.build()?.check().await;
    }
    let releases = releases(&client().build()?, RELEASES).await?;
    let Some((manifest, archive)) = newer(releases, &app.package_info().version)? else {
        return Ok(None);
    };
    let update = updater.endpoints(vec![manifest])?.build()?.check().await?;
    // The manifest is not signed, and the updater sends a request to the archive's address before it
    // verifies the signature, so the address is the one GitHub lists.
    Ok(update.map(|mut update| {
        update.download_url = archive;
        update
    }))
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    browser_download_url: Url,
}

#[allow(
    deprecated,
    reason = "the updater installs this provider too, and the build holds no other"
)]
fn client() -> ClientBuilder {
    // Without a provider of cryptography in the process, building the client panics. It fails only
    // when there is one already.
    let _ = rustls::crypto::ring::default_provider().install_default();
    // GitHub refuses a request without a user agent.
    patient(ClientBuilder::new().user_agent(env!("CARGO_PKG_NAME")))
}

fn patient(client: ClientBuilder) -> ClientBuilder {
    client.read_timeout(PATIENCE)
}

/// Every release that GitHub lists at `address`, of all the repository's modules. A page past the last
/// one is empty.
async fn releases(client: &Client, address: &str) -> reqwest::Result<Vec<Release>> {
    let mut releases = Vec::new();
    for page in 1.. {
        let listed: Vec<Release> = client
            .get(format!("{address}?per_page=100&page={page}"))
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        if listed.is_empty() {
            break;
        }
        releases.extend(listed);
    }
    Ok(releases)
}

/// The manifest and the archive of the app's highest release when that is higher than `current`.
/// `install.sh` chooses the same release, by its tag alone. A higher one without either is an error,
/// and no older one takes its place.
fn newer(releases: Vec<Release>, current: &Version) -> UpdaterResult<Option<(Url, Url)>> {
    let highest = releases
        .into_iter()
        .filter_map(|release| {
            let version = Version::parse(release.tag_name.strip_prefix("source/app/v")?).ok()?;
            is_release(&version).then_some((version, release))
        })
        .max_by(|(one, _), (other, _)| one.cmp(other));
    let Some((_, highest)) = highest.filter(|(version, _)| version > current) else {
        return Ok(None);
    };
    let address = |name: &str| {
        highest
            .assets
            .iter()
            .find(|asset| asset.name == name)
            .map(|asset| asset.browser_download_url.clone())
            .ok_or(UpdaterError::ReleaseNotFound)
    };
    Ok(Some((address(MANIFEST)?, address(ARCHIVE_ASSET)?)))
}

/// Puts the new app in this one's place, or says why it could not. The daemon runs again after a
/// failure.
async fn download_and_replace(app: &AppHandle, update: Update) -> Result<(), String> {
    let updates = &app.state::<Shell>().updates;
    let mut received = 0;
    let archive = update
        .download(
            |chunk, total| {
                received += chunk as u64;
                updates.set(State::Installing {
                    version: update.version.clone(),
                    percent: total.and_then(|total| (received * 100).checked_div(total)),
                });
            },
            || {},
        )
        .await
        .map_err(|error| format!("The download failed: {error}"))?;

    let home = std::env::var_os("HOME");
    let command = install_command(&app.state::<Shell>().daemon, home.as_deref().map(Path::new));
    let app = app.clone();
    // It may wait for an administrator's password.
    let replaced = async_runtime::spawn_blocking(move || {
        let shell = app.state::<Shell>();
        // First, because the supervisor may be waiting in `spawn`.
        shell.supervisor.hold();
        // The updater starts `touch` itself.
        let replaced = daemon::in_place_of_spawn(|| update.install(archive));
        if replaced.is_err() {
            // Locked, so that a switch of the setting comes before or after this as a whole.
            let settings = shell.settings.lock().unwrap();
            shell.supervisor.release(settings.mock_data);
        }
        replaced
    });
    replaced
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| {
            format!(
                "The app could not be replaced: {error}. To update it with install.sh, run this in a terminal, from an account that can write to both the app and the folder it is in: {command}"
            )
        })
}

#[cfg(test)]
mod tests {
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;
    use std::thread::JoinHandle;

    use base64::Engine;
    use base64::prelude::BASE64_STANDARD;
    use serde_json::{Value, json};
    use tauri::test::{mock_builder, mock_context, noop_assets};
    use tauri_plugin_updater::Error;

    use super::*;

    const ARCHIVE: &[u8] = b"the archive";

    // Made by minisign 0.12, each file in base64: a key from `minisign -G -W`, and its signatures of
    // ARCHIVE from `minisign -S -t <the trusted comment>`.
    const PUBLIC_KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXkgMkVBNURGMDY0OTVBMzQyRQpSV1F1TkZwSkJ0K2xMbkFtYU9HMjZhN05mSXVmK204ZmNDNUp5WmhDVlBRRGVnT2ZZVEFIWDlMNQo=";
    /// The trusted comment is `version:1.2.3`.
    const SIGNED_VERSION: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIG1pbmlzaWduIHNlY3JldCBrZXkKUlVRdU5GcEpCdCtsTGd5aW5CTTJ4eEFpTEN1UGVFVlFmV1dCZ0sxblI1Nkl6TUV6M09wcUYyRFE0ZTl3WDdNZXIzZ1A4SDV6QmRIaytuS1dBc0tyaVFXUWtnbFNtMnBsdXdjPQp0cnVzdGVkIGNvbW1lbnQ6IHZlcnNpb246MS4yLjMKaUI1a05UbkNuZnVMcVRmYUVvUVYxdmNVdFRCMFpWN29zNG1nZS9xQ3ptQm9CeUNVeTFZUSswWW01NkxQNmtCblJIWkk2WVFvQ3Eyc1lGRzFBOEkvQXc9PQo=";
    /// The trusted comment is `source/app/v1.2.3`.
    const SIGNED_TAG: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIG1pbmlzaWduIHNlY3JldCBrZXkKUlVRdU5GcEpCdCtsTGd5aW5CTTJ4eEFpTEN1UGVFVlFmV1dCZ0sxblI1Nkl6TUV6M09wcUYyRFE0ZTl3WDdNZXIzZ1A4SDV6QmRIaytuS1dBc0tyaVFXUWtnbFNtMnBsdXdjPQp0cnVzdGVkIGNvbW1lbnQ6IHNvdXJjZS9hcHAvdjEuMi4zClZPTVRXd1NIMDRJQ2lmODV4a2dUMWVaWHZHYWhEdEJJeEFpTXpnVHpyRWpVRWZ6NTVuT2ZkcFlCa29pQU42WTQvTGhaemdjWVhyMTZXeHkxOEhseUJ3PT0K";

    /// Answers one request with each of `answers`, a status and a body, at the address it returns. The
    /// thread returns the paths asked for.
    fn serve(answers: Vec<(&'static str, Value)>) -> (String, JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        let server = thread::spawn(move || {
            let answer = |(status, body): (&str, Value)| {
                let (mut connection, _) = listener.accept().unwrap();
                let request: Vec<String> = BufReader::new(&connection)
                    .lines()
                    .map(|line| line.unwrap())
                    .take_while(|line| !line.is_empty())
                    .collect();
                let body = body.to_string();
                let length = body.len();
                write!(
                    connection,
                    "HTTP/1.1 {status}\r\nContent-Length: {length}\r\nConnection: close\r\n\r\n{body}"
                )
                .unwrap();
                request[0].split(' ').nth(1).unwrap().to_owned()
            };
            answers.into_iter().map(answer).collect()
        });
        (address, server)
    }

    /// Whether an app with the updater's settings of `tauri.conf.json`, but the key above, accepts
    /// `archive` from an endpoint that offers it as `version` with `signature`.
    fn verify(version: &str, signature: &str, archive: &[u8]) -> UpdaterResult<()> {
        let config: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let mut context = mock_context(noop_assets());
        context.config_mut().plugins = serde_json::from_value(config["plugins"].clone()).unwrap();
        let app = mock_builder()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(context)
            .unwrap();

        let release = json!({
            "version": version,
            "url": "http://127.0.0.1/never-downloaded",
            "signature": signature,
        });
        let (endpoint, server) = serve(vec![("200 OK", release)]);
        let updater = app
            .updater_builder()
            .pubkey(PUBLIC_KEY)
            .no_proxy()
            .endpoints(vec![endpoint.parse().unwrap()])?
            .build()?;
        let update = async_runtime::block_on(updater.check())?;
        server.join().unwrap();
        update.expect("a higher version").verify(archive)
    }

    #[test]
    fn an_update_is_accepted_only_when_its_signature_names_its_version() {
        verify("1.2.3", SIGNED_VERSION, ARCHIVE).unwrap();

        assert!(matches!(
            verify("1.2.4", SIGNED_VERSION, ARCHIVE),
            Err(Error::SignedVersionMismatch { .. })
        ));
        assert!(matches!(
            verify("1.2.3", SIGNED_TAG, ARCHIVE),
            Err(Error::MissingSignedVersion)
        ));
        assert!(matches!(
            verify("1.2.3", SIGNED_VERSION, b"another archive"),
            Err(Error::Minisign(_))
        ));
    }

    #[test]
    fn the_app_and_the_install_script_trust_the_same_key() {
        let config: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let file = config["plugins"]["updater"]["pubkey"].as_str().unwrap();
        let file = String::from_utf8(BASE64_STANDARD.decode(file).unwrap()).unwrap();
        let key = file.lines().nth(1).unwrap();
        assert!(!key.is_empty());
        let line = format!("  public_key=\"{key}\"");
        assert!(
            include_str!("../../install.sh")
                .lines()
                .any(|script| script == line)
        );
    }

    fn release(tag: &str, assets: &[&str]) -> Value {
        let assets: Vec<Value> = assets
            .iter()
            .map(|name| json!({"name": name, "browser_download_url": format!("https://host/{tag}/{name}")}))
            .collect();
        json!({"tag_name": tag, "assets": assets})
    }

    /// The paths of the manifest and the archive that an app of version `current` finds among
    /// `releases`.
    fn found(current: &str, releases: &[Value]) -> UpdaterResult<Option<[String; 2]>> {
        let releases = serde_json::from_value(json!(releases)).unwrap();
        let addresses = newer(releases, &current.parse().unwrap())?;
        Ok(addresses.map(|(manifest, archive)| {
            [manifest, archive].map(|address| address.path().to_owned())
        }))
    }

    #[test]
    fn only_the_highest_release_of_the_app_is_an_update_and_only_when_it_is_higher() {
        let files: &[&str] = &["checksums.txt", MANIFEST, ARCHIVE_ASSET];
        let releases = [
            release("source/app/v0.9.0", files),
            release("source/app/v0.10.0", files),
            release("source/app/v0.2.0", files),
            release("source/factory/v9.0.0", files),
            release("source/app/v9.0.0-rc.1", files),
            release("source/app/v9.0", files),
            release("v9.0.0", files),
        ];
        let highest =
            Some([MANIFEST, ARCHIVE_ASSET].map(|name| format!("/source/app/v0.10.0/{name}")));
        assert_eq!(found("0.2.0", &releases).unwrap(), highest);
        assert_eq!(found("0.9.9", &releases).unwrap(), highest);
        assert_eq!(found("0.10.0", &releases).unwrap(), None);
        assert_eq!(found("0.11.0", &releases).unwrap(), None);
        assert_eq!(found("0.2.0", &[]).unwrap(), None);
    }

    #[test]
    fn a_highest_release_without_a_manifest_or_an_archive_gives_way_to_no_older_one() {
        for file in [MANIFEST, ARCHIVE_ASSET] {
            let releases = [
                release("source/app/v0.3.0", &["checksums.txt", file]),
                release("source/app/v0.2.0", &[MANIFEST, ARCHIVE_ASSET]),
            ];
            assert!(matches!(
                found("0.1.0", &releases),
                Err(Error::ReleaseNotFound)
            ));
        }
    }

    #[test]
    fn the_install_command_names_an_app_folder_other_than_the_scripts_own() {
        let command = |app: &str| {
            let daemon = Path::new(app).join("Contents/MacOS/daemon");
            install_command(&daemon, Some(Path::new("/Users/neil")))
        };
        assert_eq!(
            command("/Users/neil/Applications/Factory.app"),
            INSTALL_COMMAND
        );
        assert!(
            command("/Applications/Factory.app")
                .ends_with("| FACTORY_APP_FOLDER='/Applications' sh")
        );
        let elsewhere = command("/Users/o'neil/My Apps/Factory.app");
        assert!(elsewhere.starts_with("curl -fsSL https://"));
        assert!(elsewhere.ends_with(r"| FACTORY_APP_FOLDER='/Users/o'\''neil/My Apps' sh"));
    }

    #[test]
    fn only_a_build_with_a_release_version_looks_for_updates() {
        for (version, expected) in [
            ("0.0.0", false),
            ("0.0.0-dev", false),
            ("1.2.3-dev", false),
            ("0.0.1", true),
            ("1.2.3", true),
        ] {
            assert_eq!(is_release(&version.parse().unwrap()), expected, "{version}");
        }
    }

    #[test]
    fn every_page_of_releases_is_read_and_a_refusal_is_an_error() {
        let client = client().no_proxy().build().unwrap();
        let (address, server) = serve(vec![
            ("200 OK", json!([release("source/factory/v1.0.0", &[])])),
            ("200 OK", json!([release("source/app/v1.0.0", &[MANIFEST])])),
            ("200 OK", json!([])),
        ]);
        let listed = async_runtime::block_on(releases(&client, &address)).unwrap();
        let tags: Vec<_> = listed.iter().map(|release| &release.tag_name).collect();
        assert_eq!(tags, ["source/factory/v1.0.0", "source/app/v1.0.0"]);
        assert_eq!(
            server.join().unwrap(),
            [1, 2, 3].map(|page| format!("/?per_page=100&page={page}"))
        );

        let (address, server) = serve(vec![("403 Forbidden", json!({"message": "rate limit"}))]);
        assert!(async_runtime::block_on(releases(&client, &address)).is_err());
        server.join().unwrap();
    }
}
