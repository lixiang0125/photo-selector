use std::{env, fs, path::PathBuf};
fn main() {
    println!("cargo:rerun-if-changed=../locale");
    let mut entries = Vec::new();
    for item in fs::read_dir("../locale").unwrap() {
        let path = item.unwrap().path();
        if path.extension().is_none_or(|s| s != "json") {
            continue;
        }
        let code = path.file_stem().unwrap().to_str().unwrap();
        let path = path.canonicalize().unwrap();
        entries.push(format!(
            "({code:?},serde_json::from_str(include_str!({path:?})).unwrap())"
        ));
    }
    entries.sort();
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("languages.rs");
    fs::write(out, format!("HashMap::from([{}])", entries.join(","))).unwrap();
    tauri_build::build()
}
