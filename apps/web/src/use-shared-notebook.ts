import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { blankNotebook } from "../../../packages/contracts/src/trip-notebook.ts";
import type { Notebook, Workspace } from "../../../packages/contracts/src/trip-notebook.ts";
import type { Trip } from "../../../packages/contracts/src/trips.ts";
import { mergeNotebook } from "./workspace-data.ts";
import { WorkspaceRequestError } from "./workspace-client.ts";
import type { WorkspaceClient } from "./workspace-client.ts";

export function useSharedNotebook(trip?: Trip, client?: WorkspaceClient) {
  const tripId = trip?.id;
  const blank = useMemo(() => trip && blankNotebook(trip), [trip]);
  const [state, setState] = useState<{ tripId: string; workspace: Workspace }>();
  const [issue, setIssue] = useState<{ tripId: string; message: string; status?: number }>();
  const [saving, setSaving] = useState(0);
  const rejected = useRef<{ tripId: string; data: Notebook }>(undefined);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const activeId = useRef(tripId);
  activeId.current = tripId;

  const apply = useCallback((id: string, workspace: Workspace) => {
    if (activeId.current !== id) return;
    setState(current => current?.tripId === id && current.workspace.version > workspace.version ? current : { tripId: id, workspace });
    setIssue(undefined);
  }, []);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (!tripId || !client) return;
    try {
      apply(tripId, await client.get(tripId, signal));
    } catch (failure) {
      if (!signal?.aborted && activeId.current === tripId) {
        if (failure instanceof WorkspaceRequestError && [401, 403, 404].includes(failure.status)) {
          setState(undefined);
        }
        setIssue({ tripId, message: failure instanceof Error ? failure.message : "无法读取共享旅行。",
          status: failure instanceof WorkspaceRequestError ? failure.status : undefined });
      }
    }
  }, [tripId, client, apply]);

  useEffect(() => {
    if (!tripId || !client) return;
    const controller = new AbortController();
    const sync = () => {
      if (document.visibilityState === "visible") void refresh(controller.signal);
    };
    void refresh(controller.signal);
    document.addEventListener("visibilitychange", sync);
    const interval = window.setInterval(sync, 12_000);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [tripId, client, refresh]);

  const save = useCallback((before: Notebook, edited: Notebook) => {
    if (!tripId || !client || !blank) return Promise.reject(new Error("共享旅行暂不可用。"));
    setSaving(count => count + 1);
    const job = queue.current.catch(() => undefined).then(async () => {
      let shared = await client.get(tripId);
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const notebook = mergeNotebook(before, edited, shared.notebook ?? blank);
          const { version } = await client.put(tripId, shared.version, notebook);
          apply(tripId, { ...shared, version, notebook });
          if (rejected.current?.tripId === tripId) rejected.current = undefined;
          return;
        } catch (failure) {
          if (!(failure instanceof WorkspaceRequestError) || failure.status !== 409 || attempt === 2) {
            apply(tripId, shared);
            throw failure;
          }
          shared = await client.get(tripId);
        }
      }
    });
    queue.current = job;
    return job.catch(failure => {
      rejected.current = { tripId, data: edited };
      if (activeId.current === tripId) {
        setIssue({ tripId, message: failure instanceof Error ? failure.message : "共享记录保存失败。" });
      }
      throw failure;
    }).finally(() => setSaving(count => count - 1));
  }, [tripId, client, blank, apply]);

  const workspace = state?.tripId === tripId ? state?.workspace : undefined;
  return {
    workspace, notebook: workspace?.notebook ?? blank, refresh, save, saving,
    errorStatus: issue?.tripId === tripId ? issue?.status : undefined,
    error: issue?.tripId === tripId ? issue?.message : undefined,
    rejected: rejected.current?.tripId === tripId ? rejected.current?.data : undefined,
  };
}
