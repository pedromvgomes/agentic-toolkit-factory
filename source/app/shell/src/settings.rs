//! What the app remembers between starts, in `settings.json`.

use std::fs::{self, File};
use std::io::{self, Write};
use std::path::Path;

use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Appearance {
    #[default]
    System,
    Light,
    Dark,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub mock_data: bool,
    pub appearance: Appearance,
}

impl Settings {
    /// The settings in the file at `path`, or those of a first start when it cannot be read.
    pub fn load(path: &Path) -> Self {
        fs::read(path)
            .ok()
            .and_then(|json| serde_json::from_slice(&json).ok())
            .unwrap_or_default()
    }

    /// Replaces the file at `path` in one step, so that a crash leaves the old settings or the new.
    pub fn save(&self, path: &Path) -> io::Result<()> {
        if let Some(folder) = path.parent() {
            fs::create_dir_all(folder)?;
        }
        let unfinished = path.with_extension("json.tmp");
        let mut file = File::create(&unfinished)?;
        file.write_all(&serde_json::to_vec(self)?)?;
        file.sync_all()?;
        fs::rename(&unfinished, path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saved_settings_are_loaded_again_and_leave_no_other_file() {
        let folder = std::env::temp_dir().join(format!("factory-settings-{}", std::process::id()));
        let path = folder.join("not-there-yet/settings.json");
        assert_eq!(Settings::load(&path), Settings::default());

        let settings = Settings {
            mock_data: true,
            appearance: Appearance::Dark,
        };
        settings.save(&path).unwrap();
        assert_eq!(Settings::load(&path), settings);
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            r#"{"mockData":true,"appearance":"dark"}"#
        );
        assert_eq!(fs::read_dir(path.parent().unwrap()).unwrap().count(), 1);

        fs::write(&path, r#"{"mockData":tr"#).unwrap();
        assert_eq!(Settings::load(&path), Settings::default());
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_first_start_has_no_mock_data_and_follows_the_system() {
        assert_eq!(
            serde_json::to_string(&Settings::default()).unwrap(),
            r#"{"mockData":false,"appearance":"system"}"#
        );
    }
}
