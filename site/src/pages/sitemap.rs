//! `/sitemap-index.xml` and `/sitemap-{n}.xml` responses.

use topcoat::{context::Cx, router::response::Response};

use crate::features::sitemap::{parse_sitemap_number, sitemap_index_xml, sitemap_xml};
use crate::state::state;

fn xml(status: u16, body: String) -> Response {
    let mut response = Response::new(body.into());
    *response.status_mut() = http::StatusCode::from_u16(status).unwrap_or(http::StatusCode::OK);
    let headers = response.headers_mut();
    headers.insert(http::header::CONTENT_TYPE, http::HeaderValue::from_static("application/xml; charset=utf-8"));
    headers.insert(http::header::CACHE_CONTROL, http::HeaderValue::from_static("public, max-age=3600"));
    response
}

fn text(status: u16, body: &str) -> Response {
    let mut response = Response::new(body.to_owned().into());
    *response.status_mut() = http::StatusCode::from_u16(status).unwrap_or(http::StatusCode::OK);
    response
}

/// The sitemap response for `path`, or `None` when it is not a sitemap URL.
pub async fn respond(cx: &Cx, path: &str) -> Option<Response> {
    let state = state(cx);
    if path == "/sitemap-index.xml" {
        return Some(match sitemap_index_xml(state).await {
            Ok(body) => xml(200, body),
            Err(error) => {
                eprintln!("[site] sitemap index: {error}");
                text(500, "Internal Error")
            }
        });
    }
    let n = path.strip_prefix("/sitemap-")?.strip_suffix(".xml")?;
    let Some(n) = parse_sitemap_number(n) else {
        return Some(text(404, "Not Found"));
    };
    Some(match sitemap_xml(state, n).await {
        Ok(Some(body)) => xml(200, body),
        Ok(None) => text(404, "Not Found"),
        Err(error) => {
            eprintln!("[site] sitemap {n}: {error}");
            text(500, "Internal Error")
        }
    })
}
