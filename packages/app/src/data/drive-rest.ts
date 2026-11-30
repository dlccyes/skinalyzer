const BACKUP_FILE_NAME = "skinalyzer-backup.json";
const DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files";
const DRIVE_UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files";
const MULTIPART_LIMIT_BYTES = 4 * 1024 * 1024;

export { BACKUP_FILE_NAME };

export async function findBackupFile(token: string): Promise<string | null> {
  const params = new URLSearchParams({
    spaces: "appDataFolder",
    q: `name='${BACKUP_FILE_NAME}'`,
    fields: "files(id)",
  });
  const res = await fetch(`${DRIVE_FILES_URL}?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Drive lookup failed: ${res.status}`);
  const data = (await res.json()) as { files: { id: string }[] };
  return data.files[0]?.id ?? null;
}

export async function uploadToDrive(token: string, json: string, existingId: string | null): Promise<void> {
  const metadata = JSON.stringify({
    name: BACKUP_FILE_NAME,
    parents: existingId ? undefined : ["appDataFolder"],
  });

  // Use resumable upload for payloads > 4 MB (multi-season GPX libraries exceed Drive's 5 MB multipart limit).
  if (json.length > MULTIPART_LIMIT_BYTES) {
    const initUrl = existingId
      ? `${DRIVE_UPLOAD_URL}/${existingId}?uploadType=resumable`
      : `${DRIVE_UPLOAD_URL}?uploadType=resumable`;
    const initRes = await fetch(initUrl, {
      method: existingId ? "PATCH" : "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": "application/json",
      },
      body: metadata,
    });
    if (!initRes.ok) throw new Error(`Drive resumable init failed: ${initRes.status}`);
    const uploadUrl = initRes.headers.get("Location");
    if (!uploadUrl) throw new Error("Drive resumable upload missing Location header");

    const putRes = await fetch(uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: json,
    });
    if (!putRes.ok) throw new Error(`Drive resumable upload failed: ${putRes.status}`);
    return;
  }

  const boundary = "---SkinalyzerBoundary";
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
    `--${boundary}\r\nContent-Type: application/json\r\n\r\n${json}\r\n` +
    `--${boundary}--`;

  const url = existingId
    ? `${DRIVE_UPLOAD_URL}/${existingId}?uploadType=multipart`
    : `${DRIVE_UPLOAD_URL}?uploadType=multipart`;

  const res = await fetch(url, {
    method: existingId ? "PATCH" : "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": `multipart/related; boundary=${boundary}`,
    },
    body,
  });
  if (!res.ok) throw new Error(`Drive upload failed: ${res.status}`);
}

export async function downloadFromDrive(token: string, fileId: string): Promise<string> {
  const res = await fetch(`${DRIVE_FILES_URL}/${fileId}?alt=media`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Drive download failed: ${res.status}`);
  return res.text();
}
