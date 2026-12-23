'use strict';

// Browser-side file helpers for document upload and download.
// Uploads are checked here before reading so an oversized or unsupported file never leaves the
// browser. The server repeats the same checks, so this is a convenience, not the control.

export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
export const ALLOWED_CONTENT_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'text/plain'];

/** Returns null when the file may be uploaded, otherwise a message explaining why not. */
export function checkUploadFile(file) {
  if (!file) return 'Choose a file to upload';
  if (!ALLOWED_CONTENT_TYPES.includes(file.type)) {
    return `File type not allowed. Use one of: ${ALLOWED_CONTENT_TYPES.join(', ')}`;
  }
  if (file.size > MAX_UPLOAD_BYTES) return 'File is larger than 2 MB';
  if (file.size === 0) return 'File is empty';
  return null;
}

/** Reads a File and resolves with its base64 content (the data: URL prefix removed). */
export function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('The file could not be read. Try again.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Downloads a stored document with the bearer token in the Authorization header (never in the URL)
 * and saves it through a temporary object URL.
 */
export async function fetchDocumentBlob(token, documentId) {
  const res = await fetch(`/api/documents/${encodeURIComponent(documentId)}/content`, {
    method: 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    throw new Error(res.status === 404 ? 'That document no longer exists.' : 'The document could not be downloaded.');
  }
  return res.blob();
}

/** Saves a Blob as a named download and releases the object URL shortly after. */
export function saveBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
