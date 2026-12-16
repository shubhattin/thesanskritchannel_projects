//! Scripts, languages and transliteration. Ports of `app/src/state/lang_list`,
//! `app/src/tools/converter`, `site/src/lib/cookies.ts`, `site/src/components/utils/{font_list,script_avatar}.ts`
//! and `site/src/lib/main_text/script-display.server.ts`.

use std::borrow::Cow;

use lipilekhika::{CustomOptions, Script};

/// Script id cookie (`number`).
pub const SCRIPT_ID_COOKIE: &str = "site_script_id";
/// Translation language cookie (`number`).
pub const LANG_ID_COOKIE: &str = "site_lang_id";
/// Unselected language.
pub const NONE_LANG_ID: i32 = -1;
/// Devanagari.
pub const DEFAULT_SCRIPT_ID: i32 = 1;
pub const BASE_SCRIPT: &str = "Devanagari";

/// `script_list` from `langs.json` (ids are stored data; never renumber).
pub const SCRIPTS: &[(&str, i32)] = &[
    ("Devanagari", 1),
    ("Telugu", 2),
    ("Tamil", 3),
    ("Tamil-Extended", 4),
    ("Bengali", 5),
    ("Kannada", 6),
    ("Gujarati", 7),
    ("Malayalam", 8),
    ("Odia", 9),
    ("Sinhala", 10),
    ("Normal", 11),
    ("Romanized", 12),
    ("Gurumukhi", 13),
    ("Brahmi", 14),
    ("Granth", 15),
    ("Modi", 16),
    ("Sharada", 17),
    ("Siddham", 18),
    ("Assamese", 19),
];

/// `lang_list` from `langs.json`.
pub const LANGS: &[(&str, i32)] = &[
    ("English", 1),
    ("Sanskrit", 2),
    ("Hindi", 3),
    ("Telugu", 4),
    ("Tamil", 5),
    ("Bengali", 6),
    ("Kannada", 7),
    ("Gujarati", 8),
    ("Malayalam", 9),
    ("Odia", 10),
    ("Sinhala", 11),
    ("Marathi", 12),
    ("Nepali", 13),
    ("Punjabi", 14),
];

pub fn script_from_id(id: i32) -> Option<&'static str> {
    SCRIPTS.iter().find(|(_, i)| *i == id).map(|(n, _)| *n)
}

pub fn script_id(name: &str) -> Option<i32> {
    SCRIPTS.iter().find(|(n, _)| *n == name).map(|(_, i)| *i)
}

/// The viewing script for an id, Devanagari when unknown (`get_display_script_from_id`).
pub fn display_script(id: i32) -> &'static str {
    script_from_id(id).unwrap_or(BASE_SCRIPT)
}

pub fn lang_from_id(id: i32) -> Option<&'static str> {
    LANGS.iter().find(|(_, i)| *i == id).map(|(n, _)| *n)
}

/// Script a translation language is written in; English has none (`get_script_for_lang_id`).
pub fn script_for_lang_id(id: i32) -> Option<&'static str> {
    Some(match lang_from_id(id)? {
        "Bengali" => "Bengali",
        "Gujarati" => "Gujarati",
        "Hindi" | "Sanskrit" | "Marathi" | "Nepali" => "Devanagari",
        "Kannada" => "Kannada",
        "Malayalam" => "Malayalam",
        "Odia" => "Odia",
        "Sinhala" => "Sinhala",
        "Tamil" => "Tamil",
        "Telugu" => "Telugu",
        "Punjabi" => "Gurumukhi",
        _ => return None,
    })
}

/// Parses `site_script_id`, Devanagari for missing or invalid values.
pub fn parse_script_id_cookie(value: Option<&str>) -> i32 {
    match value.map(str::trim) {
        Some(v) if !v.is_empty() => parse_js_integer(v).unwrap_or(DEFAULT_SCRIPT_ID),
        _ => DEFAULT_SCRIPT_ID,
    }
}

