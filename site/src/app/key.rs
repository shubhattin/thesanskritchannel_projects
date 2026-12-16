//! `/{key}`: a text's root (its top-level list). See [`crate::pages::reader`].

pub mod slug;

use topcoat::{
    Result,
    context::Cx,
    router::{module_param, page},
    view::{View, view},
};

use crate::meta::{Meta, PageMeta};
use crate::pages::reader::{meta_for, reader_page, reader_view};
use crate::prefs;

module_param!(pub key);

async fn meta(cx: &Cx) -> Meta {
    meta_for(cx, key(cx), &[]).await
}

#[page(with(PageMeta::new(meta)))]
pub async fn project(cx: &Cx) -> Result<impl View> {
    let data = reader_page(cx, key(cx), &[]).await?;
    let script_id = prefs::script_id(cx);
    Ok(view! { reader_view(data: &data, script_id: script_id) })
}
