import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  type Attachment,
  describeFile,
  extractDocumentText,
  normalizeAttachment,
  prepareOutgoingFiles,
} from "@/lib/attachments";
import { readZip, readZipText, ZipError } from "@/lib/zip";

const encoder = new TextEncoder();

interface ZipEntryInput {
  name: string;
  data: string | Uint8Array;
  deflated?: boolean;
}

/** A minimal ZIP, enough for the reader in `zip.ts` (it ignores CRCs). */
function buildZip(entries: ZipEntryInput[]): Blob {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const raw = typeof entry.data === "string" ? encoder.encode(entry.data) : entry.data;
    const data = entry.deflated ? new Uint8Array(deflateRawSync(raw)) : raw;
    const method = entry.deflated ? 8 : 0;

    const local = new Uint8Array(30 + name.length + data.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(8, method, true);
    localView.setUint32(18, data.length, true);
    localView.setUint32(22, raw.length, true);
    localView.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(data, 30 + name.length);
    locals.push(local);

    const central = new Uint8Array(46 + name.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(10, method, true);
    centralView.setUint32(20, data.length, true);
    centralView.setUint32(24, raw.length, true);
    centralView.setUint16(28, name.length, true);
    centralView.setUint32(42, offset, true);
    central.set(name, 46);
    centrals.push(central);

    offset += local.length;
  }

  const directoryOffset = offset;
  const directorySize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, entries.length, true);
  endView.setUint16(10, entries.length, true);
  endView.setUint32(12, directorySize, true);
  endView.setUint32(16, directoryOffset, true);

  return new Blob([...locals, ...centrals, end]);
}

function makeFile(blob: Blob, name: string, type = ""): File {
  return new File([blob], name, { type });
}

const hasDecompression = typeof DecompressionStream !== "undefined";

describe("readZip", () => {
  it("reads stored files and leaves out directories", async () => {
    const entries = await readZip(
      buildZip([
        { name: "word/document.xml", data: "<doc>Hello</doc>" },
        { name: "word/", data: "" },
      ]),
    );

    expect(entries.has("word/")).toBe(false);
    expect(readZipText(entries, "word/document.xml")).toBe("<doc>Hello</doc>");
    expect(readZipText(entries, "missing.xml")).toBeNull();
  });

  it.skipIf(!hasDecompression)("unpacks deflated files", async () => {
    const entries = await readZip(
      buildZip([{ name: "mimetype", data: "application/epub+zip", deflated: true }]),
    );

    expect(readZipText(entries, "mimetype")).toBe("application/epub+zip");
  });

  it("rejects a file that is not a ZIP archive", async () => {
    await expect(readZip(new Blob(["not a zip"]))).rejects.toBeInstanceOf(ZipError);
  });
});

describe("describeFile", () => {
  it("recognises the kinds the composer accepts", () => {
    expect(describeFile(makeFile(new Blob(), "clip.mp4"))).toEqual({
      kind: "video",
      mime: "video/mp4",
    });
    expect(describeFile(makeFile(new Blob(), "notes.docx"))).toEqual({
      kind: "document",
      mime: "text/plain",
      extractDocument: true,
    });
    expect(describeFile(makeFile(new Blob(), "report.pdf"))).toEqual({
      kind: "document",
      mime: "application/pdf",
    });
    expect(describeFile(makeFile(new Blob(), "photo.avif"))).toEqual({
      kind: "image",
      mime: "image/png",
      convertImage: true,
    });
    expect(describeFile(makeFile(new Blob(), "readme.md"))).toEqual({
      kind: "document",
      mime: "text/plain",
    });
    expect(describeFile(makeFile(new Blob(), "archive.bin"))).toBeNull();
  });
});

describe("extractDocumentText", () => {
  it("reads the paragraphs and headers of a DOCX", async () => {
    const docx = makeFile(
      buildZip([
        {
          name: "word/document.xml",
          data: [
            '<?xml version="1.0" encoding="UTF-8"?>',
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">',
            "<w:body>",
            "<w:p><w:r><w:t>Hello</w:t></w:r></w:p>",
            "<w:p><w:r><w:t>world</w:t></w:r></w:p>",
            "</w:body></w:document>",
          ].join(""),
        },
        {
          name: "word/header1.xml",
          data: '<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>Heading</w:t></w:r></w:p></w:hdr>',
        },
      ]),
      "notes.docx",
    );

    const text = await extractDocumentText(docx);

    expect(text).toContain("Hello\nworld");
    expect(text).toContain("Heading");
  });

  it("reads the words out of RTF", async () => {
    const rtf = makeFile(new Blob(["{\\rtf1\\ansi Hello \\par World}"]), "note.rtf");

    const text = await extractDocumentText(rtf);

    expect(text).toContain("Hello");
    expect(text).toContain("World");
  });
});

describe("prepareOutgoingFiles", () => {
  it("sends images and documents with their names", async () => {
    const attachments: Attachment[] = [
      {
        id: "a",
        kind: "image",
        mime: "image/png",
        filename: "photo.png",
        dataUrl: "data:image/png;base64,AAAA",
      },
      {
        id: "b",
        kind: "document",
        mime: "text/plain",
        filename: "notes.docx",
        dataUrl: "data:text/plain;base64,QkJC",
      },
    ];

    const files = await prepareOutgoingFiles(attachments);

    expect(files).toEqual([
      { mime: "image/png", url: "data:image/png;base64,AAAA", filename: "photo.png" },
      { mime: "text/plain", url: "data:text/plain;base64,QkJC", filename: "notes.docx" },
    ]);
  });
});

describe("video frames", () => {
  it("lets the page's own video reader load local media", async () => {
    // The reader gets a data: URL; without media-src the page policy blocks it and every
    // video falls back to being sent as a file.
    const html = await readFile(join(process.cwd(), "index.html"), "utf8");

    expect(html).toMatch(/media-src 'self' data: blob:/);
  });
});

describe("normalizeAttachment", () => {
  it("gives older drafts without a kind the right one", () => {
    const attachment = normalizeAttachment({
      id: "a",
      mime: "application/pdf",
      filename: "report.pdf",
      dataUrl: "data:application/pdf;base64,AAAA",
    });

    expect(attachment?.kind).toBe("document");
    expect(normalizeAttachment({ id: "a" })).toBeNull();
  });
});