/// Parses `site_lang_id`, no language for missing or invalid values.
pub fn parse_lang_id_cookie(value: Option<&str>) -> i32 {
    match value.map(str::trim) {
        Some(v) if !v.is_empty() => parse_js_integer(v).unwrap_or(NONE_LANG_ID),
        _ => NONE_LANG_ID,
    }
}

/// `Number(v)` followed by `Number.isInteger` for the values cookies hold.
fn parse_js_integer(v: &str) -> Option<i32> {
    let n: f64 = v.parse().ok()?;
    (n.fract() == 0.0 && n.abs() < f64::from(i32::MAX)).then_some(n as i32)
}

/// Font class for a script (`getFontClass`).
pub fn font_class(script: &str) -> &'static str {
    match script {
        "Devanagari" | "Purna-Devanagari" => "font-devanagari",
        "Telugu" => "font-telugu",
        "Tamil" => "font-tamil",
        "Tamil-Extended" => "font-tamil-extended",
        "Bengali" | "Assamese" => "font-bengali",
        "Kannada" => "font-kannada",
        "Gujarati" => "font-gujarati",
        "Malayalam" => "font-malayalam",
        "Odia" => "font-odia",
        "Sinhala" => "font-sinhala",
        "Gurumukhi" => "font-gurmukhi",
        "Romanized" | "IAST" => "font-romanized",
        "Brahmi" => "font-brahmi",
        "Granth" => "font-grantha",
        "Modi" => "font-modi",
        "Sharada" => "font-sharada",
        "Siddham" => "font-siddham",
        _ => "font-normal",
    }
}

/// Font class for the viewing script id.
pub fn script_font_class(script_id: i32) -> &'static str {
    font_class(display_script(script_id))
}

/// Avatar letter shown in the script selector (`getScriptAvatar`).
pub fn script_avatar(script: &str) -> &'static str {
    match script {
        "Devanagari" | "Purna-Devanagari" => "अ",
        "Telugu" => "అ",
        "Tamil" | "Tamil-Extended" => "அ",
        "Bengali" | "Assamese" => "অ",
        "Kannada" => "ಅ",
        "Gujarati" => "અ",
        "Malayalam" => "അ",
        "Odia" => "ଅ",
        "Sinhala" => "අ",
        "Normal" | "ITRANS" | "Harvard-Kyoto" | "SLP1" => "a",
        "Romanized" | "IAST" => "ā",
        "Gurumukhi" => "ਅ",
        "Siddham" => "𑖀",
        "Brahmi" => "𑀅",
        "Granth" => "𑌅",
        "Modi" => "𑘀",
        "Sharada" => "𑆃",
        _ => "अ",
    }
}

/// Script selector groups and order (`ScriptSelector.svelte`).
pub const SCRIPT_CATEGORIES: &[(&str, &[&str])] = &[
    (
        "Modern Indian Scripts",
        &[
            "Devanagari",
            "Telugu",
            "Tamil",
            "Bengali",
            "Kannada",
            "Gujarati",
            "Malayalam",
            "Odia",
            "Gurumukhi",
            "Assamese",
            "Sinhala",
            "Tamil-Extended",
        ],
    ),
    ("Romanization Scripts", &["Normal", "Romanized"]),
    (
        "Ancient Scripts",
        &["Brahmi", "Sharada", "Granth", "Modi", "Siddham"],
    ),
];

fn parse_script(name: &str) -> Script {
    name.parse().unwrap_or(Script::Devanagari)
}

