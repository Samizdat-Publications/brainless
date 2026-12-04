// Snapshot files: save bytes as a download, and let the player pick a file to import. The extension
// and type are the caller's (a game names its own save files).

/** Starts a browser download of `bytes` as `filename`. */
export function downloadBytes(bytes: Uint8Array, filename: string, type = 'application/octet-stream'): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Reads a File (from an input or a drop) as bytes. */
export async function readFileBytes(file: Blob): Promise<Uint8Array> {
  return new Uint8Array(await file.arrayBuffer());
}

/**
 * Opens the file picker for one file (accept like ".sav") and resolves its bytes and name, or null when
 * the player cancels. Must be called from a user gesture (a click).
 */
export function pickFile(accept: string): Promise<{ name: string; bytes: Uint8Array } | null> {
  return new Promise((res) => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = accept; input.style.display = 'none';
    let settled = false;
    const done = (v: { name: string; bytes: Uint8Array } | null) => { if (settled) return; settled = true; input.remove(); res(v); };
    input.addEventListener('change', () => {
      const f = input.files?.[0];
      if (!f) { done(null); return; }
      void readFileBytes(f).then((bytes) => done({ name: f.name, bytes }), () => done(null));
    });
    input.addEventListener('cancel', () => done(null));
    document.body.appendChild(input);
    input.click();
  });
}
