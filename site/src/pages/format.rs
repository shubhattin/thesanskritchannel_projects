//! Date formatting shared by pages.

use chrono::{DateTime, SecondsFormat, Utc};

/// `toLocaleDateString('en-IN', { year: 'numeric', month: 'long', day: 'numeric' })` → `16 December 2026`.
pub fn format_date(date: DateTime<Utc>) -> String {
    date.format("%-d %B %Y").to_string()
}

/// `Date.toISOString()`.
pub fn iso_date(date: DateTime<Utc>) -> String {
    date.to_rfc3339_opts(SecondsFormat::Millis, true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_like_en_in() {
        let d = DateTime::parse_from_rfc3339("2026-03-05T10:20:30.5Z")
            .unwrap()
            .with_timezone(&Utc);
        assert_eq!(format_date(d), "5 March 2026");
        assert_eq!(iso_date(d), "2026-03-05T10:20:30.500Z");
    }
}