/// `CUSTOM_TRANS_OPTIONS` (+ anusvāra replacement for Telugu and Kannada).
fn custom_options(to: &str) -> CustomOptions {
    let mut options = CustomOptions::default();
    options.all_to_normal_remove_virAma_and_double_virAma = true;
    options.all_to_normal_replace_avagraha_with_a = true;
    options.all_to_normal_replace_pancham_varga_varna_with_n = true;
    options.all_to_sinhala_use_conjunct_enabling_halant = true;
    if matches!(to, "Telugu" | "Kannada") {
        options.brahmic_to_brahmic_replace_pancham_varga_varna_with_anusvAra = true;
    }
    options
}

/// `transliterate_custom`: lipilekhika with the project's custom options.
pub fn transliterate_custom<'a>(text: &'a str, from: &str, to: &str) -> Cow<'a, str> {
    lipilekhika::transliterate(
        text,
        parse_script(from),
        parse_script(to),
        Some(&custom_options(to)),
    )
}

/// Devanagari → viewing script for one string (unchanged for Devanagari).
pub fn for_display(text: &str, script_id: i32) -> String {
    if script_id == DEFAULT_SCRIPT_ID {
        return text.to_owned();
    }
    transliterate_custom(text, BASE_SCRIPT, display_script(script_id)).into_owned()
}

/// `maybe_transliterate_list`: `None` for Devanagari or empty input (no duplicate payload).
pub fn maybe_transliterate_list(texts: &[String], script_id: i32) -> Option<Vec<String>> {
    if script_id == DEFAULT_SCRIPT_ID || texts.is_empty() {
        return None;
    }
    Some(texts.iter().map(|t| for_display(t, script_id)).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_match_langs_json() {
        let json: serde_json::Value =
            serde_json::from_str(include_str!("../../app/src/state/lang_list/langs.json")).unwrap();
        let scripts = json["script_list"].as_object().unwrap();
        assert_eq!(scripts.len(), SCRIPTS.len());
        for ((name, id), (json_name, json_id)) in SCRIPTS.iter().zip(scripts) {
            assert_eq!(
                (*name, i64::from(*id)),
                (json_name.as_str(), json_id.as_i64().unwrap())
            );
        }
        let langs = json["lang_list"].as_object().unwrap();
        assert_eq!(langs.len(), LANGS.len());
        for ((name, id), (json_name, json_id)) in LANGS.iter().zip(langs) {
            assert_eq!(
                (*name, i64::from(*id)),
                (json_name.as_str(), json_id.as_i64().unwrap())
            );
        }
    }

    #[test]
    fn cookies_parse_like_the_svelte_site() {
        // cookies.test.ts
        assert_eq!(parse_lang_id_cookie(None), NONE_LANG_ID);
        assert_eq!(parse_lang_id_cookie(Some("   ")), NONE_LANG_ID);
        assert_eq!(parse_lang_id_cookie(Some("3")), 3);
        assert_eq!(parse_lang_id_cookie(Some("x")), NONE_LANG_ID);
        assert_eq!(parse_lang_id_cookie(Some("2.5")), NONE_LANG_ID);
        assert_eq!(parse_script_id_cookie(None), DEFAULT_SCRIPT_ID);
        assert_eq!(parse_script_id_cookie(Some("7")), 7);
        assert_eq!(parse_script_id_cookie(Some("abc")), DEFAULT_SCRIPT_ID);
    }

    #[test]
    fn every_selector_script_parses() {
        for (_, scripts) in SCRIPT_CATEGORIES {
            for script in *scripts {
                assert!(script_id(script).is_some(), "{script} missing from SCRIPTS");
                assert!(
                    script.parse::<Script>().is_ok(),
                    "{script} unknown to lipilekhika"
                );
            }
        }
    }

    #[test]
    fn transliterates_with_custom_options() {
        assert_eq!(for_display("राम", DEFAULT_SCRIPT_ID), "राम");
        assert_eq!(for_display("राम", 2), "రామ");
        assert_eq!(
            transliterate_custom("रामः", "Devanagari", "Normal"),
            "rAmaH"
        );
        assert!(maybe_transliterate_list(&["राम".into()], 1).is_none());
    }
}
