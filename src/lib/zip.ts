/**
 * The small part of ZIP that Office and EPUB files use.
 *
 * Attachments are unpacked in the renderer, so this stays dependency-free: a
 * stored entry is copied, and a deflated one goes through the browser's own
 * DecompressionStream. Anything unusual (ZIP64, encryption, an unknown method)
 * is skipped rather than guessed at.
 */

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_DIRECTORY_SIGNATURE = 0x02014b50;
const LOCAL_HEADER_SIGNATURE = 0x04034b50;
const EOCD_SIZE = 22;
const MAX_COMMENT_SIZE = 0xffff;
const MAX_ENTRIES = 5_000;
const MAX_ENTRY_BYTES = 64 * 1024 * 1024;
const MAX_TOTAL_BYTES = 256 * 1024 * 1024;

export interface ZipLimits {
  /** The most one entry may unpack to. */
  maxEntryBytes?: number;
  /** The most every entry together may unpack to. */
  maxTotalBytes?: number;
}

const decodeName = new TextDecoder("utf-8");

export class ZipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZipError";
  }
}

function findEndOfDirectory(view: DataView): number {
  // The comment is at most 64 KiB, so the record can't start further back.
  const earliest = Math.max(0, view.byteLength - EOCD_SIZE - MAX_COMMENT_SIZE);
  for (let offset = view.byteLength - EOCD_SIZE; offset >= earliest; offset -= 1) {
    if (view.getUint32(offset, true) === EOCD_SIGNATURE) return offset;
  }
  return -1;
}

async function inflate(data: Uint8Array, maxBytes: number): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new ZipError("This app can't unpack compressed files");
  }
  const stream = new DecompressionStream("deflate-raw");
  const writer = stream.writable.getWriter();
  const writing = writer
    .write(data)
    .then(() => writer.close())
    .catch(() => undefined);

  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    // The entry's declared size can be wrong, so the budget is enforced on what actually unpacks.
    if (total + value.byteLength > maxBytes) {
      await reader.cancel();
      throw new ZipError("That part of the file is too large to open here");
    }
    chunks.push(value);
    total += value.byteLength;
  }
  await writing;

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

function slice(buffer: ArrayBuffer, start: number, length: number): Uint8Array {
  if (start < 0 || length < 0 || start + length > buffer.byteLength) {
    throw new ZipError("The file is damaged");
  }
  return new Uint8Array(buffer, start, length);
}

/**
 * Reads every file in a ZIP archive, keyed by its path. Directory entries are
 * left out, and unreadable entries are skipped so one bad part can't hide the
 * rest of a document.
 */
export async function readZip(blob: Blob, limits: ZipLimits = {}): Promise<Map<string, Uint8Array>> {
  const maxEntryBytes = limits.maxEntryBytes ?? MAX_ENTRY_BYTES;
  const maxTotalBytes = limits.maxTotalBytes ?? MAX_TOTAL_BYTES;
  const buffer = await blob.arrayBuffer();
  if (buffer.byteLength < EOCD_SIZE) throw new ZipError("The file is damaged");
  const view = new DataView(buffer);
  const eocd = findEndOfDirectory(view);
  if (eocd < 0) throw new ZipError("The file is not a ZIP archive");

  const entryCount = view.getUint16(eocd + 10, true);
  if (entryCount === 0xffff) throw new ZipError("This ZIP64 file is too large to open here");
  const directoryOffset = view.getUint32(eocd + 16, true);
  if (directoryOffset === 0xffffffff) {
    throw new ZipError("This ZIP64 file is too large to open here");
  }

  const entries = new Map<string, Uint8Array>();
  let offset = directoryOffset;
  let totalBytes = 0;

  for (let index = 0; index < Math.min(entryCount, MAX_ENTRIES); index += 1) {
    if (offset + 46 > buffer.byteLength) break;
    if (view.getUint32(offset, true) !== CENTRAL_DIRECTORY_SIGNATURE) break;

    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = decodeName.decode(slice(buffer, offset + 46, nameLength));

    offset += 46 + nameLength + extraLength + commentLength;

    // Encrypted, directory, or beyond a size we can hold: not a part we need.
    if (flags & 0x1) continue;
    if (name.endsWith("/")) continue;
    if (uncompressedSize > maxEntryBytes) continue;
    if (totalBytes + uncompressedSize > maxTotalBytes) continue;

    try {
      if (localOffset + 30 > buffer.byteLength) continue;
      if (view.getUint32(localOffset, true) !== LOCAL_HEADER_SIGNATURE) continue;
      const localNameLength = view.getUint16(localOffset + 26, true);
      const localExtraLength = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      if (compressedSize > buffer.byteLength - dataStart) continue;
      const compressed = slice(buffer, dataStart, compressedSize);
      const remaining = maxTotalBytes - totalBytes;
      if (remaining <= 0) break;

      let contents: Uint8Array;
      if (method === 0) {
        if (compressed.byteLength > Math.min(maxEntryBytes, remaining)) continue;
        contents = compressed.slice();
      } else if (method === 8) {
        contents = await inflate(compressed, Math.min(maxEntryBytes, remaining));
      } else {
        continue;
      }

      // The declared sizes are attacker-controlled; count the bytes that actually arrived.
      if (contents.byteLength > remaining) continue;
      totalBytes += contents.byteLength;
      entries.set(name, contents);
    } catch {
      // A truncated or oddly compressed part is not worth stopping the rest.
    }
  }

  return entries;
}

/** The entries as UTF-8 text, for the XML that makes up an Office document. */
export function readZipText(entries: Map<string, Uint8Array>, name: string): string | null {
  const data = entries.get(name);
  return data ? new TextDecoder("utf-8").decode(data) : null;
}
