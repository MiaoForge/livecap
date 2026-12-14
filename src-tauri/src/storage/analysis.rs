use super::{STORAGE_ERROR, Storage};
use rusqlite::{Connection, params};
use std::{
    fs::File,
    path::{Path, PathBuf},
};

// The OS releases the exclusive lock even after a crash. A second instance
// must not mark an active request as interrupted or submit it twice.
pub struct AnalysisLock {
    _file: File,
    path: PathBuf,
}

impl AnalysisLock {
    fn acquire(directory: &Path, id: i64) -> Result<Option<Self>, String> {
        let path = directory.join(format!("analysis-{id}.lock"));
        let file = File::options()
            .write(true)
            .create(true)
            .truncate(false)
            .open(&path)
            .map_err(|_| STORAGE_ERROR)?;
        match file.try_lock() {
            Ok(()) => Ok(Some(Self { _file: file, path })),
            Err(std::fs::TryLockError::WouldBlock) => Ok(None),
            Err(_) => Err(STORAGE_ERROR.into()),
        }
    }
}

impl Drop for AnalysisLock {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

pub(super) fn set_state(
    db: &Connection,
    id: i64,
    state: &str,
) -> Result<(), String> {
    let changed = db
        .execute(
            "INSERT OR REPLACE INTO record_analysis (record_id,state)
         SELECT ?1,?2 WHERE EXISTS (SELECT 1 FROM records WHERE id=?1)
         OR EXISTS (SELECT 1 FROM transcripts WHERE id=-?1)",
            params![id, state],
        )
        .map_err(|_| STORAGE_ERROR)?;
    if changed == 0 {
        return Err("记录不存在。".into());
    }
    Ok(())
}

impl Storage {
    pub fn begin_analysis(
        &self,
        directory: &Path,
        id: i64,
    ) -> Result<AnalysisLock, String> {
        let lock = AnalysisLock::acquire(directory, id)?
            .ok_or("这条记录正在整理，请稍候。")?;
        set_state(&*self.connection()?, id, "running")?;
        Ok(lock)
    }

    pub fn fail_analysis(&self, id: i64) -> Result<(), String> {
        self.connection()?
            .execute(
                "UPDATE record_analysis SET state='failed'
             WHERE record_id=?1 AND state='running'",
                [id],
            )
            .map_err(|_| STORAGE_ERROR)?;
        Ok(())
    }

    pub(super) fn recover_analysis(
        &self,
        directory: &Path,
    ) -> Result<(), String> {
        let ids: Vec<i64> = self
            .connection()?
            .prepare(
                "SELECT record_id FROM record_analysis WHERE state='running'",
            )
            .and_then(|mut stmt| stmt.query_map([], |r| r.get(0))?.collect())
            .map_err(|_| STORAGE_ERROR)?;
        for id in ids {
            if let Some(_lock) = AnalysisLock::acquire(directory, id)? {
                self.connection()?
                    .execute(
                        "UPDATE record_analysis SET state='interrupted'
                     WHERE record_id=?1 AND state='running'",
                        [id],
                    )
                    .map_err(|_| STORAGE_ERROR)?;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restart_distinguishes_running_interrupted_and_failed_jobs() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("db");
        let first = Storage::open(&path).unwrap();
        let id = -first.save_transcript("sample").unwrap();
        let lock = first.begin_analysis(&dir, id).unwrap();
        let second = Storage::open(&path).unwrap();
        assert!(second.begin_analysis(&dir, id).is_err());
        let state = || {
            second
                .list_records()
                .unwrap()
                .remove(0)
                .analysis_state
                .unwrap()
        };
        second.recover_meetings(&dir);
        assert_eq!(state(), "running");
        drop((lock, first));
        second.recover_meetings(&dir);
        assert_eq!(state(), "interrupted");
        let retry = second.begin_analysis(&dir, id).unwrap();
        second.fail_analysis(id).unwrap();
        drop(retry);
        assert_eq!(state(), "failed");
        drop(second);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
