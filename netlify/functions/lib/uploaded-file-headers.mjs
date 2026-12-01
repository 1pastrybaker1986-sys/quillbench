/**
 * Headers for every response that returns uploaded-file bytes (owner download included).
 */
export function uploadedFileHeaders(filename, nostore = {}) {
  const base = String(filename || "download").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 180) || "download";
  return {
    "Content-Type": "application/octet-stream",
    "X-Content-Type-Options": "nosniff",
    "Content-Disposition": `attachment; filename="${base}"`,
    ...nostore,
  };
}
