//! `/{key}/{*slug}`: a level or leaf inside a text, by pretty (`kanda-1/sarga-5`) or numeric
//! (`1/5`, redirected) segments. See [`crate::pages::reader`].

use topcoat::{
    Result,
    context::Cx,
    router::{module_param, page},
    view::{View, view},
};

use super::key;
use crate::meta::{Meta, PageMeta};
use crate::pages::reader::{meta_for, reader_page, reader_view};
use crate::prefs;

module_param!(pub *slug);

fn segments(cx: &Cx) -> Vec<String> {
    slug(cx).map(|s| s.to_string()).collect()
}

async fn meta(cx: &Cx) -> Meta {
    meta_for(cx, key(cx), &segments(cx)).await
}

#[page(with(PageMeta::new(meta)))]
pub async fn section(cx: &Cx) -> Result<impl View> {
    let data = reader_page(cx, key(cx), &segments(cx)).await?;
    let script_id = prefs::script_id(cx);
    Ok(view! { reader_view(data: &data, script_id: script_id) })
}
