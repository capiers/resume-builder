import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { z } from "zod";
import { describeRedaction, hasPlaceholders, redactText, restoreText } from "@/lib/privacy/redact";
import { contactLiterals, formattedAddress, isVaultEmpty, type ContactInfo } from "@/lib/privacy/contacts";
import { clearContactsCache, loadContacts, saveContacts } from "@/lib/privacy/vault";
import { contactsPath } from "@/lib/privacy/vault";
import { completeJson } from "@/lib/ai/openrouter";
import { useFakeProviderKey, useTempContacts } from "./helpers";

const CONTACTS: ContactInfo = {
  fullName: "Jordan Ellis",
  email: "jordan.ellis@example.com",
  phone: "(415) 555-0142",
  mobile: "+1 415 555 0199",
  address: "1234 Market Street",
  city: "San Francisco",
  region: "CA",
  postalCode: "94103",
  country: "USA",
  links: ["linkedin.com/in/jordanellis"],
  updatedAt: "",
};

/** Metrics that must survive untouched. Mangling any of these would be worse than a leak. */
const METRICS = [
  "Led migration cutting p99 latency from 840ms to 210ms for 40M customer accounts.",
  "Reduced reconciliation incidents by 63% by introducing idempotency keys.",
  "Rebuilt checkout fraud scoring, improving approval rates by 4.2% (roughly $18M incremental annual revenue).",
  "Designed a multi-region failover strategy that sustained 99.99% availability.",
  "Built internal billing APIs used by 120 partner integrations.",
  "Mentored 8 engineers; 3 were promoted to senior within 18 months.",
  "Handled 100M+ transactions per day across 4+ teams.",
  "Reduced p99 from 1200 ms to 180 ms and cost by 35 percent.",
  "Grew the team from 6 to 14 engineers.",
  "Cut cloud spend by $1.2M annually at 3 sites.",
];

describe("redaction leaves resume content alone", () => {
  it("does not eat a skills list or an employer city", () => {
    // A "City, ST" pattern without a postcode matches any "Word, Word" pair, which
    // silently destroyed the skills section and role headers in a real run.
    const text = [
      "TECHNICAL SKILLS",
      "TypeScript, Go, Python, Kafka, PostgreSQL, Kubernetes",
      "Software Engineer - Bluepeak Labs, Remote",
      "Bachelor of Science in Computer Science, University of Washington, 2014",
    ].join("\n");
    const result = redactText(text, CONTACTS);
    expect(result.counts.ADDRESS ?? 0).toBe(0);
    expect(result.text).toBe(text);
  });

  it("still removes a full address with a postcode", () => {
    const result = redactText("1234 Market Street, San Francisco, CA 94103", CONTACTS);
    expect(result.text).not.toContain("94103");
    expect(result.text).not.toContain("1234 Market Street");
  });

  it("never matches across a line break", () => {
    const result = redactText("Bluepeak Labs, Remote\nAug 2014 - May 2017", CONTACTS);
    expect(result.text).toContain("Aug 2014");
    expect(result.text).toContain("Bluepeak Labs");
  });
});

describe("redaction never damages metrics", () => {
  it.each(METRICS)("leaves %s untouched", (text) => {
    const result = redactText(text, CONTACTS);
    expect(result.text).toBe(text);
    expect(result.counts.PHONE ?? 0).toBe(0);
  });

  it("is stable when the vault is empty", () => {
    for (const text of METRICS) expect(redactText(text, {}).text).toBe(text);
  });
});

describe("redaction removes contact details", () => {
  it("removes every vault field from a resume header", () => {
    const text = [
      "Jordan Ellis",
      "jordan.ellis@example.com | (415) 555-0142 | +1 415 555 0199",
      "1234 Market Street, San Francisco, CA 94103",
      "linkedin.com/in/jordanellis",
    ].join("\n");
    const result = redactText(text, CONTACTS);

    expect(result.text).not.toContain("jordan.ellis@example.com");
    expect(result.text).not.toContain("555-0142");
    expect(result.text).not.toContain("555 0199");
    expect(result.text).not.toContain("1234 Market Street");
    expect(result.text).not.toContain("Jordan Ellis");
    expect(result.text).not.toContain("linkedin.com/in/jordanellis");
    expect(result.counts.EMAIL).toBe(1);
    expect(result.counts.PHONE).toBe(2);
  });

  it("round-trips exactly", () => {
    const text = "Jordan Ellis · jordan.ellis@example.com · (415) 555-0142 · 1234 Market Street, San Francisco, CA 94103";
    const result = redactText(text, CONTACTS);
    expect(restoreText(result.text, result.map)).toBe(text);
    expect(hasPlaceholders(restoreText(result.text, result.map))).toBe(false);
  });

  it("catches details the vault does not know about", () => {
    const result = redactText("References: dana.reyes@corp.example, tel +44 20 7946 0958.", CONTACTS);
    expect(result.text).not.toContain("dana.reyes@corp.example");
    expect(result.text).not.toContain("7946");
    expect(result.counts.EMAIL).toBeGreaterThan(0);
    expect(result.counts.PHONE).toBeGreaterThan(0);
  });

  it("redacts a street address written without a city or postcode", () => {
    const result = redactText("Lives at 88 Cedar Avenue.", {});
    expect(result.text).not.toContain("88 Cedar Avenue");
    expect(result.counts.ADDRESS).toBe(1);
  });

  it("leaves a company address alone when address redaction is off", () => {
    const result = redactText("Phase 2 at 500 Howard Street, San Francisco, CA 94105", CONTACTS, {
      redactAddress: false,
    });
    expect(result.text).toContain("500 Howard Street");
  });

  it("describes what it removed", () => {
    const result = redactText("a@b.com 1234 Market Street", CONTACTS);
    const note = describeRedaction(result.counts);
    expect(note).toMatch(/email address/);
    expect(note).toMatch(/postal address/);
    expect(describeRedaction({})).toBe("nothing detected");
  });
});

