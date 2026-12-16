//! Local server: `topcoat dev --bin main` (rebuilds, bundles assets, reloads).
//! Listens on `HOST`/`PORT` (default `127.0.0.1:4322`).

#[tokio::main]
async fn main() {
    let state = match tsc_site::AppState::init() {
        Ok(state) => state,
        Err(error) => {
            eprintln!("startup failed: {error}");
            std::process::exit(1);
        }
    };
    if std::env::var_os("PORT").is_none() {
        // SAFETY: single-threaded at this point (before the server starts).
        unsafe { std::env::set_var("PORT", "4322") };
    }
    topcoat::start(tsc_site::router(state)).await.unwrap();
}
