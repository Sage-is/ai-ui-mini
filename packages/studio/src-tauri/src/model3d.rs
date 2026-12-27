// mini's 3D skill: instructions for the agent, plus `mini3d`, a command that
// draws, checks and exports models. It is compiled into the shell, so every
// system gets it from the same build and nobody installs Node.
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

macro_rules! skill_files {
    ($($path:literal),* $(,)?) => {
        &[$(($path, include_bytes!(concat!("../../skills/openjscad-modeling/", $path)) as &[u8])),*]
    };
}

const FILES: &[(&str, &[u8])] = skill_files![
    "SKILL.md",
    "references/complex-builds.md",
    "bin/mini3d",
    "bin/mini3d.cmd",
    "scripts/mini3d.mjs",
    "scripts/export.mjs",
    "scripts/render.mjs",
    "scripts/viewer.mjs",
    "vendor/LICENSES.txt",
    "vendor/serializers.cjs",
    "vendor/@jscad/modeling/index.js",
    "vendor/manifold-3d/manifold.js",
    "vendor/manifold-3d/manifold.wasm",
];

fn home(studio: &Path) -> PathBuf {
    studio.join(".downes/skills/openjscad-modeling")
}

// Ours, so an update replaces it. Unchanged files are left alone.
pub fn seed(studio: &Path) -> std::io::Result<()> {
    for (name, bytes) in FILES {
        let to = home(studio).join(name);
        if !fs::read(&to).is_ok_and(|have| have == *bytes) {
            fs::create_dir_all(to.parent().unwrap_or(studio))?;
            fs::write(&to, bytes)?;
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(home(studio).join("bin/mini3d"), fs::Permissions::from_mode(0o755))?;
    }
    Ok(())
}

// Tells the engine about the skill and puts `mini3d` on the agent's PATH.
// `config` is the engine's inline config, with the user's own already merged:
// their skills stay, and ours joins the list. Without the skill on disk, which
// is every Downes install, nothing changes.
pub fn enable(cmd: &mut Command, studio: &Path, engine: &Path, config: String) -> String {
    if !home(studio).join("SKILL.md").is_file() {
        return config;
    }
    // cmd.exe cannot run a \\?\ path, which is what canonicalize() returns.
    let engine = engine.to_string_lossy();
    cmd.env("MINI_ENGINE", engine.strip_prefix(r"\\?\").unwrap_or(&engine));

    // Last, so it can never stand in for one of the user's own commands.
    let path = std::env::var_os("PATH").unwrap_or_default();
    let dirs = std::env::split_paths(&path).chain([home(studio).join("bin")]);
    if let Ok(path) = std::env::join_paths(dirs) {
        cmd.env("PATH", path);
    }
    with_skill(&config, &studio.join(".downes/skills"))
}

fn with_skill(config: &str, dir: &Path) -> String {
    let Ok(mut v) = serde_json::from_str::<serde_json::Value>(config) else {
        return config.to_string();
    };
    let dir = serde_json::Value::from(dir.to_string_lossy());
    // The engine reads a plain list, or the older { "paths": [...] }.
    let list = match &mut v["skills"] {
        serde_json::Value::Object(o) => o.entry("paths").or_insert_with(|| serde_json::json!([])),
        other => {
            if other.is_null() {
                *other = serde_json::json!([]);
            }
            other
        }
    };
    if let Some(list) = list.as_array_mut() {
        if !list.contains(&dir) {
            list.push(dir);
        }
    }
    v.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn skills(config: &str) -> serde_json::Value {
        let out = with_skill(config, Path::new("/s/skills"));
        serde_json::from_str::<serde_json::Value>(&out).unwrap()["skills"].clone()
    }

    #[test]
    fn our_skill_joins_the_users_own() {
        use serde_json::json;
        assert_eq!(skills(r#"{"model":"a/b"}"#), json!(["/s/skills"]));
        assert_eq!(skills(r#"{"skills":["/mine"]}"#), json!(["/mine", "/s/skills"]));
        assert_eq!(skills(r#"{"skills":{"paths":["/mine"]}}"#), json!({"paths": ["/mine", "/s/skills"]}));
        assert_eq!(skills(r#"{"skills":["/s/skills"]}"#), json!(["/s/skills"]));
    }

    #[test]
    fn every_skill_file_is_embedded() {
        fn walk(dir: &Path, root: &Path, out: &mut Vec<String>) {
            for entry in fs::read_dir(dir).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    walk(&path, root, out);
                } else if path.file_name().unwrap() != ".DS_Store" {
                    out.push(path.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/"));
                }
            }
        }
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../skills/openjscad-modeling");
        let mut on_disk = Vec::new();
        walk(&root, &root, &mut on_disk);
        let mut embedded: Vec<String> = FILES.iter().map(|(name, _)| name.to_string()).collect();
        on_disk.sort();
        embedded.sort();
        assert_eq!(on_disk, embedded);
    }

    #[test]
    fn an_update_replaces_old_skill_files() {
        let studio = std::env::temp_dir().join(format!("mini3d-{}", std::process::id()));
        let skill = home(&studio).join("SKILL.md");
        fs::create_dir_all(skill.parent().unwrap()).unwrap();
        fs::write(&skill, "old").unwrap();
        seed(&studio).unwrap();
        assert_eq!(fs::read(&skill).unwrap(), FILES[0].1);
        let _ = fs::remove_dir_all(&studio);
    }
}
