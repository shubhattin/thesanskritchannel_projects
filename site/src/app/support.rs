//! `/support` (prerendered in the Svelte site; static here too).

use topcoat::{Result, context::Cx, router::page, view::{View, view}};

use crate::meta::{Meta, PageMeta};
use crate::pages::support::support_view;

fn meta() -> Meta {
    Meta::new("Support Us — The Sanskrit Channel").description(
        "Support The Sanskrit Channel through one-time contributions or monthly memberships. Help us make ancient Sanskrit treasures accessible to all.",
    )
}

#[page(with(PageMeta::fixed(meta)))]
pub async fn support(cx: &Cx) -> Result<impl View> {
    Ok(view! { support_view() })
}
