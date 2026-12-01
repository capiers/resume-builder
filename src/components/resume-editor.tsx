"use client";

import { useMemo, useState } from "react";
import type { ResumeSectionKey, TailoredResume } from "@/lib/schemas/tailored";
import { SECTION_TITLES } from "@/lib/schemas/tailored";
import { Tip } from "@/components/tip";
import type { ResumeEditDraft } from "@/lib/workers/resume-editor";
import { planResume } from "@/lib/workers/render-plan";


/**
 * The built-in resume editor.
 *
 * Its structure mirrors exactly what the exporters can print: a fixed set of section keys
 * plus user-named custom sections. Nothing arranged here is unrepresentable in the PDF,
 * DOCX, TXT and Markdown output, because all four are drawn from the same render plan this
 * editor previews. Presentation choices (order, headings, accent, density) are kept apart
 * from wording, so changing them is never confused with the user asserting a fact.
 */

const INLINE_HINT: Partial<Record<ResumeSectionKey, string>> = {
  education: "One entry per line, e.g. BSc Computer Science, University of Washington, 2014",
  languages: "One per line, e.g. German (B2)",
  skills: "Comma-separated. Put the most job-relevant first.",
  certifications: "One per line.",
  projects: "One per line.",
  awards: "One per line.",
  publications: "One per line.",
};

const DENSITY_LABEL = { tight: "Tight", normal: "Normal", airy: "Airy" } as const;

const EMPTY_IDENTITY = { name: "", headline: "", email: "", phone: "", location: "", links: [] as string[] };

const ALL_SECTIONS = [
  "summary",
  "experience",
  "skills",
  "education",
  "certifications",
  "projects",
  "awards",
  "publications",
  "languages",
] as const;

const EXTRA_KEYS = ["projects", "awards", "publications", "languages"] as const;

