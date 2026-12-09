use crate::transcript::Provider;
use std::sync::Mutex;
#[cfg(target_os = "linux")]
use std::{collections::BTreeMap, path::PathBuf};
use zeroize::Zeroizing;

#[derive(Default)]
enum KeyState {
    #[default]
    Unread,
    Missing,
    Present(Zeroizing<String>),
}

impl KeyState {
    fn loaded(value: Option<String>) -> Self {
        value
            .map_or(Self::Missing, |value| Self::Present(Zeroizing::new(value)))
    }
}

#[derive(Default)]
struct Cache {
    openai: KeyState,
    soniox: KeyState,
}

impl Cache {
    fn slot(&mut self, provider: Provider) -> &mut KeyState {
        match provider {
            Provider::Openai => &mut self.openai,
            Provider::Soniox => &mut self.soniox,
        }
    }
}

/// Native, process-lifetime cache. Serializing vault access also prevents
/// concurrent requests from opening duplicate macOS Keychain permission dialogs.
#[derive(Default)]
pub struct Credentials {
    cache: Mutex<Cache>,
    #[cfg(target_os = "linux")]
    fallback_path: Option<PathBuf>,
}

impl Credentials {
    #[cfg(target_os = "linux")]
    pub fn with_fallback(path: PathBuf) -> Self {
        Self {
            cache: Mutex::new(Cache::default()),
            fallback_path: Some(path),
        }
    }

    #[cfg(not(target_os = "linux"))]
    pub fn with_fallback(_path: std::path::PathBuf) -> Self {
        Self::default()
    }

    pub fn get(&self, provider: Provider) -> Result<Option<String>, String> {
        self.get_with(provider, || match entry(provider) {
            Ok(entry) => match entry.get_password() {
                Ok(key) => Ok(Some(key)),
                Err(keyring::Error::NoEntry) => {
                    #[cfg(target_os = "linux")]
                    if let Some(key) = self.read_fallback(provider)? {
                        return Ok(Some(key));
                    }
                    Ok(None)
                }
                Err(_) => {
                    #[cfg(target_os = "linux")]
                    if self.fallback_path.is_some() {
                        return self.read_fallback(provider);
                    }
                    Err(format!("无法读取 {} API Key。", provider.label()))
                }
            },
            Err(error) => {
                #[cfg(target_os = "linux")]
                if self.fallback_path.is_some() {
                    return self.read_fallback(provider);
                }
                Err(error)
            }
        })
    }

    pub fn save(&self, provider: Provider, key: &str) -> Result<(), String> {
        self.update_with(provider, Some(key.to_owned()), || {
            let keyring_result = entry(provider).and_then(|entry| {
                entry.set_password(key).map_err(|_| {
                    format!("无法保存 {} API Key。", provider.label())
                })
            });
            match keyring_result {
                Ok(()) => Ok(()),
                Err(error) => {
                    #[cfg(target_os = "linux")]
                    if self.fallback_path.is_some() {
                        return self.write_fallback(provider, Some(key));
                    }
                    Err(error)
                }
            }
        })
    }

    pub fn delete(&self, provider: Provider) -> Result<(), String> {
        self.update_with(provider, None, || {
            let keyring_result = entry(provider).and_then(|entry| match entry
                .delete_credential()
            {
                Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
                Err(_) => {
                    Err(format!("无法删除 {} API Key。", provider.label()))
                }
            });
            #[cfg(target_os = "linux")]
            if self.fallback_path.is_some() {
                let fallback = self.write_fallback(provider, None);
                return match (keyring_result, fallback) {
                    (Ok(()), _) | (_, Ok(())) => Ok(()),
                    (Err(error), Err(_)) => Err(error),
                };
            }
            keyring_result
        })
    }

    fn get_with(
        &self,
        provider: Provider,
        load: impl FnOnce() -> Result<Option<String>, String>,
    ) -> Result<Option<String>, String> {
        let mut cache = self.cache.lock().map_err(|_| "无法读取密钥缓存。")?;
        let slot = cache.slot(provider);
        match slot {
            KeyState::Present(value) => Ok(Some(value.to_string())),
            KeyState::Missing => Ok(None),
            KeyState::Unread => {
                // Authorization failures remain unread so an explicit retry can succeed.
                let loaded = load()?;
                *slot = KeyState::loaded(loaded.clone());
                Ok(loaded)
            }
        }
    }

    fn update_with(
        &self,
        provider: Provider,
        value: Option<String>,
        persist: impl FnOnce() -> Result<(), String>,
    ) -> Result<(), String> {
        let mut cache = self.cache.lock().map_err(|_| "无法读取密钥缓存。")?;
        persist()?;
        // Replacing a cached secret zeroes its old allocation. A failed vault
        // write leaves the existing cache intact, matching the persisted value.
        *cache.slot(provider) = KeyState::loaded(value);
        Ok(())
    }

    #[cfg(target_os = "linux")]
    fn read_fallback(
        &self,
        provider: Provider,
    ) -> Result<Option<String>, String> {
        let Some(path) = &self.fallback_path else {
            return Ok(None);
        };
        let map = read_fallback_map(path)?;
        Ok(map.get(account_name(provider)).cloned())
    }

    #[cfg(target_os = "linux")]
    fn write_fallback(
        &self,
        provider: Provider,
        value: Option<&str>,
    ) -> Result<(), String> {
        use std::io::Write;
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};

