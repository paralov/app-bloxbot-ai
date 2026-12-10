/**
 * File attachments for the composer: what can be attached, how a document is
 * turned into text the model can read, and how a video becomes images.
 *
 * OpenCode 2.2 passes text, images and PDFs to the model. Office files and
 * other containers are unpacked here and sent as text, while video is sampled
 * into a few still frames because this OpenCode line has no video input.
 */

import { readZip, readZipText } from "./zip";

export type AttachmentKind = "image" | "video" | "document";

export interface Attachment {
  id: string;
  kind: AttachmentKind;
  /** The type sent to OpenCode. A DOCX becomes text/plain. */
  mime: string;
  filename: string;
  dataUrl: string;
  /** Original size, when it is known. Older drafts don't have it. */
  size?: number;
  /** What the file was before it was converted, such as a DOCX. */
  originalMime?: string;
}

export interface OutgoingFile {
  mime: string;
  url: string;
  filename: string;
}

export class AttachmentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AttachmentError";
  }
}

/** OpenCode's own attachment limit, and the desktop picker's total. */
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
export const MAX_ATTACHMENTS = 5;
export const MAX_EXTRACTED_CHARS = 150_000;

const IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/bmp",
  "image/svg+xml",
]);

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "svg"]);

const CONVERTED_IMAGE_EXTENSIONS = new Set(["avif", "bmp"]);

const VIDEO_TYPES = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "video/x-m4v",
  "video/ogg",
]);

const VIDEO_EXTENSIONS = new Set(["mp4", "webm", "mov", "m4v", "ogv"]);

const ZIP_DOCUMENT_EXTENSIONS = new Set(["docx", "pptx", "xlsx", "odt", "ods", "odp", "epub"]);

const TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "markdown",
  "mdx",
  "csv",
  "tsv",
  "json",
  "jsonc",
  "jsonl",
  "xml",
  "yaml",
  "yml",
  "toml",
  "ini",
  "cfg",
  "conf",
  "env",
  "log",
  "html",
  "htm",
  "css",
  "scss",
  "less",
  "js",
  "mjs",
  "cjs",
  "ts",
  "mts",
  "cts",
  "tsx",
  "jsx",
  "lua",
  "luau",
  "py",
  "rb",
  "go",
  "rs",
  "java",
  "kt",
  "swift",
  "c",
  "h",
  "cpp",
  "hpp",
  "cs",
  "php",
  "sh",
  "bash",
  "zsh",
  "ps1",
  "bat",
  "cmd",
  "sql",
  "graphql",
  "gql",
  "vue",
  "svelte",
  "astro",
  "tex",
  "bib",
  "rst",
  "adoc",
  "srt",
  "vtt",
  "glsl",
  "hlsl",
  "wgsl",
]);

const MIME_BY_EXTENSION: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  svg: "image/svg+xml",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  m4v: "video/x-m4v",
  ogv: "video/ogg",
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  odp: "application/vnd.oasis.opendocument.presentation",
  epub: "application/epub+zip",
  rtf: "application/rtf",
};

/** Every extension and media type the file picker should offer. */
export const ATTACHMENT_ACCEPT = [
  ...IMAGE_TYPES,
  ...VIDEO_TYPES,
  "application/pdf",
  ".docx",
  ".pptx",
  ".xlsx",
  ".odt",
  ".ods",
  ".odp",
  ".epub",
  ".rtf",
  ...[...TEXT_EXTENSIONS].map((extension) => `.${extension}`),
].join(",");

export const ATTACHMENT_HINT =
  "Images, video, PDF, DOCX, PPTX, XLSX, ODT, ODS, ODP, EPUB, RTF, or text files";

interface FileDescription {
  kind: AttachmentKind;
  mime: string;
  extractDocument?: boolean;
  convertImage?: boolean;
}

function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot < 0 ? "" : filename.slice(dot + 1).toLowerCase();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function guessMime(file: File): string {
  if (file.type) return file.type;
  const extension = extensionOf(file.name);
  if (MIME_BY_EXTENSION[extension]) return MIME_BY_EXTENSION[extension];
  if (TEXT_EXTENSIONS.has(extension)) return "text/plain";
  return "application/octet-stream";
}

