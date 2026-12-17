import type { PickedTrackFile } from "@skinalyzer/app";

function pickFiles(accept: string, multiple: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    let settled = false;
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.multiple = multiple;
    input.style.display = "none";
    document.body.appendChild(input);

    const finish = (files: File[]) => {
      if (settled) return;
      settled = true;
      window.removeEventListener("focus", onWindowFocus);
      input.remove();
      resolve(files);
    };

    const onWindowFocus = () => {
      // Fallback for browsers that do not fire the "cancel" event on file inputs.
      setTimeout(() => {
        if (!settled) finish(Array.from(input.files ?? []));
      }, 300);
    };

    input.addEventListener("change", () => finish(Array.from(input.files ?? [])), { once: true });
    input.addEventListener("cancel", () => finish([]), { once: true });
    window.addEventListener("focus", onWindowFocus, { once: true });
    input.click();
  });
}

export async function webPickTrackFiles(): Promise<PickedTrackFile[]> {
  const files = await pickFiles(".gpx,application/gpx+xml,text/xml,application/xml", true);
  const results: PickedTrackFile[] = [];
  for (const file of files) {
    const text = await file.text();
    results.push({ name: file.name, text });
  }
  return results;
}

export async function webSaveBackupFile(name: string, json: string): Promise<void> {
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export async function webPickBackupFile(): Promise<string | null> {
  const files = await pickFiles("application/json,.json,text/*", false);
  if (files.length === 0) return null;
  return files[0].text();
}

export async function webLoadSampleTrack(): Promise<PickedTrackFile> {
  const res = await fetch("./sample-day.gpx");
  if (!res.ok) throw new Error("Failed to fetch sample ski track");
  const text = await res.text();
  return { name: "Jan 17, 2026 - Northstar California Resort.gpx", text };
}
