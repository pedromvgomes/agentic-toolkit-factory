//! Opens GitHub in the person's browser. The address comes from a server, so only one on
//! `https://github.com/` is opened.

/// Hands `address` to `opener` and answers true. On mock data it opens nothing and answers false.
pub fn open(
    address: &str,
    mock_data: bool,
    opener: impl FnOnce(&str) -> Result<(), String>,
) -> Result<bool, String> {
    if !address.starts_with("https://github.com/") {
        return Err("Only an address on https://github.com/ is opened.".to_owned());
    }
    if mock_data {
        return Ok(false);
    }
    opener(address)?;
    Ok(true)
}

/// The Mac's `open`, which takes the address as one argument.
#[cfg(target_os = "macos")]
pub fn in_the_browser(address: &str) -> Result<(), String> {
    let failed = |reason: String| format!("GitHub could not be opened: {reason}");
    let status = crate::daemon::spawn(std::process::Command::new("/usr/bin/open").arg(address))
        .and_then(|mut process| process.wait())
        .map_err(|error| failed(error.to_string()))?;
    status
        .success()
        .then_some(())
        .ok_or_else(|| failed(status.to_string()))
}

#[cfg(not(target_os = "macos"))]
pub fn in_the_browser(_address: &str) -> Result<(), String> {
    Err("Opening GitHub works only on a Mac.".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_address_on_github_is_handed_to_the_opener() {
        let mut opened = None;
        let answer = open("https://github.com/a/b", false, |address| {
            opened = Some(address.to_owned());
            Ok(())
        });
        assert_eq!(answer, Ok(true));
        assert_eq!(opened.as_deref(), Some("https://github.com/a/b"));
    }

    #[test]
    fn on_mock_data_nothing_is_opened() {
        let answer = open("https://github.com/a/b", true, |_| panic!("opened"));
        assert_eq!(answer, Ok(false));
    }

    #[test]
    fn any_other_address_is_refused() {
        for address in [
            "https://github.com.example.com/a",
            "https://example.com/https://github.com/",
            "https://someone@github.com/a",
            "https://github.com@example.com/a",
            "http://github.com/a",
        ] {
            for mock_data in [false, true] {
                assert!(
                    open(address, mock_data, |_| panic!("opened {address}")).is_err(),
                    "{address}"
                );
            }
        }
    }
}