export function describeFile(file: File): FileDescription | null {
  const extension = extensionOf(file.name);
  const mime = guessMime(file);

  if (mime === "application/pdf" || extension === "pdf") {
    return { kind: "document", mime: "application/pdf" };
  }

  if (VIDEO_TYPES.has(mime) || VIDEO_EXTENSIONS.has(extension)) {
    return { kind: "video", mime: mime.startsWith("video/") ? mime : "video/mp4" };
  }

  if (IMAGE_TYPES.has(mime) || IMAGE_EXTENSIONS.has(extension)) {
    if (extension === "svg" || mime === "image/svg+xml") {
      return { kind: "image", mime: "image/svg+xml" };
    }
    if (
      CONVERTED_IMAGE_EXTENSIONS.has(extension) ||
      mime === "image/avif" ||
      mime === "image/bmp"
    ) {
      return { kind: "image", mime: "image/png", convertImage: true };
    }
    const imageMime = mime.startsWith("image/") ? mime : "image/png";
    return { kind: "image", mime: imageMime };
  }

  if (ZIP_DOCUMENT_EXTENSIONS.has(extension)) {
    return { kind: "document", mime: "text/plain", extractDocument: true };
  }

  if (extension === "rtf" || mime === "application/rtf") {
    return { kind: "document", mime: "text/plain", extractDocument: true };
  }

  if (TEXT_EXTENSIONS.has(extension) || mime.startsWith("text/")) {
    return { kind: "document", mime: "text/plain" };
  }

  return null;
}

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new AttachmentError("Couldn't read that file"));
    reader.readAsDataURL(file);
  });
}

function textDataUrl(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return `data:text/plain;base64,${btoa(binary)}`;
}

async function readText(file: Blob): Promise<string> {
  return file.text();
}

async function convertedImageDataUrl(file: File): Promise<string> {
  if (typeof createImageBitmap !== "function") {
    throw new AttachmentError("This image can't be converted here. Save it as PNG first.");
  }
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 4096 / Math.max(bitmap.width, bitmap.height, 1));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new AttachmentError("Couldn't convert that image");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  } finally {
    bitmap.close();
  }
}

export async function prepareAttachment(file: File, id: string): Promise<Attachment> {
  const description = describeFile(file);
  if (!description) {
    throw new AttachmentError(
      `That file type isn't supported yet. Try ${ATTACHMENT_HINT.toLowerCase()}.`,
    );
  }

  let mime = description.mime;
  let dataUrl: string;

  if (description.convertImage) {
    dataUrl = await convertedImageDataUrl(file);
    mime = "image/png";
  } else if (description.extractDocument) {
    const text = await extractDocumentText(file);
    dataUrl = textDataUrl(text);
  } else {
    dataUrl = await readAsDataUrl(file);
  }

  // An extracted document travels as plain text, so its name has to say so. Keeping "report.docx"
  // would make a download of the text look like a Word file it isn't.
  const filename = description.extractDocument ? `${file.name}.txt` : file.name;

  return {
    id,
    kind: description.kind,
    mime,
    filename,
    dataUrl,
    size: file.size,
    originalMime: file.type || undefined,
  };
}

// ── XML and document text ──────────────────────────────────────────────

const PARSE_ERROR = "parsererror";
const MAX_ROWS = 2_000;
const MAX_COLUMNS = 60;

function parseXml(xml: string): Document {
  const document = new DOMParser().parseFromString(xml, "application/xml");
  if (document.getElementsByTagName(PARSE_ERROR).length > 0) {
    throw new AttachmentError("That document looks damaged");
  }
  return document;
}

function elements(root: ParentNode, localName: string): Element[] {
  return Array.from(root.querySelectorAll("*")).filter(
    (element) => element.localName === localName,
  );
}

function textOf(element: Element | undefined): string {
  return (element?.textContent ?? "").replace(/\u00a0/g, " ").trim();
}

function capText(text: string, label: string): string {
  const cleaned = text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (cleaned.length <= MAX_EXTRACTED_CHARS) return cleaned;
  return `${cleaned.slice(0, MAX_EXTRACTED_CHARS)}\n\n[${label} was shortened after ${MAX_EXTRACTED_CHARS.toLocaleString()} characters.]`;
}

