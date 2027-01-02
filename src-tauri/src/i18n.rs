use std::{
    collections::HashMap,
    sync::{LazyLock, RwLock},
};

type Dictionary = HashMap<String, String>;
static LOCALES: LazyLock<HashMap<&'static str, Dictionary>> =
    LazyLock::new(|| include!(concat!(env!("OUT_DIR"), "/languages.rs")));
static LANGUAGE: RwLock<&str> = RwLock::new("zh-CN");

pub fn select(language: &str) {
    if let Some((code, _)) = LOCALES.get_key_value(language) {
        *LANGUAGE.write().unwrap() = code;
    }
}
pub fn t(key: &str) -> &'static str {
    &LOCALES[*LANGUAGE.read().unwrap()][key]
}
pub fn review_folder() -> &'static str {
    &LOCALES["zh-CN"]["reviewFolder"]
}

pub fn message(key: &str, fields: &[(&str, String)]) -> String {
    let mut parts = t(key).split('{');
    let mut out = parts.next().unwrap().to_owned();
    for part in parts {
        let (name, suffix) = part.split_once('}').unwrap();
        if let Some((_, value)) = fields.iter().find(|(k, _)| *k == name) {
            out.push_str(value)
        }
        out.push_str(suffix)
    }
    out
}

#[test]
fn translations_agree() {
    let reference = &LOCALES["zh-CN"];
    for (lang, dict) in LOCALES.iter() {
        assert_eq!(reference.len(), dict.len(), "{lang}");
        for (key, value) in reference {
            let translated = &dict[key];
            assert!(!value.is_empty() && !translated.is_empty());
            let fields = |s: &str| {
                let mut keys = s
                    .split('{')
                    .skip(1)
                    .map(|a| a.split_once('}').unwrap().0.to_owned())
                    .collect::<Vec<_>>();
                keys.sort();
                keys
            };
            assert_eq!(fields(value), fields(translated), "{lang} / {key}");
        }
        assert_eq!(reference["reviewFolder"], dict["reviewFolder"]);
    }
}

pub fn language() -> &'static str {
    *LANGUAGE.read().unwrap()
}
