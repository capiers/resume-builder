import type { TailoredResume } from "../schemas/tailored";

export interface LayoutLint {
  warnings: string[];
  pageEstimate: number;
  lineCount: number;
}

export function layoutLint(text: string, targetLength: TailoredResume["targetLength"]): LayoutLint {
  const warnings: string[] = [];
  const lines = text.split("\n");
  const charLines = lines.reduce((sum, l) => sum + Math.max(1, Math.ceil(l.length / 95)), 0);
  const pageEstimate = Math.max(1, Math.ceil(charLines / 48));
  const limit = targetLength === "one_page" ? 1 : targetLength === "two_page" ? 2 : Number.MAX_SAFE_INTEGER;
  if (pageEstimate > limit) {
    warnings.push(`Estimated ${pageEstimate} page(s); the ${targetLength.replace("_", "-")} target allows ${limit}.`);
  }
  lines.forEach((line, i) => {
    const next = lines[i + 1];
    if (/^[A-Z][A-Z &/-]{3,}$/.test(line.trim()) && (!next || !next.trim())) {
      warnings.push(`Heading "${line.trim()}" is followed by a blank line (orphan heading).`);
    }
    if (line.length > 160) {
      warnings.push(`Line ${i + 1} is ${line.length} characters and may wrap awkwardly in ATS parsers.`);
    }
  });
  return { warnings: [...new Set(warnings)], pageEstimate, lineCount: charLines };
}

function contactLine(resume: TailoredResume): string {
  return [resume.identity.email, resume.identity.phone, resume.identity.location, ...resume.identity.links]
    .filter(Boolean)
    .join(" | ");
}

/**
 * Markdown export is the document the user sends to an employer, so it contains
 * only resume content. Coverage gaps are surfaced through the API and UI instead.
 */
export function renderMarkdown(resume: TailoredResume, options: { includeGaps?: boolean } = {}): string {
  const out: string[] = [];
  out.push(`# ${resume.identity.name || "Candidate"}`);
  if (resume.identity.headline) out.push(`**${resume.identity.headline}**`);
  const contact = contactLine(resume);
  if (contact) out.push(contact);
  out.push("");

  if (resume.summary.text) {
    out.push("## Summary", "", resume.summary.text, "");
  }

  if (resume.skills.length) {
    out.push("## Skills", "", resume.skills.join(", "), "");
  }

  if (resume.roles.length) {
    out.push("## Experience", "");
    for (const role of resume.roles) {
      const header = [role.title, role.organization].filter(Boolean).join(" - ");
      out.push(`### ${header}`);
      const meta = [role.dates, role.location].filter(Boolean).join(" | ");
      if (meta) out.push(`*${meta}*`);
      out.push("");
      for (const bullet of role.bullets) out.push(`- ${bullet.text}`);
      out.push("");
    }
  }

  if (resume.education.length) {
    out.push("## Education", "");
    for (const edu of resume.education) out.push(`- ${edu}`);
    out.push("");
  }
  if (resume.certifications.length) {
    out.push("## Certifications", "");
    for (const cert of resume.certifications) out.push(`- ${cert}`);
    out.push("");
  }

  if (options.includeGaps && resume.gaps.length) {
    out.push("## Coverage gaps (not included in the resume)", "");
    for (const gap of resume.gaps) out.push(`- ${gap.requirement}: ${gap.prompt}`);
    out.push("");
  }
  return `${out.join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`;
}

export function renderPlainText(resume: TailoredResume): string {
  const out: string[] = [];
  out.push((resume.identity.name || "CANDIDATE").toUpperCase());
  if (resume.identity.headline) out.push(resume.identity.headline);
  const contact = contactLine(resume);
  if (contact) out.push(contact);
  out.push("");

  const section = (title: string) => {
    out.push(title.toUpperCase());
    out.push("-".repeat(title.length));
  };

  if (resume.summary.text) {
    section("Summary");
    out.push(resume.summary.text, "");
  }
  if (resume.skills.length) {
    section("Skills");
    out.push(resume.skills.join(", "), "");
  }
  if (resume.roles.length) {
    section("Experience");
    for (const role of resume.roles) {
      out.push([role.title, role.organization].filter(Boolean).join(" - "));
      const meta = [role.dates, role.location].filter(Boolean).join(" | ");
      if (meta) out.push(meta);
      for (const bullet of role.bullets) out.push(`- ${bullet.text}`);
      out.push("");
    }
  }
  if (resume.education.length) {
    section("Education");
    for (const edu of resume.education) out.push(`- ${edu}`);
    out.push("");
  }
  if (resume.certifications.length) {
    section("Certifications");
    for (const cert of resume.certifications) out.push(`- ${cert}`);
    out.push("");
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

/** DOCX via the `docx` package: single-column, no tables or text boxes (ATS-safe). */
export async function renderDocx(resume: TailoredResume): Promise<Buffer> {
  const { Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType } = await import("docx");
  const children: InstanceType<typeof Paragraph>[] = [];

  children.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: resume.identity.name || "Candidate", bold: true, size: 32 })],
    }),
  );
  if (resume.identity.headline) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [new TextRun({ text: resume.identity.headline, size: 22 })],
      }),
    );
  }
  const contact = contactLine(resume);
  if (contact) {
    children.push(
      new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: contact, size: 18 })] }),
    );
  }

  const heading = (text: string) =>
    new Paragraph({
      heading: HeadingLevel.HEADING_2,
      spacing: { before: 240, after: 80 },
      children: [new TextRun({ text: text.toUpperCase(), bold: true, size: 22 })],
    });

  if (resume.summary.text) {
    children.push(heading("Summary"), new Paragraph({ children: [new TextRun(resume.summary.text)] }));
  }
  if (resume.skills.length) {
    children.push(heading("Skills"), new Paragraph({ children: [new TextRun(resume.skills.join(", "))] }));
  }
  if (resume.roles.length) {
    children.push(heading("Experience"));
    for (const role of resume.roles) {
      children.push(
        new Paragraph({
          spacing: { before: 120 },
          children: [
            new TextRun({ text: role.title, bold: true }),
            new TextRun({ text: role.organization ? ` - ${role.organization}` : "" }),
          ],
        }),
      );
      const meta = [role.dates, role.location].filter(Boolean).join(" | ");
      if (meta) children.push(new Paragraph({ children: [new TextRun({ text: meta, italics: true })] }));
      for (const bullet of role.bullets) {
        children.push(new Paragraph({ text: bullet.text, bullet: { level: 0 } }));
      }
    }
  }
  if (resume.education.length) {
    children.push(heading("Education"));
    for (const edu of resume.education) children.push(new Paragraph({ text: edu, bullet: { level: 0 } }));
  }
  if (resume.certifications.length) {
    children.push(heading("Certifications"));
    for (const cert of resume.certifications) children.push(new Paragraph({ text: cert, bullet: { level: 0 } }));
  }

  const doc = new Document({ sections: [{ properties: {}, children }] });
  return Packer.toBuffer(doc);
}

