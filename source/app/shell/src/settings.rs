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
    #[serde(skip_serializing_if = "Repositories::is_all")]
    pub repositories: Repositories,
}

/// The repositories chosen in each mode, where none stands for all.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Repositories {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mock: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub real: Option<Vec<String>>,
}

impl Repositories {
    fn is_all(&self) -> bool {
        *self == Self::default()
    }
}

impl Settings {
    /// The choice made on mock data, or the one made on the real Factory.
    pub fn choice(&mut self, mock_data: bool) -> &mut Option<Vec<String>> {
        if mock_data {
            &mut self.repositories.mock
        } else {
            &mut self.repositories.real
        }
    }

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
    use crate::tests::folder;

    #[test]
    fn saved_settings_are_loaded_again_and_leave_no_other_file() {
        let folder = folder("settings");
        let path = folder.join("not-there-yet/settings.json");
        assert_eq!(Settings::load(&path), Settings::default());

        let settings = Settings {
            mock_data: true,
            appearance: Appearance::Dark,
            repositories: Repositories {
                mock: Some(vec!["a/one".into()]),
                real: None,
            },
        };
        settings.save(&path).unwrap();
        assert_eq!(Settings::load(&path), settings);
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            r#"{"mockData":true,"appearance":"dark","repositories":{"mock":["a/one"]}}"#
        );
        assert_eq!(fs::read_dir(path.parent().unwrap()).unwrap().count(), 1);

        fs::write(&path, r#"{"mockData":tr"#).unwrap();
        assert_eq!(Settings::load(&path), Settings::default());
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn settings_without_a_choice_load_with_all_repositories() {
        let folder = folder("no-choice");
        let path = folder.join("settings.json");
        fs::write(&path, r#"{"mockData":true,"appearance":"dark"}"#).unwrap();
        let settings = Settings::load(&path);
        assert!(settings.mock_data);
        assert_eq!(settings.repositories, Repositories::default());
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_choice_made_on_mock_data_leaves_the_real_one() {
        let mut settings = Settings::default();
        *settings.choice(false) = Some(vec!["a/real".into()]);
        settings.mock_data = true;
        assert_eq!(*settings.choice(true), None);
        *settings.choice(true) = Some(vec!["a/mock".into()]);
        *settings.choice(true) = None;
        settings.mock_data = false;
        assert_eq!(*settings.choice(false), Some(vec!["a/real".into()]));
        // A save from a page that shows mock data, which arrives after the mode has changed.
        *settings.choice(true) = Some(vec!["a/late".into()]);
        assert_eq!(*settings.choice(false), Some(vec!["a/real".into()]));
        assert_eq!(*settings.choice(true), Some(vec!["a/late".into()]));
    }

    #[test]
    fn a_first_start_has_no_mock_data_and_follows_the_system() {
        assert_eq!(
            serde_json::to_string(&Settings::default()).unwrap(),
            r#"{"mockData":false,"appearance":"system"}"#
        );
    }
}