function documentParagraphs(xml: string): string {
  let document: Document;
  try {
    document = parseXml(xml);
  } catch {
    return "";
  }
  const paragraphs = elements(document, "p").map(textOf).filter(Boolean);
  if (paragraphs.length > 0) return paragraphs.join("\n");
  return textOf(document.documentElement);
}

function docxText(entries: Map<string, Uint8Array>): string {
  const main = readZipText(entries, "word/document.xml");
  if (!main) throw new AttachmentError("That DOCX has no readable text");
  const parts = [documentParagraphs(main)];

  for (const name of [...entries.keys()].sort()) {
    if (
      /^word\/(header|footer|footnotes|endnotes)\d*\.xml$/.test(name) &&
      name !== "word/document.xml"
    ) {
      const text = documentParagraphs(readZipText(entries, name) ?? "");
      if (text) parts.push(text);
    }
  }

  return parts.filter(Boolean).join("\n\n");
}

function slideNumber(name: string): number {
  return Number(/(\d+)\.xml$/.exec(name)?.[1] ?? 0);
}

const RELATIONSHIP_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** The `r:id` that ties a part to its relationship, whichever way the parser exposes it. */
function relationshipId(element: Element): string {
  return element.getAttribute("r:id") || element.getAttributeNS(RELATIONSHIP_NS, "id") || "";
}

function relationships(entries: Map<string, Uint8Array>, path: string): Map<string, string> {
  const xml = readZipText(entries, path);
  const targets = new Map<string, string>();
  if (!xml) return targets;
  try {
    for (const relationship of elements(parseXml(xml), "Relationship")) {
      const id = relationship.getAttribute("Id");
      const target = relationship.getAttribute("Target");
      if (id && target) targets.set(id, target);
    }
  } catch {
    return targets;
  }
  return targets;
}

/** A relationship target is relative to its part, unless it starts at the package root. */
function resolvePartPath(baseFile: string, target: string): string {
  return target.startsWith("/")
    ? decodePath(target.slice(1))
    : decodePath(joinPath(baseFile, target));
}

/** The slide parts in the order the deck shows them, taken from presentation.xml. */
function pptxSlides(entries: Map<string, Uint8Array>): string[] {
  const presentation = readZipText(entries, "ppt/presentation.xml");
  const targets = relationships(entries, "ppt/_rels/presentation.xml.rels");
  if (presentation && targets.size > 0) {
    try {
      const ordered = elements(parseXml(presentation), "sldId")
        .map((slide) => targets.get(relationshipId(slide)))
        .filter((target): target is string => Boolean(target))
        .map((target) => resolvePartPath("ppt/presentation.xml", target))
        .filter((path) => entries.has(path));
      if (ordered.length > 0) return ordered;
    } catch {
      // An unreadable presentation still has slide parts worth reading in file order.
    }
  }
  return [...entries.keys()]
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((left, right) => slideNumber(left) - slideNumber(right));
}

function pptxText(entries: Map<string, Uint8Array>): string {
  const slides = pptxSlides(entries);
  if (slides.length === 0) throw new AttachmentError("That PPTX has no readable slides");

  return slides
    .map((name, index) => {
      const xml = readZipText(entries, name) ?? "";
      const document = parseXml(xml);
      const paragraphs = elements(document, "p").map(textOf).filter(Boolean);
      const text =
        paragraphs.length > 0 ? paragraphs.join("\n") : textOf(document.documentElement);
      return `--- Slide ${index + 1} ---\n${text}`;
    })
    .join("\n\n");
}

function sharedStrings(entries: Map<string, Uint8Array>): string[] {
  const xml = readZipText(entries, "xl/sharedStrings.xml");
  if (!xml) return [];
  return elements(parseXml(xml), "si").map((item) => textOf(item));
}

interface WorkbookSheet {
  name: string;
  path: string;
}

/** Workbook sheets in tab order, with the part each name actually points at. */
function workbookSheets(entries: Map<string, Uint8Array>): WorkbookSheet[] {
  const xml = readZipText(entries, "xl/workbook.xml");
  if (!xml) return [];
  let document: Document;
  try {
    document = parseXml(xml);
  } catch {
    return [];
  }
  const targets = relationships(entries, "xl/_rels/workbook.xml.rels");
  const sheets: WorkbookSheet[] = [];
  for (const sheet of elements(document, "sheet")) {
    const target = targets.get(relationshipId(sheet));
    if (!target) continue;
    const path = resolvePartPath("xl/workbook.xml", target);
    if (entries.has(path)) sheets.push({ name: sheet.getAttribute("name") ?? "", path });
  }
  return sheets;
}

