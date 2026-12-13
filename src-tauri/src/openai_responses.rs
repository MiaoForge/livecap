use reqwest::{
    Client,
    header::{AUTHORIZATION, HeaderValue},
};
use serde_json::Value;
use std::{sync::OnceLock, time::Duration};

pub const ENDPOINT: &str = "https://api.openai.com/v1/responses";

#[derive(
    Clone,
    Copy,
    Debug,
    Default,
    serde::Deserialize,
    serde::Serialize,
    PartialEq,
    Eq,
)]
pub enum TextModel {
    #[default]
    #[serde(rename = "gpt-6-luna")]
    Luna,
    #[serde(rename = "gpt-6.1-terra")]
    Terra,
    #[serde(rename = "gpt-6.2-sol")]
    Sol,
    #[serde(rename = "gpt-6.3-astra")]
    Astra,
}

#[derive(Clone, Copy)]
pub struct Target<'a> {
    pub endpoint: &'a str,
    pub model: TextModel,
}

impl TextModel {
    pub fn target(self) -> Target<'static> {
        self.at(ENDPOINT)
    }

    pub fn at(self, endpoint: &str) -> Target<'_> {
        Target {
            endpoint,
            model: self,
        }
    }

    pub fn fast_effort(self) -> &'static str {
        match self {
            Self::Sol | Self::Astra => "low",
            Self::Luna | Self::Terra => "none",
        }
    }
}

// Trigger before the context window fills. This is not an output limit.
pub fn context_management() -> Value {
    serde_json::json!([{"type":"compaction", "compact_threshold":200_000}])
}

pub fn latest_compaction(body: &Value) -> Option<String> {
    body["output"]
        .as_array()?
        .iter()
        .rev()
        .find(|item| item["type"] == "compaction")?["encrypted_content"]
        .as_str()
        .filter(|text| !text.is_empty())
        .map(str::to_owned)
}

pub struct HttpErrors {
    pub network: &'static str,
    pub unauthorized: &'static str,
    pub rate_limited: &'static str,
    pub other: &'static str,
}

pub fn build_client(timeout: Duration) -> Result<Client, &'static str> {
    Client::builder()
        .timeout(timeout)
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .build()
        .map_err(|_| "无法初始化 HTTP 客户端。")
}

pub fn shared_client() -> Result<&'static Client, &'static str> {
    static CLIENT: OnceLock<Result<Client, &'static str>> = OnceLock::new();
    CLIENT
        .get_or_init(|| build_client(Duration::from_secs(45)))
        .as_ref()
        .map_err(|&error| error)
}

pub async fn post_json(
    client: &Client,
    endpoint: &str,
    auth: &HeaderValue,
    payload: &Value,
    max_bytes: usize,
    errors: &HttpErrors,
) -> Result<(Value, Option<String>), String> {
    let mut response = client
        .post(endpoint)
        .header(AUTHORIZATION, auth.clone())
        .json(payload)
        .send()
        .await
        .map_err(|_| errors.network.to_string())?;
    let http_error = match response.status().as_u16() {
        200 => None,
        401 | 403 => Some(errors.unauthorized.to_string()),
        429 => Some(errors.rate_limited.to_string()),
        _ => Some(errors.other.to_string()),
    };
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| errors.network.to_string())?
    {
        if body.len() + chunk.len() > max_bytes {
            return Err(errors.other.to_string());
        }
        body.extend_from_slice(&chunk);
    }
    let parsed = match serde_json::from_slice(&body) {
        Ok(value) => value,
        Err(_) if http_error.is_some() => Value::Null,
        Err(_) => return Err(errors.other.to_string()),
    };
    Ok((parsed, http_error))
}

pub fn output_text(body: &Value) -> Result<String, &'static str> {
    if body["status"] != "completed" {
        return Err("响应未完成。");
    }
    let mut text = String::new();
    for item in body["output"].as_array().ok_or("响应格式无效。")? {
        if item["type"] != "message" || item["role"] != "assistant" {
            continue;
        }
        for part in item["content"].as_array().ok_or("响应格式无效。")? {
            if part["type"] == "output_text" {
                text.push_str(part["text"].as_str().ok_or("响应格式无效。")?);
            }
        }
    }
    Ok(text)
}
