use super::{STORAGE_ERROR, Storage, json_column};
use crate::knowledge::{KnowledgeCache, KnowledgeLibrary, KnowledgeUsage};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeUsageEntry {
    pub id: i64,
    pub domain: String,
    pub created_at: String,
    pub usage: KnowledgeUsage,
}

impl Storage {
    pub fn load_knowledge(&self) -> Result<Option<KnowledgeCache>, String> {
        let connection = self.connection()?;
        read_latest_knowledge(&connection)
    }

    pub fn list_knowledge_libraries(
        &self,
    ) -> Result<Vec<KnowledgeLibrary>, String> {
        let connection = self.connection()?;
        read_knowledge_libraries(&connection)
    }

    pub fn active_knowledge(
        &self,
        topic: &str,
    ) -> Result<Option<KnowledgeCache>, String> {
        Ok(crate::knowledge::combine_libraries(
            self.list_knowledge_libraries()?,
            topic,
        ))
    }

    pub fn edit_knowledge_library(
        &self,
        id: &str,
        enabled: bool,
    ) -> Result<KnowledgeCache, String> {
        self.modify_library(id, |cache| {
            cache.enabled = enabled && !cache.entries.is_empty();
            Ok(())
        })
    }

    pub fn revise_term(
        &self,
        id: &str,
        term: &str,
        translation: &str,
        aliases: Vec<String>,
    ) -> Result<KnowledgeCache, String> {
        let translation = translation.trim();
        if translation.is_empty()
            || translation.chars().count() > 100
            || translation.chars().any(char::is_control)
        {
            return Err("字幕译法须为 1 至 100 个字符的单行文字。".into());
        }
        let mut seen = std::collections::HashSet::from([term.to_lowercase()]);
        if aliases.len() > 8
            || aliases.iter().any(|alias| {
                !crate::knowledge::valid_spoken_term(alias)
                    || !seen.insert(alias.trim().to_lowercase())
            })
        {
            return Err("最多填写 8 个不同的口语别名，不能与主词重复。".into());
        }
        self.modify_library(id, |cache| {
            let entry = cache
                .entries
                .iter_mut()
                .find(|e| e.term == term)
                .ok_or("词条已不存在，请刷新知识库。")?;
            entry.translation = translation.into();
            entry.aliases =
                aliases.into_iter().map(|s| s.trim().into()).collect();
            Ok(())
        })
    }

