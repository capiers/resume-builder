import type { TailoredResume } from "../schemas/tailored";
import { INK, MUTED, accentHex, parseAccent, styleWithOverrides } from "./resume-styles";
import { planResume } from "./render-plan";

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
 *
 * Every renderer walks `planResume` rather than the resume's own fields, so the order,
 * headings and sections the user arranged in the editor are exactly what prints.
 */
export function renderMarkdown(resume: TailoredResume, options: { includeGaps?: boolean } = {}): string {
  const plan = planResume(resume);
  const out: string[] = [];
  out.push(`# ${plan.name || "Candidate"}`);
  if (plan.headline) out.push(`**${plan.headline}**`);
  if (plan.contact.length) out.push(plan.contact.join(" | "));
  out.push("");

  for (const block of plan.blocks) {
    out.push(`## ${block.title}`, "");
    if (block.kind === "summary") {
      out.push(block.text, "");
    } else if (block.kind === "skills" || block.kind === "inline") {
      out.push(block.items.join(", "), "");
    } else if (block.kind === "bullets") {
      for (const item of block.items) out.push(`- ${item}`);
      out.push("");
    } else {
      for (const role of block.roles) {
        const header = [role.title, role.organization].filter(Boolean).join(" - ");
        out.push(`### ${header}`);
        const meta = [role.dates, role.location].filter(Boolean).join(" | ");
        if (meta) out.push(`*${meta}*`);
        out.push("");
        for (const bullet of role.bullets) out.push(`- ${bullet.text}`);
        out.push("");
      }
    }
  }

  if (options.includeGaps && resume.gaps.length) {
    out.push("## Coverage gaps (not included in the resume)", "");
    for (const gap of resume.gaps) out.push(`- ${gap.requirement}: ${gap.prompt}`);
    out.push("");
  }
  return `${out.join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`;
}

export function renderPlainText(resume: TailoredResume): string {
  const plan = planResume(resume);
  const out: string[] = [];
  out.push((plan.name || "CANDIDATE").toUpperCase());
  if (plan.headline) out.push(plan.headline);
  if (plan.contact.length) out.push(plan.contact.join(" | "));
  out.push("");

  const section = (title: string) => {
    out.push(title.toUpperCase());
    out.push("-".repeat(title.length));
  };

  for (const block of plan.blocks) {
    section(block.title);
    if (block.kind === "summary") {
      out.push(block.text);
      out.push("");
    } else if (block.kind === "skills" || block.kind === "inline") {
      out.push(block.items.join(", "));
      out.push("");
    } else if (block.kind === "bullets") {
      for (const item of block.items) out.push(`- ${item}`);
      out.push("");
    } else {
      for (const role of block.roles) {
        out.push([role.title, role.organization].filter(Boolean).join(" - "));
        const meta = [role.dates, role.location].filter(Boolean).join(" | ");
        if (meta) out.push(meta);
        for (const bullet of role.bullets) out.push(`- ${bullet.text}`);
        out.push("");
      }
    }
  }

  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}
/** DOCX: one template-driven single-column layout. No tables or text boxes (ATS-safe). */
export async function renderDocx(resume: TailoredResume): Promise<Buffer> {
  const { Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType, BorderStyle } = await import("docx");
  const spec = styleWithOverrides(resume.style, {
    accent: resume.accent,
    density: resume.density,
    fontScale: resume.fontScale,
  });
  const accent = accentHex(resume.accent);
  const serif = spec.font === "serif" ? "Georgia" : "Calibri";
  const children: InstanceType<typeof Paragraph>[] = [];
  const align = spec.centeredHeader ? AlignmentType.CENTER : AlignmentType.LEFT;

  children.push(
    new Paragraph({
      alignment: align,
      spacing: { after: 40 },
      children: [
        new TextRun({ text: resume.identity.name || "Candidate", bold: true, size: spec.nameSize, font: serif }),
      ],
    }),
  );
  if (resume.identity.headline) {
    children.push(
      new Paragraph({
        alignment: align,
        spacing: { after: 20 },
        children: [new TextRun({ text: resume.identity.headline, size: spec.headlineSize, font: serif, color: "4A4D59" })],
      }),
    );
  }
  const contact = contactLine(resume);
  if (contact) {
    children.push(
      new Paragraph({
        alignment: align,
        children: [new TextRun({ text: contact, size: spec.contactSize, font: serif, color: "4A4D59" })],
      }),
    );
  }

  const heading = (text: string) =>
    new Paragraph({
      heading: HeadingLevel.HEADING_2,
      spacing: { before: spec.spaceBeforeSection, after: spec.spaceAfterSection },
      border: spec.sectionRule
        ? { bottom: { style: BorderStyle.SINGLE, size: 6, color: spec.accentHeadings ? accent : "12131A", space: 2 } }
        : undefined,
      children: [
        new TextRun({
          text: spec.headingTransform === "upper" ? text.toUpperCase() : text,
          bold: true,
          size: spec.sectionSize,
          font: serif,
          color: spec.accentHeadings ? accent : "12131A",
        }),
      ],
    });

  const body = (text: string, options: { bold?: boolean; italics?: boolean; bullet?: boolean } = {}) =>
    new Paragraph({
      bullet: options.bullet ? { level: 0 } : undefined,
      spacing: { after: spec.lineGap >= 0 ? 20 : 0, line: 240 },
      children: [new TextRun({ text, bold: options.bold, italics: options.italics, size: spec.bodySize, font: serif })],
    });

  const plan = planResume(resume);
  for (const block of plan.blocks) {
    children.push(heading(block.title));
    if (block.kind === "summary") {
      children.push(body(block.text));
    } else if (block.kind === "skills") {
      children.push(body(block.items.join(", ")));
    } else if (block.kind === "inline") {
      children.push(body(block.items.join(", ")));
    } else if (block.kind === "bullets") {
      for (const item of block.items) children.push(body(item, { bullet: true }));
    } else {
      for (const role of block.roles) {
        children.push(
          new Paragraph({
            spacing: { before: 140, after: 0 },
            children: [
              new TextRun({ text: role.title, bold: true, size: spec.bodySize, font: serif }),
              new TextRun({ text: role.organization ? ` — ${role.organization}` : "", size: spec.bodySize, font: serif }),
            ],
          }),
        );
        const meta = [role.dates, role.location].filter(Boolean).join("  ·  ");
        if (meta) children.push(body(meta, { italics: true }));
        for (const bullet of role.bullets) children.push(body(bullet.text, { bullet: true }));
      }
    }
  }

  const doc = new Document({
    sections: [
      {
        properties: {
          page: { margin: { top: spec.margin * 20, bottom: spec.margin * 20, left: spec.margin * 20, right: spec.margin * 20 } },
        },
        children,
      },
    ],
  });
  return Packer.toBuffer(doc);
}

