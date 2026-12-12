import { useEffect, useState } from "react";
import { api, desktop } from "../../api/client";
import type {
  KnowledgeUsageEntry,
  RecordSummary,
  UsageEntry,
} from "../../api/client";
import { resourceRefresh } from "../../domain/resourceRefresh";

function useResource<T>(active: boolean, load: () => Promise<T>) {
  const [data, setData] = useState<T>();
  const [failed, setFailed] = useState(false);
  const [refresh] = useState(() =>
    resourceRefresh(load, (result) => {
      setFailed(result.status === "rejected");
      if (result.status === "fulfilled") setData(result.value);
    }),
  );
  useEffect(() => {
    refresh.setActive(active);
    return () => refresh.setActive(false);
  }, [active, refresh]);
  return { data, setData, failed, invalidate: refresh.invalidate };
}

const loadRecords = () => api<RecordSummary[]>("list_records");
async function loadUsage() {
  const [sessions, knowledge] = await Promise.all([
    api<UsageEntry[]>("list_usage"),
    api<KnowledgeUsageEntry[]>("list_knowledge_usage"),
  ]);
  return { sessions, knowledge };
}

export function useWorkspaceData(showUsage: boolean) {
  const archive = useResource(desktop, loadRecords);
  const usage = useResource(desktop && showUsage, loadUsage);
  function removeRecord(id: number) {
    archive.setData((current) => current?.filter((item) => item.id !== id));
    archive.invalidate();
    // Deleted meetings remain in usage history without a record link.
    usage.invalidate();
  }
  return { archive, usage, removeRecord };
}
