export async function postFiles(url, files, headers, checkAuth, timeout = 120000) {
  const form = new FormData();
  for (const file of files) form.append("files", file);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, {
      method: "POST", headers, body: form, signal: controller.signal,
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