    fn modify_library(
        &self,
        id: &str,
        edit: impl FnOnce(&mut KnowledgeCache) -> Result<(), String>,
    ) -> Result<KnowledgeCache, String> {
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction().map_err(|_| STORAGE_ERROR)?;
        let data: String = transaction
            .query_row(
                "SELECT data FROM knowledge_libraries WHERE id = ?1",
                [id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|_| STORAGE_ERROR)?
            .ok_or("知识领域不存在。")?;
        let mut cache = decode_knowledge(&data)?;
        edit(&mut cache)?;
        let encoded =
            serde_json::to_string(&cache).map_err(|_| STORAGE_ERROR)?;
        transaction
            .execute(
                "UPDATE knowledge_libraries SET data = ?2 WHERE id = ?1",
                params![id, encoded],
            )
            .map_err(|_| STORAGE_ERROR)?;
        transaction.commit().map_err(|_| STORAGE_ERROR)?;
        Ok(cache)
    }

    pub fn list_knowledge_usage(
        &self,
    ) -> Result<Vec<KnowledgeUsageEntry>, String> {
        let connection = self.connection()?;
        let mut query = connection
            .prepare(
                "SELECT id, domain, created_at, usage
                 FROM knowledge_usage
                 ORDER BY created_at DESC, id DESC",
            )
            .map_err(|_| STORAGE_ERROR)?;
        query
            .query_map([], |row| {
                Ok(KnowledgeUsageEntry {
                    id: row.get(0)?,
                    domain: row.get(1)?,
                    created_at: row.get(2)?,
                    usage: json_column(row, 3)?
                        .ok_or(rusqlite::Error::InvalidQuery)?,
                })
            })
            .map_err(|_| STORAGE_ERROR)?
            .collect::<rusqlite::Result<_>>()
            .map_err(|_| STORAGE_ERROR.into())
    }

    pub fn replace_knowledge(
        &self,
        mut cache: KnowledgeCache,
    ) -> Result<KnowledgeCache, String> {
        cache.retain_spoken_terms();
        cache.validate_generated()?;
        let usage =
            serde_json::to_string(&cache.usage).map_err(|_| STORAGE_ERROR)?;
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction().map_err(|_| STORAGE_ERROR)?;
        if let Some(previous) = read_knowledge_libraries(&transaction)?
            .into_iter()
            .map(|library| library.cache)
            .find(|previous| {
                previous.domain == cache.domain && previous.focus == cache.focus
            })
        {
            let learned = previous
                .entries
                .into_iter()
                .filter(|entry| {
                    entry.coverage_area
                        == crate::knowledge_generate::MEETING_AREA
                })
                .collect();
            cache.merge_meeting_entries(previous.sources, learned);
        }
        cache.updated_at = transaction
            .query_row(
                "SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
                [],
                |row| row.get(0),
            )
            .map_err(|_| STORAGE_ERROR)?;
        cache.enabled = true;
        upsert_knowledge_library(&transaction, &cache)?;
        transaction
            .execute(
                "INSERT INTO knowledge_usage (domain, created_at, usage) VALUES (?1, ?2, ?3)",
                params![cache.domain, cache.updated_at, usage],
            )
            .map_err(|_| STORAGE_ERROR)?;
        transaction.commit().map_err(|_| STORAGE_ERROR)?;
        Ok(cache)
    }

    pub fn append_meeting_knowledge(
        &self,
        mut incoming: KnowledgeCache,
    ) -> Result<usize, String> {
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction().map_err(|_| STORAGE_ERROR)?;
        let now: String = transaction
            .query_row(
                "SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
                [],
                |row| row.get(0),
            )
            .map_err(|_| STORAGE_ERROR)?;
        incoming.retain_spoken_terms();
        let usage = serde_json::to_string(&incoming.usage)
            .map_err(|_| STORAGE_ERROR)?;
        let mut added = incoming.entries.len();
        if added != 0 {
            if let Some(mut cache) = read_latest_knowledge(&transaction)? {
                added = cache
                    .merge_meeting_entries(incoming.sources, incoming.entries);
                if added != 0 {
                    cache.updated_at = now.clone();
                    cache.validate_generated()?;
                    upsert_knowledge_library(&transaction, &cache)?;
                }
            } else {
                incoming.updated_at = now.clone();
                incoming.validate_generated()?;
                upsert_knowledge_library(&transaction, &incoming)?;
            }
        }
        transaction
            .execute(
                "INSERT INTO knowledge_usage (domain, created_at, usage) VALUES (?1, ?2, ?3)",
                params![crate::knowledge_generate::MEETING_AREA, now, usage],
            )
            .map_err(|_| STORAGE_ERROR)?;
        transaction.commit().map_err(|_| STORAGE_ERROR)?;
        Ok(added)
    }

    pub fn edit_knowledge(
        &self,
        edit: impl FnOnce(&mut KnowledgeCache),
    ) -> Result<KnowledgeCache, String> {
        let connection = self.connection()?;
        let mut cache =
            read_latest_knowledge(&connection)?.ok_or("暂无知识缓存。")?;
        edit(&mut cache);
        upsert_knowledge_library(&connection, &cache)?;
        Ok(cache)
    }

    pub fn clear_knowledge(&self) -> Result<(), String> {
        self.connection()?
            .execute_batch(
                "DELETE FROM knowledge_cache WHERE id = 1; DELETE FROM knowledge_libraries;",
            )
            .map_err(|_| STORAGE_ERROR)?;
        Ok(())
    }
}

fn decode_knowledge(data: &str) -> Result<KnowledgeCache, String> {
    let mut cache: KnowledgeCache =
        serde_json::from_str(data).map_err(|_| STORAGE_ERROR)?;
    cache.retain_spoken_terms();
    Ok(cache)
}

fn read_latest_knowledge(
    connection: &Connection,
) -> Result<Option<KnowledgeCache>, String> {
    let data: Option<String> = connection
        .query_row(
            "SELECT data FROM knowledge_libraries
             ORDER BY json_extract(data, '$.updatedAt') DESC, id
             LIMIT 1",
            [],
            |row| row.get(0),
        )
        .optional()
        .map_err(|_| STORAGE_ERROR)?;
    data.map(|data| decode_knowledge(&data)).transpose()
}

fn read_knowledge_libraries(
    connection: &Connection,
) -> Result<Vec<KnowledgeLibrary>, String> {
    let mut query = connection
        .prepare(
            "SELECT id, data FROM knowledge_libraries
             ORDER BY json_extract(data, '$.updatedAt') DESC, id",
        )
        .map_err(|_| STORAGE_ERROR)?;
    let rows = query
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|_| STORAGE_ERROR)?;
    rows.map(|row| {
        let (id, data) = row.map_err(|_| STORAGE_ERROR)?;
        Ok(KnowledgeLibrary {
            id,
            cache: decode_knowledge(&data)?,
        })
    })
    .collect()
}

pub(super) fn upsert_knowledge_library(
    connection: &Connection,
    cache: &KnowledgeCache,
) -> Result<(), String> {
    let data = serde_json::to_string(cache).map_err(|_| STORAGE_ERROR)?;
    connection
        .execute(
            "INSERT INTO knowledge_libraries (id, domain, focus, data) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(domain, focus) DO UPDATE SET data = excluded.data",
            params![
                uuid::Uuid::new_v4().to_string(),
                cache.domain,
                cache.focus,
                data
            ],
        )
        .map_err(|_| STORAGE_ERROR)?;
    Ok(())
}
