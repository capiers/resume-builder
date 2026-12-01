import { z } from "zod";

/**
 * Contact vault: the user's own identifying details, stored locally in one file and
 * used in two ways.
 *
 *  1. As the source of truth for the header of a generated resume, so the details exist
 *     in exactly one place rather than being retyped in the profile, the builder form,
 *     and every tailored output.
 *  2. As literal strings to strip before anything is sent to a model.
 *
 * Pattern detection in `redact.ts` catches contact details even when the vault is empty,
 * so this file is a convenience and an accuracy boost, not the only defence.
 */

export const ContactInfoSchema = z.object({
  fullName: z.string().trim().default(""),
  email: z.string().trim().default(""),
  phone: z.string().trim().default(""),
  /** A separate mobile number, when the user keeps landline and mobile distinct. */
  mobile: z.string().trim().default(""),
  /** Street address, one line. */
  address: z.string().trim().default(""),
  city: z.string().trim().default(""),
  region: z.string().trim().default(""),
  postalCode: z.string().trim().default(""),
  country: z.string().trim().default(""),
  links: z.array(z.string().trim()).default([]),
  updatedAt: z.string().default(""),
});
export type ContactInfo = z.infer<typeof ContactInfoSchema>;

export const EMPTY_CONTACTS: ContactInfo = ContactInfoSchema.parse({});

/** Every non-empty literal in the vault, longest first so overlapping values replace cleanly. */
export function contactLiterals(contacts: Partial<ContactInfo>): string[] {
  const parts = [
    contacts.fullName,
    contacts.email,
    contacts.phone,
    contacts.mobile,
    contacts.address,
    contacts.city,
    contacts.region,
    contacts.postalCode,
    contacts.country,
    ...(contacts.links ?? []),
  ];
  return [...new Set(parts.map((p) => (p ?? "").trim()).filter((p) => p.length >= 4))].sort(
    (a, b) => b.length - a.length,
  );
}

export function isVaultEmpty(contacts: Partial<ContactInfo> | null | undefined): boolean {
  return contactLiterals(contacts ?? {}).length === 0;
}

/** A single-line postal address assembled from the parts that are present. */
export function formattedAddress(contacts: Partial<ContactInfo>): string {
  return [contacts.address, contacts.city, contacts.region, contacts.postalCode, contacts.country]
    .map((p) => (p ?? "").trim())
    .filter(Boolean)
    .join(", ");
}

/** Phones arrive in many shapes; compare on digits only. */
export function digitsOnly(value: string): string {
  return value.replace(/\D/g, "");
}
