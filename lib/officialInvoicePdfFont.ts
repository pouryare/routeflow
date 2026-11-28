import { deflatePdfStream, type writePdf } from "@/lib/receiptPdf";

type PdfObjects = Parameters<typeof writePdf>[0];
const fontName = "/Vazirmatn-Regular";
const hex16 = (n: number) => n.toString(16).padStart(4, "0");

function unicodeHex(text: string): string {
  return text.split("").map((unit) => hex16(unit.charCodeAt(0))).join("");
}

/** Vazirmatn Regular ships with a format 4 Unicode cmap. Read it from the embedded TTF. */
function glyphLookup(font: Uint8Array): (code: number) => number {
  const data = new DataView(font.buffer, font.byteOffset, font.byteLength);
  const ushort = (offset: number) => data.getUint16(offset);
  const tags = data.getUint16(4);
  let cmap = 0;
  for (let i = 0; i < tags; i++) {
    const record = 12 + i * 16;
    if (data.getUint32(record) === 0x636d6170) cmap = data.getUint32(record + 8);
  }
  if (!cmap) throw new Error("Invoice font is missing its character map");
  const tables = ushort(cmap + 2);
  for (let i = 0; i < tables; i++) {
    const record = cmap + 4 + i * 8;
    const platform = ushort(record);
    const encoding = ushort(record + 2);
    if (platform !== 0 && !(platform === 3 && encoding === 1)) continue;
    const offset = cmap + data.getUint32(record + 4);
    if (ushort(offset) !== 4) continue;
    const length = ushort(offset + 2);
    const count = ushort(offset + 6) / 2;
    const end = offset + 14;
    const start = end + 2 * (count + 1);
    const delta = start + 2 * count;
    const range = delta + 2 * count;
    return (code) => {
      for (let segment = 0; segment < count; segment++) {
        const i = 2 * segment;
        if (code > ushort(end + i)) continue;
        const first = ushort(start + i);
        if (code < first) return 0;
        const adjustment = data.getInt16(delta + i);
        const shift = ushort(range + i);
        if (shift === 0) return (code + adjustment) & 0xffff;
        const position = range + i + shift + 2 * (code - first);
        if (position + 2 > offset + length) return 0;
        const glyph = ushort(position);
        return glyph ? (glyph + adjustment) & 0xffff : 0;
      }
      return 0;
    };
  }
  throw new Error("Invoice font has no supported Unicode character map");
}

/** Browser-shaped ink remains the visible layer. PDF text uses matching positions for
 *  selection and supplies logical Unicode for each drawn run. */
export function invoicePdfFont(bytes: Uint8Array) {
  const glyph = glyphLookup(bytes);
  const characters = new Map<string, number>();

  function text(value: string, x: number, y: number, fontSize: number, width: number): string {
    if (!value.trim() || width <= 0) return "";
    const codes = Array.from(value, (character) => {
      const existing = characters.get(character);
      if (existing !== undefined) return hex16(existing);
      const cid = characters.size + 1;
      characters.set(character, cid);
      return hex16(cid);
    });

    // Set the horizontal advance to match the ink measured by the browser.
    const scale = 200 * width / (codes.length * fontSize);
    return `/Span << /ActualText <feff${unicodeHex(value)}> >> BDC\n` +
      `BT /InvoiceFont ${fontSize.toFixed(2)} Tf 3 Tr ${scale.toFixed(2)} Tz ` +
      `1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm <${codes.join("")}> Tj ET\nEMC\n`;
  }

  async function objects(start: number): Promise<PdfObjects> {
    const font = await deflatePdfStream(bytes);
    const map = new Uint8Array((characters.size + 1) * 2);
    const mapView = new DataView(map.buffer);
    const mappings: string[] = [];
    for (const [character, cid] of characters) {
      mapView.setUint16(cid * 2, glyph(character.codePointAt(0) ?? 0));
      mappings.push(`<${hex16(cid)}> <${unicodeHex(character)}>`);
    }
    const chunks: string[] = [];
    for (let i = 0; i < mappings.length; i += 100) {
      const batch = mappings.slice(i, i + 100);
      chunks.push(`${batch.length} beginbfchar\n${batch.join("\n")}\nendbfchar`);
    }
    const toUnicode = new TextEncoder().encode([
      "/CIDInit /ProcSet findresource begin", "12 dict begin", "begincmap",
      "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
      "/CMapName /InvoiceUnicode def", "/CMapType 2 def",
      "1 begincodespacerange", "<0000> <ffff>", "endcodespacerange",
      ...chunks,
      "endcmap", "CMapName currentdict /CMap defineresource pop", "end", "end",
    ].join("\n"));
    return [
      `<< /Type /Font /Subtype /Type0 /BaseFont ${fontName} /Encoding /Identity-H /DescendantFonts [${start + 1} 0 R] /ToUnicode ${start + 5} 0 R >>`,
      `<< /Type /Font /Subtype /CIDFontType2 /BaseFont ${fontName} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${start + 2} 0 R /CIDToGIDMap ${start + 4} 0 R /DW 500 >>`,
      `<< /Type /FontDescriptor /FontName ${fontName} /Flags 4 /FontBBox [-481 -558 1423 1057] /ItalicAngle 0 /Ascent 1026 /Descent -537 /CapHeight 700 /StemV 80 /FontFile2 ${start + 3} 0 R >>`,
      { head: `<< /Filter /FlateDecode /Length ${font.length} /Length1 ${bytes.length} >>`, body: font },
      { head: `<< /Length ${map.length} >>`, body: map },
      { head: `<< /Length ${toUnicode.length} >>`, body: toUnicode },
    ];
  }

  return { text, objects };
}
