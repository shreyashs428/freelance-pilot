/**
 * Reads a CSV/TSV file as text whatever encoding Windows tools saved it in. `File.text()` always
 * decodes UTF-8, so a file Excel saved as "CSV (Comma delimited)" (Windows-1252: "Müller" →
 * "M�ller") or as "Unicode Text" (UTF-16 with a byte-order mark) was imported garbled.
 */
export function decodeTextBytes(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2))
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2))
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

async function fileBytes(file: Blob): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === 'function') return new Uint8Array(await file.arrayBuffer())
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer))
    reader.onerror = () => reject(reader.error)
    reader.readAsArrayBuffer(file)
  })
}

export async function readTextFile(file: Blob): Promise<string> {
  return decodeTextBytes(await fileBytes(file))
}
