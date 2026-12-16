use std::path::Path;

fn main() {
    // Re-run Tailwind + icon staging only when styles or Rust sources change.
    println!("cargo::rerun-if-changed=build.rs");
    println!("cargo::rerun-if-changed=styles.css");
    println!("cargo::rerun-if-changed=styles");
    watch_dir(Path::new("src"));
    watch_dir(Path::new("client"));

    // Scans `src/` and `client/` (see the `@source` lines in styles.css).
    topcoat::tailwind::BuildConfig::new()
        .input("styles.css")
        .render()
        .unwrap();

    // `iconify_icon!("lucide:…")` / `iconify_icon!("simple-icons:…")`.
    topcoat::icon::iconify::BuildConfig::new()
        .icon_set("lucide")
        .icon_set("simple-icons")
        .stage()
        .unwrap();
}

fn watch_dir(dir: &Path) {
    println!("cargo::rerun-if-changed={}", dir.display());
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            watch_dir(&path);
        } else if path
            .extension()
            .is_some_and(|ext| ext == "rs" || ext == "ts")
        {
            println!("cargo::rerun-if-changed={}", path.display());
        }
    }
}
