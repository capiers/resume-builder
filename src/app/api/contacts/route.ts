import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { ContactInfoSchema, contactLiterals, EMPTY_CONTACTS, formattedAddress } from "@/lib/privacy/contacts";
import { contactsPath, loadContacts, saveContacts } from "@/lib/privacy/vault";
import { describeRedaction, redactText } from "@/lib/privacy/redact";

export const runtime = "nodejs";

/** Read the local contact vault. Never returns anything from the key file. */
export async function GET(): Promise<Response> {
  const contacts = await loadContacts().catch(() => ({ ...EMPTY_CONTACTS }));
  // Show the user exactly what would be stripped, computed on their own stored values.
  const probe = [contacts.email, contacts.phone, contacts.mobile, formattedAddress(contacts), contacts.fullName]
    .filter(Boolean)
    .join("\n");
  const preview = redactText(probe, contacts, { redactName: true });

  return NextResponse.json({
    ok: true,
    contacts,
    path: contactsPath(),
    literals: contactLiterals(contacts).length,
    formattedAddress: formattedAddress(contacts),
    preview: {
      sample: preview.text,
      counts: preview.counts,
      note: describeRedaction(preview.counts),
    },
  });
}

export async function POST(request: Request): Promise<Response> {
  try {
    const body = (await request.json()) as { contacts?: unknown };
    const input = ContactInfoSchema.partial().parse(body.contacts ?? {});
    const saved = await saveContacts(input);
    return NextResponse.json({
      ok: true,
      contacts: saved,
      path: contactsPath(),
      formattedAddress: formattedAddress(saved),
    });
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          ok: false,
          error: "Some contact details need fixing.",
          issues: error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        },
        { status: 422 },
      );
    }
    return NextResponse.json({ ok: false, error: (error as Error).message }, { status: 400 });
  }
}

/** Clear the vault. Files and the profile are untouched. */
export async function DELETE(): Promise<Response> {
  await saveContacts({
    fullName: "",
    email: "",
    phone: "",
    mobile: "",
    address: "",
    city: "",
    region: "",
    postalCode: "",
    country: "",
    links: [],
  });
  return NextResponse.json({ ok: true, cleared: true });
}