function columnIndex(reference: string | null): number {
  const letters = /^([A-Za-z]+)/.exec(reference ?? "")?.[1];
  if (!letters) return -1;
  let index = 0;
  for (const letter of letters.toUpperCase()) {
    index = index * 26 + (letter.charCodeAt(0) - 64);
  }
  return index - 1;
}

function cellValue(cell: Element, shared: string[]): string {
  const type = cell.getAttribute("t");
  if (type === "inlineStr") {
    return elements(cell, "t")
      .map((text) => textOf(text))
      .join("");
  }
  const value = textOf(elements(cell, "v")[0]);
  if (type === "s") return shared[Number(value)] ?? "";
  if (type === "b") return value === "1" ? "TRUE" : "FALSE";
  return value;
}

function xlsxText(entries: Map<string, Uint8Array>): string {
  const shared = sharedStrings(entries);
  const declared = workbookSheets(entries);
  const sheets: WorkbookSheet[] =
    declared.length > 0
      ? declared
      : [...entries.keys()]
          .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))
          .sort((left, right) => slideNumber(left) - slideNumber(right))
          .map((path) => ({ name: "", path }));
  if (sheets.length === 0) throw new AttachmentError("That XLSX has no readable sheets");

  return sheets
    .map((sheet, sheetIndex) => {
      const document = parseXml(readZipText(entries, sheet.path) ?? "");
      const lines: string[] = [];
      let truncated = false;

      for (const row of elements(document, "row")) {
        if (lines.length >= MAX_ROWS) {
          truncated = true;
          break;
        }
        const values: string[] = [];
        for (const cell of Array.from(row.children).filter((child) => child.localName === "c")) {
          const column = columnIndex(cell.getAttribute("r"));
          if (column >= MAX_COLUMNS) break;
          if (column >= 0) {
            // Blank cells are often left out of the XML, so the reference decides the column.
            while (values.length < column) values.push("");
            values[column] = cellValue(cell, shared);
          } else {
            if (values.length >= MAX_COLUMNS) break;
            values.push(cellValue(cell, shared));
          }
        }
        const line = values.join("\t").replace(/\t+$/, "");
        if (line.trim()) lines.push(line);
      }

      const title = sheet.name
        ? `--- Sheet: ${sheet.name} ---`
        : `--- Sheet ${sheetIndex + 1} ---`;
      return `${title}\n${lines.join("\n")}${truncated ? "\n[More rows were left out.]" : ""}`;
    })
    .join("\n\n");
}

function odtText(entries: Map<string, Uint8Array>): string {
  const xml = readZipText(entries, "content.xml");
  if (!xml) throw new AttachmentError("That ODT has no readable text");
  const document = parseXml(xml);
  const blocks = ["p", "h"].flatMap((name) => elements(document, name));
  const lines = blocks.map(textOf).filter(Boolean);
  if (lines.length > 0) return lines.join("\n");
  return textOf(document.documentElement);
}

function odsText(entries: Map<string, Uint8Array>): string {
  const xml = readZipText(entries, "content.xml");
  if (!xml) throw new AttachmentError("That ODS has no readable sheets");
  const document = parseXml(xml);
  const tables = elements(document, "table");
  if (tables.length === 0) throw new AttachmentError("That ODS has no readable sheets");

  return tables
    .map((table, index) => {
      const title = `--- Sheet ${index + 1} ---`;
      const lines: string[] = [];
      for (const row of elements(table, "table-row")) {
        if (lines.length >= MAX_ROWS) break;
        const values: string[] = [];
        for (const cell of elements(row, "table-cell")) {
          if (values.length >= MAX_COLUMNS) break;
          const repeat = Number(cell.getAttribute("table:number-columns-repeated") ?? "1");
          const value = cell.getAttribute("office:value") ?? textOf(cell);
          values.push(value);
          if (repeat > 1 && repeat <= 50) {
            for (let index = 1; index < repeat && values.length < MAX_COLUMNS; index += 1) {
              values.push("");
            }
          }
        }
        const line = values.join("\t").replace(/\t+$/, "");
        if (line.trim()) lines.push(line);
      }
      return `${title}\n${lines.join("\n")}`;
    })
    .join("\n\n");
}

