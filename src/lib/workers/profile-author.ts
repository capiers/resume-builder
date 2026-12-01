import { z } from "zod";
import { CandidateProfileSchema, type Bullet, type CandidateProfile, type Role } from "../schemas/profile";

const YearMonth = z
  .string()
  .trim()
  .regex(/^\d{4}(-\d{2})?$/, "Use YYYY or YYYY-MM, for example 2021-03");

export const ManualRoleInputSchema = z
  .object({
    title: z.string().trim().min(2, "Add a job title"),
    organization: z.string().trim().min(1, "Add an employer or project name"),
    location: z.string().trim().optional(),
    start: YearMonth,
    end: z.union([YearMonth, z.literal("present")]),
    bullets: z.array(z.string().trim().min(4, "Each achievement needs at least a few words")).default([]),
  })
  .refine(
    (role) => {
      if (role.end === "present") return true;
      const toNumber = (value: string) => {
        const [year, month] = value.split("-");
        return Number(year) * 12 + Number(month ?? 1);
      };
      return toNumber(role.end) >= toNumber(role.start);
    },
    { message: "The end date cannot be before the start date", path: ["end"] },
  );
export type ManualRoleInput = z.infer<typeof ManualRoleInputSchema>;

export const ManualProfileInputSchema = z.object({
  name: z.string().trim().min(1, "Add your name"),
  headline: z.string().trim().default(""),
  email: z.string().trim().default(""),
  phone: z.string().trim().default(""),
  location: z.string().trim().default(""),
  links: z.array(z.string().trim()).default([]),
  summary: z.string().trim().default(""),
  roles: z.array(ManualRoleInputSchema).default([]),
  skills: z.array(z.string().trim().min(1)).default([]),
  education: z
    .array(
      z.object({
        credential: z.string().trim().min(2, "Add the qualification"),
        institution: z.string().trim().default(""),
        year: z.string().trim().optional(),
      }),
    )
    .default([]),
  certifications: z.array(z.string().trim().min(2)).default([]),
});
export type ManualProfileInput = z.infer<typeof ManualProfileInputSchema>;

function normalize(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * Everything a person types on the from-scratch form is attributed to them rather
 * than to a resume. Each entry gets a `user_answer` provenance record holding the
 * text verbatim, so the grounding guard downstream can still verify every line.
 */
export function authorProfile(input: {
  manual: ManualProfileInput;
  existing?: CandidateProfile;
  now?: string;
}): CandidateProfile {
  const manual = ManualProfileInputSchema.parse(input.manual);
  const base = input.existing;
  const now = input.now ?? new Date().toISOString();
  const provenance = [...(base?.provenance ?? [])];
  const takenIds = new Set(provenance.map((p) => p.id));
  let counter = 0;

  function cite(quote: string, ref: string): string {
    const existing = provenance.find(
      (p) => p.sourceType === "user_answer" && normalize(p.quote) === normalize(quote),
    );
    if (existing) return existing.id;
    let id: string;
    do {
      counter += 1;
      id = `pv-manual-${String(counter).padStart(3, "0")}`;
    } while (takenIds.has(id));
    takenIds.add(id);
    provenance.push({ id, sourceType: "user_answer", sourceRef: ref, quote, confidence: 1 });
    return id;
  }

  const priorRoles = base?.roles ?? [];

  const roles: Role[] = manual.roles.map((entry, index) => {
    const roleId = `role.manual.${index + 1}`;
    // Re-editing a profile should not discard the citations a parsed role already
    // has, so anything the user did not change keeps its original provenance.
    const prior = priorRoles.find(
      (r) => normalize(r.title) === normalize(entry.title) && normalize(r.organization) === normalize(entry.organization),
    );

    const bullets: Bullet[] = entry.bullets
      .filter((text) => text.trim().length > 0)
      .map((text, bIndex) => {
        const unchanged = prior?.bullets.find((b) => normalize(b.text) === normalize(text));
        return {
          id: unchanged?.id ?? `${roleId}.mb${bIndex + 1}`,
          text,
          hasMetric: /\d/.test(text),
          provenanceIds:
            unchanged?.provenanceIds.length
              ? unchanged.provenanceIds
              : [cite(text, `manual:${roleId}:bullet${bIndex + 1}`)],
          vague: false,
          confirmed: true,
        };
      });

    const datesUnchanged = prior?.dates?.start === entry.start && prior?.dates?.end === entry.end;
    const roleQuote = `${entry.title} at ${entry.organization}`;
    const roleProvenance =
      prior && datesUnchanged && prior.provenanceIds.length
        ? prior.provenanceIds
        : [cite(roleQuote, `manual:${roleId}:role`)];

    return {
      id: prior?.id ?? roleId,
      title: entry.title,
      organization: entry.organization,
      location: entry.location || prior?.location,
      dates: { start: entry.start, end: entry.end },
      skills: prior?.skills ?? [],
      bullets,
      provenanceIds: roleProvenance,
      confirmed: true,
    };
  });

  const skillsByName = new Map((base?.skills ?? []).map((s) => [normalize(s.name), s]));
  for (const name of manual.skills) {
    const key = normalize(name);
    if (!key) continue;
    const prior = skillsByName.get(key);
    skillsByName.set(key, {
      id: prior?.id ?? `skill.${key.replace(/\s+/g, "-")}`,
      name,
      proficiency: prior?.proficiency ?? "proficient",
      category: prior?.category ?? "technical",
      provenanceIds: [...new Set([...(prior?.provenanceIds ?? []), cite(name, "manual:skill")])],
      confirmed: true,
    });
  }

  const education = manual.education.map((entry, index) => {
    const text = [entry.credential, entry.institution, entry.year].filter(Boolean).join(", ");
    return {
      id: `edu.manual.${index + 1}`,
      credential: entry.credential,
      institution: entry.institution,
      // A bare graduation year is a point in time, so both ends carry it.
      dates:
        entry.year && /^\d{4}$/.test(entry.year) ? { start: entry.year, end: entry.year } : undefined,
      provenanceIds: [cite(text, `manual:edu${index + 1}`)],
    };
  });

  const certifications = manual.certifications.map((name, index) => ({
    id: `cert.manual.${index + 1}`,
    name,
    year: /\(?(\d{4})\)?/.exec(name)?.[1],
    provenanceIds: [cite(name, `manual:cert${index + 1}`)],
  }));

  return CandidateProfileSchema.parse({
    id: base?.id ?? "profile",
    version: base ? base.version + 1 : 1,
    updatedAt: now,
    identity: {
      name: manual.name,
      headline: manual.headline,
      email: manual.email,
      phone: manual.phone,
      location: manual.location,
      links: manual.links.filter(Boolean),
    },
    summary: manual.summary,
    roles,
    projects: base?.projects ?? [],
    skills: [...skillsByName.values()],
    education,
    certifications,
    awards: base?.awards ?? [],
    publications: base?.publications ?? [],
    domainContext: base?.domainContext ?? [],
    preferences: base?.preferences ?? { targetTitles: [], locations: [], workModel: "any" },
    unverifiedClaims: base?.unverifiedClaims ?? [],
    provenance,
  });
}

/**
 * The entry point for the from-scratch path: a profile with no facts in it, so the
 * interview has nothing to invent from and has to ask.
 */
export function blankProfile(id = "profile", now?: string): CandidateProfile {
  return CandidateProfileSchema.parse({
    id,
    version: 1,
    updatedAt: now ?? new Date().toISOString(),
    identity: {},
  });
}
