import { useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  commitDuplicate,
  importSessions,
  type DuplicateInfo,
  type ImportResult,
} from "./data/importSession";

interface PendingDuplicate {
  result: ImportResult;
  info: DuplicateInfo;
  fileName: string;
}

export function useTrackImport(onImported: () => void) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [pending, setPending] = useState<PendingDuplicate | null>(null);
  const [queue, setQueue] = useState<ImportResult[]>([]);

  const processResults = (results: ImportResult[]) => {
    const errs = results.filter((r) => r.error).map((r) => r.error!);
    if (errs.length) setErrors((e) => [...e, ...errs]);

    const dups = results.filter((r) => r.duplicate);
    const successes = results.filter((r) => !r.error && !r.duplicate);

    if (dups.length > 0) {
      const first = dups[0];
      setQueue(dups.slice(1));
      setPending({
        result: first,
        info: first.duplicate!,
        fileName: first.duplicate!.pendingRec.fileName ?? first.duplicate!.pendingRec.trackName ?? "Unknown",
      });
      if (successes.length > 0) onImported();
      return;
    }

    if (successes.length === 1 && !errs.length) {
      onImported();
      navigate(`/session/${successes[0].id}`);
    } else if (successes.length > 1) {
      onImported();
    }
  };

  const handleImport = async () => {
    setBusy(true);
    setProgress(null);
    setErrors([]);
    try {
      const results = await importSessions((done, total) => {
        if (total > 1) setProgress(`${done}/${total}`);
      });
      processResults(results);
    } catch (err) {
      setErrors([err instanceof Error ? err.message : "Import failed"]);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const resolveDuplicate = async (choice: "replace" | "keep" | "cancel") => {
    if (!pending) return;
    if (choice !== "cancel") {
      try {
        await commitDuplicate(pending.info, choice);
        onImported();
      } catch (err) {
        setErrors((e) => [...e, err instanceof Error ? err.message : "Import failed"]);
      }
    }
    setPending(null);
    if (queue.length > 0) {
      const next = queue[0];
      setQueue(queue.slice(1));
      setPending({
        result: next,
        info: next.duplicate!,
        fileName: next.duplicate!.pendingRec.fileName ?? next.duplicate!.pendingRec.trackName ?? "Unknown",
      });
    }
  };

  return { busy, progress, handleImport, errors, dismissErrors: () => setErrors([]), pending, resolveDuplicate };
}