/** PDF via pdf-lib: template-driven, single column, embedded standard fonts. */
export async function renderPdf(resume: TailoredResume): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  const spec = styleWithOverrides(resume.style, {
    accent: resume.accent,
    density: resume.density,
    fontScale: resume.fontScale,
  });
  const accentRgb = parseAccent(resume.accent);
  const font =
    spec.font === "serif"
      ? await doc.embedFont(StandardFonts.TimesRoman)
      : await doc.embedFont(StandardFonts.Helvetica);
  const bold =
    spec.font === "serif"
      ? await doc.embedFont(StandardFonts.TimesRomanBold)
      : await doc.embedFont(StandardFonts.HelveticaBold);
  const inkColor = rgb(INK.r, INK.g, INK.b);
  const mutedColor = rgb(MUTED.r, MUTED.g, MUTED.b);
  const accentColor = rgb(accentRgb.r, accentRgb.g, accentRgb.b);

  const pageWidth = 612;
  const pageHeight = 792;
  const margin = spec.margin;
  const maxWidth = pageWidth - margin * 2;

  let page = doc.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;

  const write = (
    text: string,
    opts: { size?: number; useBold?: boolean; indent?: number; gap?: number; color?: typeof inkColor; center?: boolean } = {},
  ) => {
    const size = opts.size ?? spec.bodySize / 2;
    const f = opts.useBold ? bold : font;
    const indent = opts.indent ?? 0;
    const words = text.split(/\s+/).filter(Boolean);

    const drawLine = (line: string) => {
      if (!line) return;
      if (y < margin + size) {
        page = doc.addPage([pageWidth, pageHeight]);
        y = pageHeight - margin;
      }
      const width = f.widthOfTextAtSize(line, size);
      const x = opts.center ? Math.max(margin, (pageWidth - width) / 2) : margin + indent;
      page.drawText(line, { x, y, size, font: f, color: opts.color ?? inkColor });
      y -= size + 3 + Math.max(-1, spec.lineGap / 2);
    };

    let line = "";
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (f.widthOfTextAtSize(candidate, size) > maxWidth - indent) {
        drawLine(line);
        line = word;
      } else {
        line = candidate;
      }
    }
    drawLine(line);
    y -= opts.gap ?? 0;
  };

  const centered = spec.centeredHeader;
  write(resume.identity.name || "Candidate", { size: spec.nameSize / 2, useBold: true, gap: 2, center: centered });
  if (resume.identity.headline) {
    write(resume.identity.headline, { size: spec.headlineSize / 2, gap: 2, color: mutedColor, center: centered });
  }
  const contact = contactLine(resume);
  if (contact) write(contact, { size: spec.contactSize / 2, gap: 8, color: mutedColor, center: centered });

  const section = (title: string) => {
    if (y < margin + 40) {
      page = doc.addPage([pageWidth, pageHeight]);
      y = pageHeight - margin;
    }
    y -= spec.spaceAfterSection / 6;
    const label = spec.headingTransform === "upper" ? title.toUpperCase() : title;
    write(label, {
      size: spec.sectionSize / 2,
      useBold: true,
      gap: spec.spaceAfterSection / 10,
      color: spec.accentHeadings ? accentColor : inkColor,
    });
    if (spec.sectionRule) {
      // A hairline rule under the heading, the one visual flourish every template keeps.
      const lineY = y + spec.sectionSize / 2 - 1;
      page.drawLine({
        start: { x: margin, y: lineY },
        end: { x: pageWidth - margin, y: lineY },
        thickness: 0.8,
        color: spec.accentHeadings ? accentColor : inkColor,
      });
      y -= 4;
    }
  };

  const plan = planResume(resume);
  for (const block of plan.blocks) {
    section(block.title);
    if (block.kind === "summary") {
      write(block.text, { gap: 4 });
    } else if (block.kind === "skills" || block.kind === "inline") {
      write(block.items.join(", "), { gap: 4 });
    } else if (block.kind === "bullets") {
      for (const item of block.items) write(`•  ${item}`, { indent: 8 });
      y -= 4;
    } else {
      for (const role of block.roles) {
        write([role.title, role.organization].filter(Boolean).join(" — "), { size: spec.bodySize / 2, useBold: true });
        const meta = [role.dates, role.location].filter(Boolean).join("  ·  ");
        if (meta) write(meta, { size: spec.contactSize / 2, color: mutedColor });
        for (const bullet of role.bullets) write(`•  ${bullet.text}`, { indent: 8, gap: 1 });
        y -= 4;
      }
    }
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
