//! Replaces the app with a newer one through Tauri's updater. `plugins.updater` in `tauri.conf.json`
//! says which key signs an update.

#[cfg(feature = "update-try-out")]
use tauri::{AppHandle, Manager};
#[cfg(feature = "update-try-out")]
use tauri_plugin_updater::UpdaterExt;

/// Installs the update that the build's endpoint offers, and ends the app, which the maintainer opens
/// again. What happened goes to standard error.
#[cfg(feature = "update-try-out")]
pub fn try_out(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let current = &app.package_info().version;
        match install(&app).await {
            Ok(None) => eprintln!("version {current} found no newer version"),
            Ok(Some(version)) => {
                eprintln!("version {current} installed version {version}: open the app again");
                app.exit(0);
            }
            Err(error) => {
                eprintln!("version {current} could not be updated: {error}");
                app.exit(1);
            }
        }
    });
}

/// The version it installed, or none when there is no newer one.
#[cfg(feature = "update-try-out")]
async fn install(app: &AppHandle) -> tauri_plugin_updater::Result<Option<String>> {
    let Some(update) = app.updater()?.check().await? else {
        return Ok(None);
    };
    let archive = update.download(|_, _| {}, || {}).await?;
    // The updater starts a process outside `daemon::spawn`, so no daemon may be starting meanwhile.
    app.state::<crate::Shell>().supervisor.quit();
    update.install(archive)?;
    Ok(Some(update.version))
}

#[cfg(test)]
mod tests {
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;
    use std::thread;

    use serde_json::{Value, json};
    use tauri::test::{mock_builder, mock_context, noop_assets};
    use tauri_plugin_updater::{Error, Result, UpdaterExt};

    const ARCHIVE: &[u8] = b"the archive";

    // Made by minisign 0.12, each file in base64: a key from `minisign -G -W`, and its signatures of
    // ARCHIVE from `minisign -S -t <the trusted comment>`.
    const PUBLIC_KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXkgMkVBNURGMDY0OTVBMzQyRQpSV1F1TkZwSkJ0K2xMbkFtYU9HMjZhN05mSXVmK204ZmNDNUp5WmhDVlBRRGVnT2ZZVEFIWDlMNQo=";
    /// The trusted comment is `version:1.2.3`.
    const SIGNED_VERSION: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIG1pbmlzaWduIHNlY3JldCBrZXkKUlVRdU5GcEpCdCtsTGd5aW5CTTJ4eEFpTEN1UGVFVlFmV1dCZ0sxblI1Nkl6TUV6M09wcUYyRFE0ZTl3WDdNZXIzZ1A4SDV6QmRIaytuS1dBc0tyaVFXUWtnbFNtMnBsdXdjPQp0cnVzdGVkIGNvbW1lbnQ6IHZlcnNpb246MS4yLjMKaUI1a05UbkNuZnVMcVRmYUVvUVYxdmNVdFRCMFpWN29zNG1nZS9xQ3ptQm9CeUNVeTFZUSswWW01NkxQNmtCblJIWkk2WVFvQ3Eyc1lGRzFBOEkvQXc9PQo=";
    /// The trusted comment is `source/app/v1.2.3`.
    const SIGNED_TAG: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIG1pbmlzaWduIHNlY3JldCBrZXkKUlVRdU5GcEpCdCtsTGd5aW5CTTJ4eEFpTEN1UGVFVlFmV1dCZ0sxblI1Nkl6TUV6M09wcUYyRFE0ZTl3WDdNZXIzZ1A4SDV6QmRIaytuS1dBc0tyaVFXUWtnbFNtMnBsdXdjPQp0cnVzdGVkIGNvbW1lbnQ6IHNvdXJjZS9hcHAvdjEuMi4zClZPTVRXd1NIMDRJQ2lmODV4a2dUMWVaWHZHYWhEdEJJeEFpTXpnVHpyRWpVRWZ6NTVuT2ZkcFlCa29pQU42WTQvTGhaemdjWVhyMTZXeHkxOEhseUJ3PT0K";

    /// Whether an app with the updater's settings of `tauri.conf.json`, but the key above, accepts
    /// `archive` from an endpoint that offers it as `version` with `signature`.
    fn verify(version: &str, signature: &str, archive: &[u8]) -> Result<()> {
        let config: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let mut context = mock_context(noop_assets());
        context.config_mut().plugins = serde_json::from_value(config["plugins"].clone()).unwrap();
        let app = mock_builder()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(context)
            .unwrap();

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        let release = json!({
            "version": version,
            "url": "http://127.0.0.1/never-downloaded",
            "signature": signature,
        })
        .to_string();
        let server = thread::spawn(move || {
            let (mut connection, _) = listener.accept().unwrap();
            let request = BufReader::new(&connection).lines();
            request
                .map(|line| line.unwrap())
                .take_while(|line| !line.is_empty())
                .for_each(drop);
            let length = release.len();
            write!(
                connection,
                "HTTP/1.1 200 OK\r\nContent-Length: {length}\r\n\r\n{release}"
            )
            .unwrap();
        });
        let updater = app
            .updater_builder()
            .pubkey(PUBLIC_KEY)
            .no_proxy()
            .endpoints(vec![endpoint.parse().unwrap()])?
            .build()?;
        let update = tauri::async_runtime::block_on(updater.check())?;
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
}