function odpText(entries: Map<string, Uint8Array>): string {
  const xml = readZipText(entries, "content.xml");
  if (!xml) throw new AttachmentError("That ODP has no readable slides");
  const document = parseXml(xml);
  const pages = elements(document, "page");
  if (pages.length === 0) throw new AttachmentError("That ODP has no readable slides");

  return pages
    .map((page, index) => {
      const name = page.getAttribute("draw:name");
      const lines = elements(page, "p").map(textOf).filter(Boolean);
      const title = `--- Slide ${index + 1}${name ? `: ${name}` : ""} ---`;
      return `${title}\n${lines.join("\n")}`;
    })
    .join("\n\n");
}

function joinPath(base: string, relative: string): string {
  const stack = base.split("/").filter(Boolean);
  if (stack.length > 0) stack.pop();
  for (const piece of relative.split("/")) {
    if (piece === "..") stack.pop();
    else if (piece !== "." && piece !== "") stack.push(piece);
  }
  return stack.join("/");
}

function decodePath(path: string): string {
  return path
    .replace(/[?#].*$/, "")
    .split("/")
    .map((piece) => {
      try {
        return decodeURIComponent(piece);
      } catch {
        return piece;
      }
    })
    .join("/");
}

function htmlText(html: string): string {
  const document = new DOMParser().parseFromString(html, "text/html");
  for (const element of document.querySelectorAll("script,style,noscript,template")) {
    element.remove();
  }
  const separated = (document.body?.innerHTML ?? "").replace(
    /<\s*(?:br|\/p|\/div|\/li|\/tr|\/h[1-6]|\/section|\/article)[^>]*>/gi,
    "\n",
  );
  const text = new DOMParser().parseFromString(separated, "text/html").body?.textContent ?? "";
  return text
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function epubText(entries: Map<string, Uint8Array>): string {
  const container = readZipText(entries, "META-INF/container.xml");
  let opfPath = "content.opf";
  if (container) {
    const rootfile = elements(parseXml(container), "rootfile")[0];
    opfPath = rootfile?.getAttribute("full-path") || opfPath;
  }
  const opf = readZipText(entries, opfPath);
  if (!opf) throw new AttachmentError("That EPUB has no readable contents");

  const document = parseXml(opf);
  const manifest = new Map<string, string>();
  for (const item of elements(document, "item")) {
    const id = item.getAttribute("id");
    const href = item.getAttribute("href");
    if (id && href) manifest.set(id, decodePath(joinPath(opfPath, href)));
  }
  const order = elements(document, "itemref")
    .map((item) => manifest.get(item.getAttribute("idref") ?? ""))
    .filter((path): path is string => Boolean(path));
  const chapters = order.length > 0 ? order : [...manifest.values()];

  const texts = chapters
    .map((path) => readZipText(entries, path))
    .filter((text): text is string => Boolean(text))
    .map(htmlText)
    .filter(Boolean);

  if (texts.length === 0) throw new AttachmentError("That EPUB has no readable text");
  return texts.join("\n\n");
}

/** Skips the fallback text that follows a `\uN` escape, as `\ucN` (one by default) specifies. */
function skipRtfFallback(source: string, start: number, count: number): number {
  let index = start;
  let remaining = count;
  while (remaining > 0 && index < source.length) {
    const character = source[index];
    if (character === "\\") {
      const next = source[index + 1];
      if (next === "'") {
        index += 4;
      } else if (next === "u") {
        let end = index + 2;
        if (source[end] === "-") end += 1;
        while (end < source.length && /\d/.test(source[end])) end += 1;
        if (source[end] === " ") end += 1;
        index = end;
      } else if (next && /[a-zA-Z]/.test(next)) {
        let end = index + 1;
        while (end < source.length && /[a-zA-Z]/.test(source[end])) end += 1;
        while (end < source.length && /[-\d]/.test(source[end])) end += 1;
        if (source[end] === " ") end += 1;
        index = end;
      } else {
        index += 2;
      }
    } else {
      index += 1;
    }
    remaining -= 1;
  }
  return index;
}

function rtfText(source: string): string {
  let output = "";
  let index = 0;
  const skipped: boolean[] = [];
  let skip = false;
  /** How many fallback characters follow a `\uN`; `\ucN` changes it for the current group. */
  let fallbackLength = 1;
  const fallbackLengths: number[] = [];
  const skipDestinations = new Set([
    "fonttbl",
    "colortbl",
    "stylesheet",
    "info",
    "pict",
    "object",
    "header",
    "footer",
    "headerl",
    "headerr",
    "headerf",
    "footerl",
    "footerr",
    "footerf",
    "listtable",
    "listoverridetable",
    "rsidtbl",
    "generator",
    "xmlnstbl",
    "themedata",
    "colorschememapping",
    "latentstyles",
    "datastore",
  ]);

  while (index < source.length) {
    const character = source[index];
    if (character === "{") {
      skipped.push(skip);
      fallbackLengths.push(fallbackLength);
      index += 1;
    } else if (character === "}") {
      skip = skipped.pop() ?? false;
      fallbackLength = fallbackLengths.pop() ?? 1;
      index += 1;
    } else if (character === "\\") {
      const next = source[index + 1];
      if (next === "'") {
        const hex = source.slice(index + 2, index + 4);
        if (!skip && /^[0-9a-f]{2}$/i.test(hex)) {
          output += String.fromCharCode(Number.parseInt(hex, 16));
        }
        index += 4;
      } else if (next === "u" && !/[a-zA-Z]/.test(source[index + 2] ?? "")) {
        let end = index + 2;
        if (source[end] === "-") end += 1;
        while (end < source.length && /\d/.test(source[end])) end += 1;
        const code = Number(source.slice(index + 2, end));
        if (!skip && Number.isFinite(code)) {
          output += String.fromCharCode(code < 0 ? code + 65536 : code);
        }
        if (source[end] === " ") end += 1;
        // The writer also leaves an ANSI rendition of the character for old readers.
        index = skipRtfFallback(source, end, fallbackLength);
      } else if (next === "*") {
        skip = true;
        index += 2;
      } else if (next === "\\" || next === "{" || next === "}") {
        if (!skip) output += next;
        index += 2;
      } else if (next === "~") {
        if (!skip) output += " ";
        index += 2;
      } else if (next === "-" || next === "_") {
        if (next === "_" && !skip) output += "-";
        index += 2;
      } else if (next && /[a-zA-Z]/.test(next)) {
        let end = index + 1;
        while (end < source.length && /[a-zA-Z]/.test(source[end])) end += 1;
        const word = source.slice(index + 1, end);
        const parameterStart = end;
        while (end < source.length && /[-\d]/.test(source[end])) end += 1;
        const parameter =
          end > parameterStart ? Number(source.slice(parameterStart, end)) : undefined;
        if (skipDestinations.has(word)) skip = true;
        if (word === "uc") fallbackLength = Math.max(0, parameter ?? 1);
        if (!skip) {
          if (word === "par" || word === "line") output += "\n";
          else if (word === "tab") output += "\t";
          else if (word === "emdash") output += "\u2014";
          else if (word === "endash") output += "\u2013";
          else if (word === "bullet") output += "\u2022";
        }
        if (source[end] === " ") end += 1;
        index = end;
      } else {
        index += 2;
      }
    } else if (character === "\r" || character === "\n") {
      index += 1;
    } else {
      if (!skip) output += character;
      index += 1;
    }
  }

  return output
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Unpacks a document container and returns the words inside it. */
export async function extractDocumentText(file: File): Promise<string> {
  const extension = extensionOf(file.name);
  let text: string;

  if (extension === "rtf" || file.type === "application/rtf") {
    text = rtfText(await readText(file));
  } else if (ZIP_DOCUMENT_EXTENSIONS.has(extension) || extension === "epub") {
    const entries = await readZip(file);
    if (extension === "docx") text = docxText(entries);
    else if (extension === "pptx") text = pptxText(entries);
    else if (extension === "xlsx") text = xlsxText(entries);
    else if (extension === "odt") text = odtText(entries);
    else if (extension === "ods") text = odsText(entries);
    else if (extension === "odp") text = odpText(entries);
    else text = epubText(entries);
  } else {
    text = await readText(file);
  }

  const capped = capText(text, file.name);
  if (!capped) throw new AttachmentError(`There was no readable text in ${file.name}`);
  return capped;
}

// ── Video frames and the outgoing prompt ───────────────────────────────

function waitForEvent(target: EventTarget, event: string, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new AttachmentError("That video took too long to read"));
    }, timeoutMs);
    const onEvent = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new AttachmentError("That video couldn't be read"));
    };
    const cleanup = () => {
      clearTimeout(timer);
      target.removeEventListener(event, onEvent);
      target.removeEventListener("error", onError);
    };
    target.addEventListener(event, onEvent, { once: true });
    target.addEventListener("error", onError, { once: true });
  });
}