describe("contact vault", () => {
  let cleanupContacts: () => Promise<void>;
  let cleanupKeys: () => Promise<void>;

  beforeAll(async () => {
    cleanupKeys = (await useFakeProviderKey()).cleanup;
    cleanupContacts = (await useTempContacts()).cleanup;
  });
  afterAll(async () => {
    await cleanupContacts?.();
    await cleanupKeys?.();
  });

  it("starts empty and reports that", async () => {
    clearContactsCache();
    const contacts = await loadContacts();
    expect(isVaultEmpty(contacts)).toBe(true);
  });

  it("saves, reloads and formats details", async () => {
    await saveContacts(CONTACTS);
    clearContactsCache();
    const loaded = await loadContacts();
    expect(loaded.email).toBe("jordan.ellis@example.com");
    expect(loaded.mobile).toBe("+1 415 555 0199");
    expect(formattedAddress(loaded)).toBe("1234 Market Street, San Francisco, CA, 94103, USA");
  });

  it("survives a corrupt file without breaking callers", async () => {
    const { promises: fs } = await import("node:fs");
    await fs.writeFile(contactsPath(), "{ this is not json", "utf8");
    clearContactsCache();
    expect(isVaultEmpty(await loadContacts())).toBe(true);
  });

  it("lists literals longest first", () => {
    const literals = contactLiterals(CONTACTS);
    expect(literals[0]!.length).toBeGreaterThanOrEqual(literals[literals.length - 1]!.length);
    expect(literals).toContain("jordan.ellis@example.com");
    // Two-letter region codes are too short to be safe as literal replacements.
    expect(literals).not.toContain("CA");
  });
});

describe("nothing identifying leaves the process", () => {
  let cleanupContacts: () => Promise<void>;
  let cleanupKeys: () => Promise<void>;

  beforeAll(async () => {
    cleanupKeys = (await useFakeProviderKey()).cleanup;
    cleanupContacts = (await useTempContacts(CONTACTS)).cleanup;
  });
  afterAll(async () => {
    await cleanupContacts?.();
    await cleanupKeys?.();
  });

  const Reply = z.object({ note: z.string(), bullets: z.array(z.string()) });

  it("sends redacted text and restores the reply", async () => {
    let sentBody = "";
    const fetchImpl = (async (_url: unknown, init: RequestInit) => {
      sentBody = String(init.body);
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                // The model echoes the tokens it was given, as models do.
                content: JSON.stringify({
                  note: "Contact ⟦EMAIL1⟧ for follow-up",
                  bullets: ["Cut p99 from 840ms to 210ms"],
                }),
              },
            },
          ],
          usage: { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const user = [
      "Jordan Ellis",
      "jordan.ellis@example.com",
      "(415) 555-0142",
      "1234 Market Street, San Francisco, CA 94103",
      "",
      "Led migration, cutting p99 from 840ms to 210ms.",
    ].join("\n");

    const result = await completeJson({
      stage: "resume_critic",
      schema: Reply,
      system: "s",
      user,
      fetchImpl,
    });

    // What actually went over the wire:
    expect(sentBody, "email leaked").not.toContain("jordan.ellis@example.com");
    expect(sentBody, "phone leaked").not.toContain("555-0142");
    expect(sentBody, "address leaked").not.toContain("1234 Market Street");
    expect(sentBody, "name leaked").not.toContain("Jordan Ellis");
    // And the metric it needs to reason about is intact.
    expect(sentBody).toContain("840ms");
    expect(sentBody).toContain("210ms");

    // The caller sees the real details again.
    expect(result.data.note).toContain("jordan.ellis@example.com");
    expect(result.data.bullets[0]).toContain("840ms");
    expect(result.redaction?.counts.EMAIL).toBeGreaterThan(0);
  });

  it("can be disabled explicitly for a call that needs the raw text", async () => {
    let sentBody = "";
    const fetchImpl = (async (_u: unknown, init: RequestInit) => {
      sentBody = String(init.body);
      return new Response(
        JSON.stringify({ choices: [{ message: { content: '{"note":"x","bullets":[]}' } }], usage: {} }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    await completeJson({
      stage: "resume_critic",
      schema: Reply,
      system: "s",
      user: "jordan.ellis@example.com",
      fetchImpl,
      contacts: null,
    });
    expect(sentBody).toContain("jordan.ellis@example.com");
  });
});