function linesToList(value: string): string[] {
  return value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

export function ResumeEditor({
  draft,
  onChange,
  onSave,
  onCancel,
  saving,
  error,
}: {
  draft: ResumeEditDraft;
  onChange: (next: ResumeEditDraft) => void;
  onSave: () => void;
  onCancel: () => void;
  saving: boolean;
  error: string | null;
}) {
  const [tab, setTab] = useState<"content" | "layout" | "design">("content");
  const [newSectionTitle, setNewSectionTitle] = useState("");

  function update(patch: Partial<ResumeEditDraft>) {
    onChange({ ...draft, ...patch });
  }

  function updateRole(
    sourceRoleId: string,
    patch: Partial<{ title: string; organization: string; location: string; dates: string }>,
  ) {
    update({
      roles: draft.roles.map((role) => (role.sourceRoleId === sourceRoleId ? { ...role, ...patch } : role)),
    });
  }

  function updateBullet(sourceRoleId: string, index: number, text: string) {
    update({
      roles: draft.roles.map((role) => {
        if (role.sourceRoleId !== sourceRoleId) return role;
        const bullets = [...role.bullets];
        bullets[index] = { ...bullets[index]!, text };
        return { ...role, bullets };
      }),
    });
  }

  function addBullet(sourceRoleId: string) {
    update({
      roles: draft.roles.map((role) =>
        role.sourceRoleId === sourceRoleId ? { ...role, bullets: [...role.bullets, { text: "" }] } : role,
      ),
    });
  }

  function removeBullet(sourceRoleId: string, index: number) {
    update({
      roles: draft.roles.map((role) =>
        role.sourceRoleId === sourceRoleId
          ? { ...role, bullets: role.bullets.filter((_, i) => i !== index) }
          : role,
      ),
    });
  }

  function moveSection(index: number, direction: -1 | 1) {
    const next = [...draft.sectionOrder];
    const target = index + direction;
    if (target < 0 || target >= next.length) return;
    const moved = next[index]!;
    next[index] = next[target]!;
    next[target] = moved;
    update({ sectionOrder: next });
  }

  function hideSection(key: string) {
    update({ sectionOrder: draft.sectionOrder.filter((entry) => entry !== key) });
  }

  const titleFor = (key: string): string => {
    // Accept the plan's "custom:<id>" form as well as a bare id.
    const id = key.startsWith("custom:") ? key.slice("custom:".length) : key;
    const override = draft.sectionTitles[key];
    if (override && override.trim()) return override.trim();
    const custom = draft.customSections.find((section) => section.id === id);
    if (custom) return custom.title || "Section";
    return SECTION_TITLES[id as ResumeSectionKey] ?? id;
  };

  // Which sections hold content but are currently hidden. Derived from the same plan the
  // exporters use, so the editor cannot disagree with what will actually print — including
  // custom sections, which a second hand-written rule here used to miss.
  const hiddenKeys = useMemo(() => {
    const preview = {
      identity: { ...EMPTY_IDENTITY, name: draft.identity.name, headline: draft.identity.headline },
      summary: { text: draft.summary, provenanceIds: [] },
      skills: draft.skills,
      education: draft.education,
      certifications: draft.certifications,
      roles: draft.roles.map((role, roleIndex) => ({
        sourceRoleId: role.sourceRoleId,
        title: role.title,
        organization: role.organization,
        location: role.location || undefined,
        dates: role.dates || undefined,
        relevance: 1,
        provenanceIds: [],
        edited: true,
        bullets: role.bullets.map((bullet, index) => ({
          id: bullet.id ?? `${role.sourceRoleId}.draft${roleIndex}.${index}`,
          text: bullet.text,
          sourceBulletIds: [bullet.id ?? "draft"],
          provenanceIds: ["draft"],
          requirementIds: [],
          edited: true,
        })),
      })),
      extras: { ...draft.extras },
      sectionOrder: draft.sectionOrder,
      customSections: draft.customSections.map((section) => ({ ...section, items: section.items.filter(Boolean) })),
      sectionTitles: draft.sectionTitles,
    } as unknown as TailoredResume;
    return planResume(preview).hidden;
  }, [draft]);

  function addCustomSection() {
    const title = newSectionTitle.trim();
    if (!title) return;
    const id = `custom-${Date.now().toString(36)}`;
    update({
      customSections: [...draft.customSections, { id, title, items: [""] }],
      sectionOrder: [...draft.sectionOrder, id],
    });
    setNewSectionTitle("");
  }

  function updateCustomSection(id: string, patch: Partial<{ title: string; items: string[] }>) {
    update({
      customSections: draft.customSections.map((section) => (section.id === id ? { ...section, ...patch } : section)),
    });
  }

  function removeCustomSection(id: string) {
    update({
      customSections: draft.customSections.filter((section) => section.id !== id),
      sectionOrder: draft.sectionOrder.filter((entry) => entry !== id),
    });
  }

  return (
    <div className="editor">
      <div className="tabs" role="tablist" aria-label="Editor sections">
        {(
          [
            ["content", "Content"],
            ["layout", "Sections & order"],
            ["design", "Design"],
          ] as const
        ).map(([key, label], index, all) => (
          <button
            key={key}
            id={`editor-tab-${key}`}
            type="button"
            role="tab"
            aria-selected={tab === key}
            aria-controls="editor-panel"
            tabIndex={tab === key ? 0 : -1}
            className={`tab ${tab === key ? "active" : ""}`}
            onClick={() => setTab(key)}
            onKeyDown={(event) => {
              // Roving focus, matching the pattern used by the document tabs.
              const next =
                event.key === "ArrowRight"
                  ? all[(index + 1) % all.length]![0]
                  : event.key === "ArrowLeft"
                    ? all[(index - 1 + all.length) % all.length]![0]
                    : event.key === "Home"
                      ? all[0]![0]
                      : event.key === "End"
                        ? all[all.length - 1]![0]
                        : undefined;
              if (!next) return;
              event.preventDefault();
              setTab(next);
              document.getElementById(`editor-tab-${next}`)?.focus();
            }}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="editor-body" id="editor-panel" role="tabpanel" aria-labelledby={`editor-tab-${tab}`} tabIndex={0}>
        {tab === "content" && (
          <div className="stack">
            <section className="card">
              <div className="card-head">
                <span className="card-title">Header</span>
              </div>
              <div className="edit-grid">
                <div>
                  <label className="label" htmlFor="edit-name">
                    Name
                  </label>
                  <input
                    id="edit-name"
                    type="text"
                    value={draft.identity.name}
                    onChange={(event) => update({ identity: { ...draft.identity, name: event.target.value } })}
                  />
                </div>
                <div>
                  <label className="label" htmlFor="edit-headline">
                    Headline
                  </label>
                  <input
                    id="edit-headline"
                    type="text"
                    value={draft.identity.headline}
                    onChange={(event) => update({ identity: { ...draft.identity, headline: event.target.value } })}
                  />
                </div>
              </div>
              <p className="hint" style={{ marginTop: 8 }}>
                Contact details come from your contact vault, so they are never sent to the model or
                retyped per application.
              </p>
            </section>

            {draft.sectionOrder.includes("summary") && (
              <section className="card">
                <div className="card-head">
                  <span className="card-title">{titleFor("summary")}</span>
                </div>
                <textarea
                  rows={4}
                  aria-label="Summary"
                  value={draft.summary}
                  onChange={(event) => update({ summary: event.target.value })}
                  placeholder="A short positioning statement, in your own words."
                />
              </section>
            )}

            {draft.sectionOrder.includes("experience") && (
              <section className="card">
                <div className="card-head">
                  <span className="card-title">{titleFor("experience")}</span>
                </div>
                {draft.roles.map((role) => (
                  <div className="doc-role" key={role.sourceRoleId}>
                    <div className="edit-grid">
                      <div>
                        <label className="label" htmlFor={`title-${role.sourceRoleId}`}>
                          Job title
                        </label>
                        <input
                          id={`title-${role.sourceRoleId}`}
                          type="text"
                          value={role.title}
                          onChange={(event) => updateRole(role.sourceRoleId, { title: event.target.value })}
                        />
                      </div>
                      <div>
                        <label className="label" htmlFor={`org-${role.sourceRoleId}`}>
                          Employer
                        </label>
                        <input
                          id={`org-${role.sourceRoleId}`}
                          type="text"
                          value={role.organization}
                          onChange={(event) => updateRole(role.sourceRoleId, { organization: event.target.value })}
                        />
                      </div>
                      <div>
                        <label className="label" htmlFor={`dates-${role.sourceRoleId}`}>
                          Dates
                        </label>
                        <input
                          id={`dates-${role.sourceRoleId}`}
                          type="text"
                          value={role.dates}
                          placeholder="Mar 2021 - Present"
                          onChange={(event) => updateRole(role.sourceRoleId, { dates: event.target.value })}
                        />
                      </div>
                      <div>
                        <label className="label" htmlFor={`loc-${role.sourceRoleId}`}>
                          Location
                        </label>
                        <input
                          id={`loc-${role.sourceRoleId}`}
                          type="text"
                          value={role.location}
                          onChange={(event) => updateRole(role.sourceRoleId, { location: event.target.value })}
                        />
                      </div>
                    </div>

                    <div className="stack-tight" style={{ marginTop: 10 }}>
                      {role.bullets.map((bullet, index) => (
                        <div key={bullet.id ?? `new-${index}`} className="edit-bullet">
                          <textarea
                            rows={2}
                            aria-label={`Achievement ${index + 1} at ${role.organization}`}
                            value={bullet.text}
                            onChange={(event) => updateBullet(role.sourceRoleId, index, event.target.value)}
                            placeholder="What you did, and the result."
                          />
                          <Tip label="Removes this achievement on save. Your profile is unchanged, so you can add it back.">
                            <button
                              type="button"
                              className="button ghost small"
                              aria-label={`Remove achievement ${index + 1}`}
                              onClick={() => removeBullet(role.sourceRoleId, index)}
                            >
                              ×
                            </button>
                          </Tip>
                        </div>
                      ))}
                      <Tip label="Adds an empty line to this role. Write it in your own words — it is recorded as your statement, not the model's.">
                        <button
                          type="button"
                          className="button secondary small"
                          onClick={() => addBullet(role.sourceRoleId)}
                        >
                          + Add an achievement
                        </button>
                      </Tip>
                    </div>
                  </div>
                ))}
              </section>
            )}

            {draft.customSections.map((section) => (
              <section className="card" key={section.id}>
                <div className="card-head">
                  <span className="card-title">{section.title || "Custom section"}</span>
                  <Tip label="Deletes this whole section, including its lines. Lifting the section out of the order is enough to hide it instead.">
                    <button
                      type="button"
                      className="button ghost small"
                      onClick={() => removeCustomSection(section.id)}
                    >
                      Remove section
                    </button>
                  </Tip>
                </div>
                <label className="label" htmlFor={`custom-title-${section.id}`}>
                  Section title
                </label>
                <input
                  id={`custom-title-${section.id}`}
                  type="text"
                  value={section.title}
                  onChange={(event) => updateCustomSection(section.id, { title: event.target.value })}
                />
                <label className="label" htmlFor={`custom-items-${section.id}`} style={{ marginTop: 8 }}>
                  Lines
                </label>
                <textarea
                  id={`custom-items-${section.id}`}
                  rows={4}
                  value={section.items.join("\n")}
                  onChange={(event) => updateCustomSection(section.id, { items: linesToList(event.target.value) })}
                  placeholder="One line per item."
                />
              </section>
            ))}

            {(["skills", "education", "certifications"] as const).map((key) =>
              draft.sectionOrder.includes(key) ? (
                <section className="card" key={key}>
                  <div className="card-head">
                    <span className="card-title">{titleFor(key)}</span>
                  </div>
                  <textarea
                    rows={key === "skills" ? 2 : 4}
                    aria-label={titleFor(key)}
                    value={
                      key === "skills"
                        ? draft.skills.join(", ")
                        : key === "education"
                          ? draft.education.join("\n")
                          : draft.certifications.join("\n")
                    }
                    onChange={(event) => {
                      const value = event.target.value;
                      if (key === "skills") {
                        update({
                          skills: value
                            .split(",")
                            .map((s) => s.trim())
                            .filter(Boolean),
                        });
                      } else if (key === "education") {
                        update({ education: linesToList(value) });
                      } else {
                        update({ certifications: linesToList(value) });
                      }
                    }}
                  />
                  <p className="hint" style={{ marginTop: 6 }}>
                    {INLINE_HINT[key]}
                  </p>
                </section>
              ) : null,
            )}

            {EXTRA_KEYS.map((key) =>
              draft.sectionOrder.includes(key) ? (
                <section className="card" key={key}>
                  <div className="card-head">
                    <span className="card-title">{titleFor(key)}</span>
                  </div>
                  <textarea
                    rows={3}
                    aria-label={titleFor(key)}
                    value={draft.extras[key].join("\n")}
                    onChange={(event) =>
                      update({ extras: { ...draft.extras, [key]: linesToList(event.target.value) } })
                    }
                  />
                  <p className="hint" style={{ marginTop: 6 }}>
                    {INLINE_HINT[key]}
                  </p>
                </section>
              ) : null,
            )}
          </div>
        )}

        {tab === "layout" && (
          <div className="stack">
            <section className="card">
              <div className="card-head">
                <span className="card-title">Section order</span>
              </div>
              <p className="hint mb-16">
                The document prints in this order. Hiding a section keeps its content, so you can bring
                it back without retyping anything.
              </p>
              <ol className="order-list">
                {draft.sectionOrder.map((key, index) => (
                  <li key={key}>
                    <span className="order-index">{index + 1}</span>
                    <span className="order-name">{titleFor(key)}</span>
                    <span className="row" style={{ gap: 4 }}>
                      <Tip label={`Moves ${titleFor(key)} one place earlier in the document.`}>
                        <button
                          type="button"
                          className="button ghost small"
                          aria-label={`Move ${titleFor(key)} up`}
                          disabled={index === 0}
                          onClick={() => moveSection(index, -1)}
                        >
                          ↑
                        </button>
                      </Tip>
                      <Tip label={`Moves ${titleFor(key)} one place later in the document.`}>
                        <button
                          type="button"
                          className="button ghost small"
                          aria-label={`Move ${titleFor(key)} down`}
                          disabled={index === draft.sectionOrder.length - 1}
                          onClick={() => moveSection(index, 1)}
                        >
                          ↓
                        </button>
                      </Tip>
                      <Tip label={`Stops ${titleFor(key)} printing, but keeps its content so you can bring it back without retyping.`}>
                        <button
                          type="button"
                          className="button ghost small"
                          aria-label={`Hide ${titleFor(key)}`}
                          onClick={() => hideSection(key)}
                        >
                          Hide
                        </button>
                      </Tip>
                    </span>
                  </li>
                ))}
              </ol>
            </section>

            {hiddenKeys.length > 0 && (
              <section className="card">
                <div className="card-head">
                  <span className="card-title">Hidden sections</span>
                </div>
                <p className="hint mb-16">These have content but will not print until you add them back.</p>
                <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                  {hiddenKeys.map((key) => (
                    <button
                      key={key}
                      type="button"
                      className="button secondary small"
                      onClick={() => update({ sectionOrder: [...draft.sectionOrder, key] })}
                    >
                      {/* A hidden custom section is keyed "custom:<id>"; show its real title. */}
                      + {titleFor(key.startsWith("custom:") ? key.slice("custom:".length) : key)}
                    </button>
                  ))}
                </div>
              </section>
            )}

            <section className="card">
              <div className="card-head">
                <span className="card-title">Add your own section</span>
              </div>
              <p className="hint mb-16">
                For anything the templates do not cover, such as speaking, volunteering or patents.
              </p>
              <div className="row" style={{ gap: 8 }}>
                <input
                  type="text"
                  aria-label="New section title"
                  value={newSectionTitle}
                  placeholder="Speaking"
                  onChange={(event) => setNewSectionTitle(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      addCustomSection();
                    }
                  }}
                  style={{ maxWidth: 240 }}
                />
                <Tip label="Adds a section with a title you choose. It prints in the order you place it, like any other.">
                  <button
                    type="button"
                    className="button secondary"
                    onClick={addCustomSection}
                    disabled={!newSectionTitle.trim()}
                  >
                    Add section
                  </button>
                </Tip>
              </div>
            </section>

            <section className="card">
              <div className="card-head">
                <span className="card-title">Rename headings</span>
              </div>
              <p className="hint mb-16">
                Rename Experience to Employment History, or any heading to the wording an employer expects.
              </p>
              {ALL_SECTIONS.map((key) => (
                <div key={key} className="row" style={{ gap: 8, marginBottom: 6 }}>
                  <label className="label" htmlFor={`rename-${key}`} style={{ width: 140, marginBottom: 0 }}>
                    {SECTION_TITLES[key]}
                  </label>
                  <input
                    id={`rename-${key}`}
                    type="text"
                    placeholder={SECTION_TITLES[key]}
                    value={draft.sectionTitles[key] ?? ""}
                    onChange={(event) =>
                      update({ sectionTitles: { ...draft.sectionTitles, [key]: event.target.value } })
                    }
                    style={{ maxWidth: 240 }}
                  />
                </div>
              ))}
            </section>
          </div>
        )}

        {tab === "design" && (
          <div className="stack">
            <section className="card">
              <div className="card-head">
                <span className="card-title">Density</span>
              </div>
              <p className="hint mb-16">
                Tighter spacing fits more on a page. Every option stays single-column and ATS-safe.
              </p>
              <div className="row" style={{ gap: 6 }}>
                {(["tight", "normal", "airy"] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    className={`button small ${draft.density === value ? "" : "secondary"}`}
                    aria-pressed={draft.density === value}
                    onClick={() => update({ density: value })}
                  >
                    {DENSITY_LABEL[value]}
                  </button>
                ))}
              </div>
            </section>

            <section className="card">
              <div className="card-head">
                <span className="card-title">Type size</span>
              </div>
              <label className="label" htmlFor="font-scale">
                {Math.round(draft.fontScale * 100)}%
              </label>
              <input
                id="font-scale"
                type="range"
                min={0.85}
                max={1.15}
                step={0.05}
                value={draft.fontScale}
                onChange={(event) => update({ fontScale: Number(event.target.value) })}
              />
              <p className="hint" style={{ marginTop: 6 }}>
                85% to 115%. Text never shrinks below a readable size.
              </p>
            </section>

            <section className="card">
              <div className="card-head">
                <span className="card-title">Accent colour</span>
              </div>
              <p className="hint mb-16">
                Used for headings and rules where the template has an accent.
              </p>
              <div className="row" style={{ gap: 8, alignItems: "center" }}>
                <input
                  type="color"
                  aria-label="Accent colour"
                  value={draft.accent ?? "#3c2bd9"}
                  onChange={(event) => update({ accent: event.target.value })}
                  style={{ width: 48, height: 34, padding: 2 }}
                />
                <code className="small">{draft.accent ?? "template default"}</code>
                {draft.accent && (
                  <Tip label="Goes back to the template's own colour.">
                    <button type="button" className="button ghost small" onClick={() => update({ accent: null })}>
                      Reset
                    </button>
                  </Tip>
                )}
              </div>
            </section>
          </div>
        )}
      </div>

      <div className="editor-foot">
        {error && (
          <div className="alert bad" role="alert" style={{ flex: 1 }}>
            {error}
          </div>
        )}
        <span className="hint" style={{ flex: 1 }}>
          Blank a line to remove it. Wording you change is recorded as your own.
        </span>
        <button type="button" className="button ghost" onClick={onCancel} disabled={saving}>
          Discard
        </button>
        <button type="button" className="button primary" onClick={onSave} disabled={saving}>
          {saving ? "Saving" : "Save changes"}
        </button>
      </div>
    </div>
  );
}
