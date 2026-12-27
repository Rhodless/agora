//! Reasoning levels as documented by each vendor, for the APIs that do not list them. Weakest first.

use agora_types::Vendor;

type Levels = &'static [&'static str];
/// The levels of a model, and the one it uses when none is asked for.
pub(super) type Known = (Levels, Option<&'static str>);

const NONE: Known = (&[], None);

/// Every level a vendor knows, for a model id typed by hand.
pub(super) fn known(vendor: Vendor) -> Levels {
    match vendor {
        Vendor::Anthropic | Vendor::Openai => &["low", "medium", "high", "xhigh", "max"],
        Vendor::Google => &["minimal", "low", "medium", "high", "xhigh"],
        Vendor::Meta | Vendor::Openrouter => &["minimal", "low", "medium", "high", "xhigh", "max"],
        Vendor::Xai => &["low", "medium", "high", "xhigh"],
        Vendor::Mistral => &["none", "low", "medium", "high", "max"],
        Vendor::Custom => &["low", "medium", "high"],
    }
}

/// The API lists the levels but not the default.
/// <https://platform.claude.com/docs/en/build-with-claude/effort>
pub(super) fn anthropic_default(id: &str) -> &'static str {
    const MEDIUM: &[&str] = &["claude-opus-5-6", "claude-opus-5-5", "claude-sonnet-5-6", "claude-haiku-5-5"];
    if MEDIUM.iter().any(|model| id.starts_with(model)) { "medium" } else { "high" }
}

/// `none` is left out: a model that does not think has no place in a debate, and most refuse it.
/// <https://developers.openai.com/api/docs/guides/reasoning>
pub(super) fn openai(id: &str) -> Known {
    let version = gpt_version(id);
    match version {
        Some(v) if v >= (5, 6) => (&["low", "medium", "high", "xhigh", "max"], Some("medium")),
        Some(v) if v >= (5, 2) => (&["low", "medium", "high", "xhigh"], (v == (5, 5)).then_some("medium")),
        Some(v) if v >= (5, 0) => (&["low", "medium", "high"], None),
        None if id.starts_with("gpt-oss") || id.starts_with(['o']) => (&["low", "medium", "high"], Some("medium")),
        _ => NONE,
    }
}

/// `gpt-6.2-sol` is (6, 2).
pub(super) fn gpt_version(id: &str) -> Option<(u32, u32)> {
    let number = id.strip_prefix("gpt-")?.split('-').next()?;
    let (major, minor) = number.split_once('.').unwrap_or((number, "0"));
    Some((major.parse().ok()?, minor.parse().ok()?))
}

/// The first matching line wins. <https://ai.google.dev/gemini-api/docs/thinking>
pub(super) fn google(id: &str) -> Known {
    const MODELS: &[(&str, Known)] = &[
        ("gemini-helium", (&["minimal", "low", "medium", "high", "xhigh"], Some("high"))),
        ("gemini-4-neon", (&["low", "medium", "high", "xhigh"], Some("high"))),
        ("gemini-4-hydrogen", (&["low", "medium", "high", "xhigh"], Some("high"))),
        ("gemini-4-carbon", (&["low", "medium", "high"], Some("medium"))),
        ("gemini-3.8-flash", (&["low", "medium", "high"], Some("medium"))),
        ("gemini-3.6-flash", (&["minimal", "low", "medium", "high"], Some("medium"))),
        ("gemini-3.5-flash-lite", (&["minimal", "low", "medium", "high"], Some("minimal"))),
        ("gemini-3.1-flash-lite", (&["minimal", "low", "medium", "high"], Some("minimal"))),
        ("gemini-3.1-pro", (&["low", "medium", "high"], Some("high"))),
        ("gemini-3-pro", (&["low", "high"], Some("high"))),
        ("gemini-3-flash", (&["minimal", "low", "medium", "high"], Some("high"))),
        // Earlier models take a number of tokens and refuse a level.
        ("gemini-2", NONE),
        ("gemini-1", NONE),
        ("gemini-", (&["low", "medium", "high"], None)),
    ];
    MODELS.iter().find(|(prefix, _)| id.starts_with(prefix)).map_or(NONE, |(_, known)| *known)
}

/// <https://dev.meta.ai/docs/reasoning>
pub(super) fn meta(id: &str) -> Known {
    match id {
        _ if id.starts_with("muse-spark-1.3") => (&["minimal", "low", "medium", "high", "xhigh", "max"], Some("high")),
        _ if id.starts_with("muse-spark") => (&["minimal", "low", "medium", "high", "xhigh"], Some("high")),
        _ if id.starts_with("muse-") => (&["minimal", "low", "medium", "high", "xhigh", "max"], Some("max")),
        _ => NONE,
    }
}

/// For the models the API says can reason. <https://docs.mistral.ai/inference/conversations/reasoning>
pub(super) fn mistral(id: &str) -> Known {
    match id {
        _ if id.starts_with("mistral-large") => (&["low", "medium", "high"], Some("high")),
        _ if id.starts_with("zai-glm") => (&["low", "high", "max"], None),
        _ => (&["none", "high"], None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn levels_follow_the_version_not_the_name() {
        assert_eq!(gpt_version("gpt-6.2-sol"), Some((6, 2)));
        assert_eq!(gpt_version("gpt-5"), Some((5, 0)));
        assert_eq!(gpt_version("gpt-oss-120b"), None);
        assert_eq!(openai("gpt-7-nova").0.last(), Some(&"max"));
        assert_eq!(openai("gpt-5.4-mini").0.last(), Some(&"xhigh"));
        assert_eq!(openai("gpt-5-mini").0.last(), Some(&"high"));
        assert_eq!(openai("o3").0.last(), Some(&"high"));
        assert_eq!(openai("gpt-4.1"), NONE);
        assert_eq!(openai("chat-latest"), NONE);
    }

    #[test]
    fn older_gemini_models_take_no_level() {
        assert_eq!(google("gemini-2.5-pro"), NONE);
        assert_eq!(google("gemma-4"), NONE);
        assert_eq!(google("gemini-3.5-flash-lite").1, Some("minimal"));
        assert_eq!(google("gemini-9-next").0, ["low", "medium", "high"]);
    }

    #[test]
    fn every_default_is_one_of_the_levels() {
        for (levels, default) in
            [openai("gpt-6.3-astra"), google("gemini-helium"), meta("muse-wonder-1.0"), mistral("mistral-large-4-0")]
        {
            assert!(levels.contains(&default.unwrap()));
        }
    }
}
