//! Script / translation preferences from cookies (`+layout.server.ts`). The browser writes
//! the cookies on change (no reload), so server renders always follow the latest choice.

use topcoat::{
    context::Cx,
    cookie::{cookies, Cookies},
    runtime::{signal, Signal},
};

use crate::lipi::{self, LANG_ID_COOKIE, SCRIPT_ID_COOKIE};

pub fn script_id(cx: &Cx) -> i32 {
    lipi::parse_script_id_cookie(
        cookies(cx)
            .get(SCRIPT_ID_COOKIE)
            .as_ref()
            .map(|c| c.value()),
    )
}

pub fn lang_id(cx: &Cx) -> i32 {
    lipi::parse_lang_id_cookie(cookies(cx).get(LANG_ID_COOKIE).as_ref().map(|c| c.value()))
}

/// The viewing script's name, held in a signal for the script selector.
///
/// Create it once per page and pass it to the components that show or change it.
#[track_caller]
pub fn script_signal(cx: &Cx) -> Signal<String> {
    let name = lipi::display_script(script_id(cx)).to_owned();
    signal(cx, move || name)
}
