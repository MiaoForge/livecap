use super::{STORAGE_ERROR, Storage};
use crate::openai_responses::TextModel;
use crate::{language::Language, records::SessionMode, transcript::Provider};
use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub terms: Vec<String>,
    pub model: String,
    pub translation_model: TextModel,
    pub analysis_model: TextModel,
    pub knowledge_model: TextModel,
    pub provider: Provider,
    pub font_size: u32,
    pub always_on_top: bool,
    pub target_language: Language,
    pub meeting_microphone: bool,
    pub caption_mode: CaptionMode,
    pub translation_first: bool,
    pub caption_theme: CaptionTheme,
    pub caption_opacity: f64,
    pub onboarding_complete: bool,
    pub auto_learn_meeting_terms: bool,
    pub auto_analyze_meeting: bool,
    pub auto_generate_meeting_notes: bool,
    pub live_meeting_summary: bool,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum CaptionMode {
    #[default]
    Both,
    Translation,
    Original,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum CaptionTheme {
    #[default]
    Dark,
    Light,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            terms: Vec::new(),
            model: "stt-rt-v6".into(),
            translation_model: TextModel::default(),
            analysis_model: TextModel::default(),
            knowledge_model: TextModel::default(),
            provider: Provider::default(),
            font_size: 24,
            always_on_top: true,
            target_language: Language::Zh,
            meeting_microphone: true,
            caption_mode: CaptionMode::Both,
            translation_first: true,
            caption_theme: CaptionTheme::Dark,
            caption_opacity: 0.9,
            onboarding_complete: false,
            auto_learn_meeting_terms: false,
            auto_analyze_meeting: true,
            auto_generate_meeting_notes: true,
            live_meeting_summary: true,
        }
    }
}

impl Settings {
    pub fn captures_microphone(&self, mode: SessionMode) -> bool {
        mode == SessionMode::Meeting && self.meeting_microphone
    }
}

impl Storage {
    pub fn load_settings(&self) -> Result<Settings, String> {
        let data: Option<String> = self
            .connection()?
            .query_row("SELECT data FROM settings WHERE id = 1", [], |row| {
                row.get(0)
            })
            .optional()
            .map_err(|_| STORAGE_ERROR)?;
        match data {
            Some(data) => {
                serde_json::from_str(&data).map_err(|_| STORAGE_ERROR.into())
            }
            None => Ok(Settings::default()),
        }
    }

    pub fn save_settings(&self, mut settings: Settings) -> Result<(), String> {
        if !(0.6..=1.0).contains(&settings.caption_opacity) {
            return Err("字幕不透明度需在 60% 到 100% 之间。".into());
        }
        settings.model = settings.model.trim().into();
        if settings.model.is_empty() || settings.model.chars().count() > 100 {
            return Err("模型名称需在 1 到 100 字符之间。".into());
        }
        if !(18..=36).contains(&settings.font_size) {
            return Err("字号需在 18 到 36 之间。".into());
        }
        if settings.terms.len() > 100
            || settings
                .terms
                .iter()
                .any(|term| term.trim().chars().count() > 100)
        {
            return Err("最多可保存 100 个术语，每个术语最多 100 字符。".into());
        }
        let mut seen = HashSet::new();
        settings.terms = settings
            .terms
            .into_iter()
            .map(|term| term.trim().to_owned())
            .filter(|term| !term.is_empty() && seen.insert(term.clone()))
            .collect();
        if settings.provider == Provider::Openai
            && settings
                .terms
                .iter()
                .any(|term| !crate::openai::valid_keyword(term))
        {
            return Err("OpenAI 术语不能包含尖括号或换行。".into());
        }
        let data =
            serde_json::to_string(&settings).map_err(|_| STORAGE_ERROR)?;
        self.connection()?
            .execute(
                "INSERT INTO settings (id, data) VALUES (1, ?1)
                 ON CONFLICT(id) DO UPDATE SET data = excluded.data",
                [data],
            )
            .map_err(|_| STORAGE_ERROR)?;
        Ok(())
    }
}
