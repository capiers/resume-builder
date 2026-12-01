import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { extractDocument } from "@/lib/ingest/extract";
import { parseResume } from "@/lib/workers/resume-parser";

/**
 * Reading a real file, at whatever length it is.
 *
 * A resume is routinely more than one page, and a CV can be a dozen. Extraction must return
 * all of it: nothing here caps the page count, and no page may be dropped silently.
 */

/** Build a real PDF with one line per entry, spread over as many pages as asked. */
async function makePdf(pages: string[][]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.TimesRoman);
  for (const lines of pages) {
    const page = doc.addPage([612, 792]);
    let y = 740;
    for (const line of lines) {
      page.drawText(line, { x: 60, y, size: 11, font });
      y -= 20;
    }
  }
  return new Uint8Array(await doc.save());
}

describe("reading a multi-page document", () => {
  it("reads every page, not just the first", async () => {
    const pages = [
      ["Jordan Ellis", "jordan@example.com", "EXPERIENCE"],
      ["Staff Engineer, Northwind Payments", "Mar 2021 - Present", "- Led migration cutting p99 from 840ms to 210ms"],
      ["Software Engineer, Acme Commerce", "Jun 2017 - Feb 2021", "- Rebuilt the fraud scoring pipeline"],
      ["Senior Engineer, Bluepeak Labs", "Jan 2015 - May 2017", "- Reduced incidents by 40 percent"],
      ["SKILLS", "TypeScript, Kafka, PostgreSQL"],
      ["EDUCATION", "BSc Computer Science, University of Washington, 2014"],
    ];
    const extracted = await extractDocument({ bytes: await makePdf(pages), filename: "resume.pdf" });

    // It reports how much it read, and finds roles written across several pages.
    expect(extracted.diagnostics.join(" ")).toContain(`extracted ${pages.length} page(s)`);
    const parsed = parseResume({ text: extracted.text, sourceLabel: extracted.sourceLabel });
    expect(parsed.roles).toHaveLength(3);
    expect(parsed.roles.map((r) => r.title)).toEqual(["Staff Engineer", "Software Engineer", "Senior Engineer"]);

    // The last page is present, which is what a page cap would have dropped.
    expect(extracted.text).toContain("Washington");
    expect(extracted.text).toContain("Bluepeak");
  });

  it("does not warn about a long document that was read perfectly well", async () => {
    // One short line per page is normal for a sparse CV; it is not a scan.
    const pages = Array.from({ length: 9 }, (_, i) => [`Section ${i + 1}`, `Detail line number ${i + 1}`]);
    const extracted = await extractDocument({ bytes: await makePdf(pages), filename: "cv.pdf" });

    expect(extracted.diagnostics).toContain("pdf: extracted 9 page(s)");
    expect(extracted.diagnostics.join(" ")).not.toMatch(/scan|unusually little/i);
  });

  it("still warns when a PDF has almost no readable text", async () => {
    // A page with nothing drawn on it: the practical equivalent of a scan.
    const extracted = await extractDocument({ bytes: await makePdf([[]]), filename: "scan.pdf" });
    expect(extracted.diagnostics.join(" ")).toMatch(/almost no text/i);
  });

  it("reads pasted text of any length without truncating", async () => {
    const long = Array.from({ length: 400 }, (_, i) => `Line ${i + 1} of a long pasted resume`).join("\n");
    const extracted = await extractDocument({ rawText: long });

    expect(extracted.format).toBe("text");
    expect(extracted.text).toContain("Line 1 of a long pasted resume");
    expect(extracted.text).toContain("Line 400 of a long pasted resume");
    expect(extracted.text.length).toBe(long.length);
  });
});