/** A few stills from across the video, as JPEG data URLs. */
export async function extractVideoFrames(dataUrl: string, count = 3): Promise<string[]> {
  if (typeof document === "undefined") return [];
  const video = document.createElement("video");
  video.preload = "auto";
  video.muted = true;
  video.playsInline = true;
  video.src = dataUrl;

  try {
    await waitForEvent(video, "loadedmetadata", 15_000);
    await waitForEvent(video, "loadeddata", 15_000).catch(() => undefined);
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const ratios =
      count === 1 ? [0.5] : Array.from({ length: count }, (_, index) => (index + 0.5) / count);
    const times = ratios.map((ratio) =>
      duration > 0.2 ? Math.min(duration - 0.05, Math.max(0.05, duration * ratio)) : 0,
    );

    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context || video.videoWidth === 0 || video.videoHeight === 0) return [];

    const scale = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));

    const frames: string[] = [];
    for (const time of times) {
      if (time > 0) {
        video.currentTime = time;
        await waitForEvent(video, "seeked", 8_000).catch(() => undefined);
      }
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      frames.push(canvas.toDataURL("image/jpeg", 0.82));
    }
    return frames;
  } catch {
    return [];
  } finally {
    video.removeAttribute("src");
    video.load();
  }
}

export interface PrepareOptions {
  /** Called when a video couldn't be sampled and is sent as-is instead. */
  onVideoUnreadable?: (attachment: Attachment) => void;
}