/** PDF via pdf-lib with a standard font and single column. */
export async function renderPdf(resume: TailoredResume): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 612;
  const pageHeight = 792;
  const margin = 54;
  const maxWidth = pageWidth - margin * 2;

  let page = doc.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;

  const write = (text: string, opts: { size?: number; useBold?: boolean; indent?: number; gap?: number } = {}) => {
    const size = opts.size ?? 10;
    const f = opts.useBold ? bold : font;
    const indent = opts.indent ?? 0;
    const words = text.split(/\s+/);
    let line = "";
    const flush = () => {
      if (!line) return;
      if (y < margin + size) {
        page = doc.addPage([pageWidth, pageHeight]);
        y = pageHeight - margin;
      }
      page.drawText(line, { x: margin + indent, y, size, font: f, color: rgb(0.1, 0.1, 0.1) });
      y -= size + 3;
      line = "";
    };
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      const width = f.widthOfTextAtSize(candidate, size);
      if (width > maxWidth - indent) {
        flush();
        line = word;
      } else {
        line = candidate;
      }
    }
    flush();
    y -= opts.gap ?? 0;
  };

  write(resume.identity.name || "Candidate", { size: 18, useBold: true, gap: 2 });
  if (resume.identity.headline) write(resume.identity.headline, { size: 11, gap: 2 });
  const contact = contactLine(resume);
  if (contact) write(contact, { size: 9, gap: 8 });

  const section = (title: string) => {
    if (y < margin + 40) {
      page = doc.addPage([pageWidth, pageHeight]);
      y = pageHeight - margin;
    }
    y -= 4;
    write(title.toUpperCase(), { size: 11, useBold: true, gap: 4 });
  };

  if (resume.summary.text) {
    section("Summary");
    write(resume.summary.text, { gap: 4 });
  }
  if (resume.skills.length) {
    section("Skills");
    write(resume.skills.join(", "), { gap: 4 });
  }
  if (resume.roles.length) {
    section("Experience");
    for (const role of resume.roles) {
      write([role.title, role.organization].filter(Boolean).join(" - "), { size: 11, useBold: true });
      const meta = [role.dates, role.location].filter(Boolean).join(" | ");
      if (meta) write(meta, { size: 9 });
      for (const bullet of role.bullets) write(`- ${bullet.text}`, { indent: 10, gap: 1 });
      y -= 4;
    }
  }
  if (resume.education.length) {
    section("Education");
    for (const edu of resume.education) write(edu, { indent: 0 });
  }
  if (resume.certifications.length) {
    section("Certifications");
    for (const cert of resume.certifications) write(cert);
  }

  return doc.save();
}

export type RenderFormat = "md" | "txt" | "docx" | "pdf";

export async function render(
  resume: TailoredResume,
  format: RenderFormat,
): Promise<{ body: string | Buffer | Uint8Array; contentType: string; filename: string }> {
  const slug = (resume.identity.name || "resume").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  switch (format) {
    case "md":
      return { body: renderMarkdown(resume), contentType: "text/markdown; charset=utf-8", filename: `${slug}.md` };
    case "txt":
      return { body: renderPlainText(resume), contentType: "text/plain; charset=utf-8", filename: `${slug}.txt` };
    case "docx":
      return {
        body: await renderDocx(resume),
        contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        filename: `${slug}.docx`,
      };
    case "pdf":
      return { body: await renderPdf(resume), contentType: "application/pdf", filename: `${slug}.pdf` };
  }
}