        let Some(path) = &self.fallback_path else {
            return Err("无法访问本地密钥文件。".into());
        };
        let mut map = read_fallback_map(path)?;
        match value {
            Some(key) => {
                map.insert(account_name(provider).to_owned(), key.to_owned());
            }
            None => {
                map.remove(account_name(provider));
            }
        }
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|_| "无法创建本地密钥目录。")?;
        }
        let encoded =
            serde_json::to_vec(&map).map_err(|_| "无法序列化本地密钥数据。")?;
        let tmp = path.with_extension("json.tmp");
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&tmp)
            .map_err(|_| "无法写入本地密钥文件。")?;
        file.write_all(&encoded)
            .map_err(|_| "无法写入本地密钥文件。")?;
        file.sync_all().map_err(|_| "无法写入本地密钥文件。")?;
        std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600))
            .map_err(|_| "无法设置本地密钥文件权限。")?;
        std::fs::rename(&tmp, path).map_err(|_| "无法保存本地密钥文件。")?;
        Ok(())
    }
}

#[cfg(target_os = "linux")]
fn read_fallback_map(
    path: &std::path::Path,
) -> Result<BTreeMap<String, String>, String> {
    match std::fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map_err(|_| "本地密钥文件格式无效。".into()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            Ok(BTreeMap::new())
        }
        Err(_) => Err("无法读取本地密钥文件。".into()),
    }
}

fn account_name(provider: Provider) -> &'static str {
    match provider {
        Provider::Openai => "openai",
        Provider::Soniox => "soniox",
    }
}

fn entry(provider: Provider) -> Result<keyring::Entry, String> {
    keyring::Entry::new("com.chenmiaoi.livecap", account_name(provider))
        .map_err(|_| "无法访问系统安全凭据存储。".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn concurrent_reads_prompt_the_vault_only_once_per_provider() {
        let credentials = Credentials::default();
        let reads = AtomicUsize::new(0);
        std::thread::scope(|scope| {
            for _ in 0..8 {
                scope.spawn(|| {
                    let value = credentials
                        .get_with(Provider::Openai, || {
                            reads.fetch_add(1, Ordering::Relaxed);
                            std::thread::sleep(
                                std::time::Duration::from_millis(5),
                            );
                            Ok(Some("test-value".into()))
                        })
                        .unwrap();
                    assert_eq!(value.as_deref(), Some("test-value"));
                });
            }
        });
        assert_eq!(reads.load(Ordering::Relaxed), 1);
        assert!(
            credentials
                .get_with(Provider::Soniox, || Ok(None))
                .unwrap()
                .is_none()
        );
        assert!(
            credentials
                .get_with(Provider::Soniox, || panic!(
                    "missing entry is cached too"
                ))
                .unwrap()
                .is_none()
        );
    }

    #[test]
    fn access_denial_can_be_retried_without_restarting_the_app() {
        let credentials = Credentials::default();
        assert!(
            credentials
                .get_with(Provider::Openai, || Err("denied".into()))
                .is_err()
        );
        assert_eq!(
            credentials
                .get_with(Provider::Openai, || Ok(Some("test-value".into())))
                .unwrap()
                .as_deref(),
            Some("test-value")
        );
    }

    #[test]
    fn save_delete_and_failed_write_keep_cache_consistent_with_vault() {
        let credentials = Credentials::default();
        credentials
            .update_with(
                Provider::Openai,
                Some("old-test-value".into()),
                || Ok(()),
            )
            .unwrap();
        assert!(
            credentials
                .update_with(
                    Provider::Openai,
                    Some("failed-test-value".into()),
                    || Err("write failed".into())
                )
                .is_err()
        );
        assert_eq!(
            credentials
                .get_with(Provider::Openai, || panic!("must use cache"))
                .unwrap()
                .as_deref(),
            Some("old-test-value")
        );
        credentials
            .update_with(
                Provider::Openai,
                Some("new-test-value".into()),
                || Ok(()),
            )
            .unwrap();
        assert_eq!(
            credentials
                .get_with(Provider::Openai, || panic!("must use new cache"))
                .unwrap()
                .as_deref(),
            Some("new-test-value")
        );
        assert!(
            credentials
                .update_with(Provider::Openai, None, || Err(
                    "delete failed".into()
                ))
                .is_err()
        );
        assert!(
            credentials
                .get_with(Provider::Openai, || panic!(
                    "failed delete must preserve cache"
                ))
                .unwrap()
                .is_some()
        );
        credentials
            .update_with(Provider::Openai, None, || Ok(()))
            .unwrap();
        assert!(
            credentials
                .get_with(Provider::Openai, || panic!(
                    "deleted entry must stay missing"
                ))
                .unwrap()
                .is_none()
        );
        let fresh_process = Credentials::default();
        assert!(
            fresh_process
                .get_with(Provider::Openai, || Ok(None))
                .unwrap()
                .is_none()
        );
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn linux_fallback_persists_keys_with_owner_only_permissions() {
        use std::os::unix::fs::PermissionsExt;

        let dir = std::env::temp_dir()
            .join(format!("livecap-cred-test-{}", uuid::Uuid::new_v4()));
        let path = dir.join("credentials.json");
        let creds = Credentials::with_fallback(path.clone());

        assert!(creds.read_fallback(Provider::Openai).unwrap().is_none());
        creds
            .write_fallback(Provider::Openai, Some("sk-test-123"))
            .unwrap();
        assert_eq!(
            creds.read_fallback(Provider::Openai).unwrap().as_deref(),
            Some("sk-test-123")
        );
        let mode = std::fs::metadata(&path).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);

        creds.write_fallback(Provider::Openai, None).unwrap();
        assert!(creds.read_fallback(Provider::Openai).unwrap().is_none());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