/** The file parts a message actually sends. */
export async function prepareOutgoingFiles(
  attachments: ReadonlyArray<Attachment>,
  options: PrepareOptions = {},
): Promise<OutgoingFile[]> {
  const files: OutgoingFile[] = [];
  for (const attachment of attachments) {
    if (attachment.kind === "video") {
      const frames = await extractVideoFrames(attachment.dataUrl);
      if (frames.length > 0) {
        frames.forEach((url, index) => {
          files.push({
            mime: "image/jpeg",
            url,
            filename: `${attachment.filename} (frame ${index + 1} of ${frames.length}).jpg`,
          });
        });
        continue;
      }
      options.onVideoUnreadable?.(attachment);
    }
    files.push({
      mime: attachment.mime,
      url: attachment.dataUrl,
      filename: attachment.filename,
    });
  }
  return files;
}

// ── Drafts ─────────────────────────────────────────────────────────────

function legacyKind(mime: string, filename: string): AttachmentKind {
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("text/") || mime === "application/pdf") return "document";
  const extension = extensionOf(filename);
  if (VIDEO_EXTENSIONS.has(extension)) return "video";
  if (IMAGE_EXTENSIONS.has(extension)) return "image";
  return "document";
}

/** Reads an attachment from a saved draft, including drafts saved before kinds existed. */
export function normalizeAttachment(value: unknown): Attachment | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.id !== "string" ||
    typeof value.dataUrl !== "string" ||
    typeof value.mime !== "string" ||
    typeof value.filename !== "string"
  ) {
    return null;
  }
  const kind =
    value.kind === "image" || value.kind === "video" || value.kind === "document"
      ? value.kind
      : legacyKind(value.mime, value.filename);
  return {
    id: value.id,
    kind,
    mime: value.mime,
    filename: value.filename,
    dataUrl: value.dataUrl,
    size: typeof value.size === "number" ? value.size : undefined,
    originalMime: typeof value.originalMime === "string" ? value.originalMime : undefined,
  };
}
