import type { UploadJob, UploadResult, CheckAuth } from "./types";
export async function postFiles(url: string, files: File[], headers: Record<string,string>, checkAuth: CheckAuth, timeout = 120000): Promise<UploadResult> {
  const form = new FormData();
  for (const file of files) form.append("files", file);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, {
      method: "POST", credentials: "include", headers, body: form, signal: controller.signal,
    });
    checkAuth(response);
    const data = await response.json().catch(() => null);
    if (controller.signal.aborted) throw new Error();
    if (!response.ok) {
      const detail = data?.detail;
      throw new Error(typeof detail === "string" ? detail :
        "Upload failed (" + response.status + "). Check Documents before retrying.");
    }
    if (!Array.isArray(data?.results) || !data.results.length) {
      throw new Error("Upload returned no results. Refresh Documents to check the file.");
    }
    return data;
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error("Upload timed out. Processing may continue. Check Documents before retrying.");
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export const pending = (job: Pick<UploadJob,"status">) => ["queued", "running"].includes(job.status);

export function jobLabel(job: Omit<UploadJob,"filename">) {
  if (pending(job)) return job.message + " · " + job.percent + "%";
  if (job.status === "partial") return "Searchable, graph incomplete";
  if (job.status === "error") return "Failed · " + (job.message || "Retry this file");
  return job.message || (job.status === "indexed" ? "Indexed" : job.status);
}

// Reset the watchdog on transfer progress. Indexing has its own status endpoint.
export function transfer(url: string, files: File[], headers: Record<string,string>, checkAuth: CheckAuth, onProgress: (percent: number) => void, idleMs = 120000): Promise<UploadResult> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    for (const file of files) form.append("files", file);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.withCredentials = true;
    for (const [key, value] of Object.entries(headers)) xhr.setRequestHeader(key, value);
    xhr.responseType = "json";
    let timer: ReturnType<typeof setTimeout>;
    function arm() {
      clearTimeout(timer);
      timer = setTimeout(() => xhr.abort(), idleMs);
    }
    xhr.upload.onprogress = e => {
      arm();
      if (e.lengthComputable && e.total) onProgress(Math.floor(100 * e.loaded / e.total));
    };
    xhr.onloadend = () => clearTimeout(timer);
    xhr.onerror = xhr.onabort = () => reject(new Error("Transfer interrupted. Check recent uploads before retrying."));
    xhr.onload = () => {
      try {
        checkAuth(xhr);
        if (xhr.status !== 202 || !xhr.response?.results?.length) {
          throw new Error(typeof xhr.response?.detail === "string" ? xhr.response.detail :
            "Upload was not confirmed. Check recent uploads before retrying.");
        }
        resolve(xhr.response);
      } catch (err) { reject(err); }
    };
    arm();
    xhr.send(form);
  });
}
