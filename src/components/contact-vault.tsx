"use client";

import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "@/components/client";
import { Tip } from "@/components/tip";
import { IconAlert, IconCheckCircle, IconLock, IconShield } from "@/components/icons";

interface ContactInfo {
  fullName: string;
  email: string;
  phone: string;
  mobile: string;
  address: string;
  city: string;
  region: string;
  postalCode: string;
  country: string;
  links: string[];
  updatedAt: string;
}

interface ContactsResponse {
  ok: boolean;
  contacts: ContactInfo;
  path: string;
  literals: number;
  formattedAddress: string;
  preview: { sample: string; counts: Record<string, number>; note: string };
}

const EMPTY: ContactInfo = {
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
  updatedAt: "",
};

function Field({
  id,
  label,
  value,
  placeholder,
  hint,
  onChange,
  type = "text",
  autoComplete,
}: {
  id: string;
  label: string;
  value: string;
  placeholder: string;
  hint?: string;
  onChange: (value: string) => void;
  type?: string;
  autoComplete?: string;
}) {
  return (
    <div>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        type={type}
        autoComplete={autoComplete}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
      {hint && (
        <p className="hint" style={{ marginTop: 4 }}>
          {hint}
        </p>
      )}
    </div>
  );
}

/**
 * The contact vault: one local file holding the details used for the resume header and
 * stripped before anything is sent to a model.
 */
export function ContactVault() {
  const [contacts, setContacts] = useState<ContactInfo>(EMPTY);
  const [path, setPath] = useState("");
  const [preview, setPreview] = useState<ContactsResponse["preview"] | null>(null);
  const [literals, setLiterals] = useState(0);
  const [formattedAddress, setFormattedAddress] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await api<ContactsResponse>("/api/contacts");
      setContacts({ ...EMPTY, ...data.contacts });
      setPath(data.path);
      setPreview(data.preview);
      setLiterals(data.literals);
      setFormattedAddress(data.formattedAddress);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function update<K extends keyof ContactInfo>(key: K, value: ContactInfo[K]) {
    setContacts((prev) => ({ ...prev, [key]: value }));
    setSaved(false);
  }

  async function save() {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      await api<{ ok: boolean }>("/api/contacts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ contacts }),
      });
      setSaved(true);
      await load();
    } catch (err) {
      const message = (err as Error).message;
      setError(err instanceof ApiError && err.issues.length ? `${message} ${err.issues.map((i) => i.message).join("; ")}` : message);
    } finally {
      setSaving(false);
    }
  }

  async function clear() {
    setSaving(true);
    setError(null);
    try {
      await api<{ ok: boolean }>("/api/contacts", { method: "DELETE" });
      setContacts(EMPTY);
      setSaved(true);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card">
      <div className="card-head">
        <span className="card-title">
          <IconLock size={15} />
          Contact details
        </span>
        {literals > 0 ? (
          <span className="badge good">
            <IconCheckCircle size={12} />
            {literals} detail{literals === 1 ? "" : "s"} stored
          </span>
        ) : (
          <span className="badge neutral">Not set</span>
        )}
      </div>
      <div className="card-body stack">
        <p className="hint">
          Kept in one file on this machine and used in two places: the header of every resume you
          generate, and the list of values stripped before anything is sent to a model. Edit it here, or
          edit the file directly.
        </p>
        {path && (
          <p className="mono small muted" style={{ wordBreak: "break-all" }}>
            {path}
          </p>
        )}

        {loading ? (
          <div className="skeleton" style={{ height: 120 }} />
        ) : (
          <>
            <div className="grid grid-2">
              <Field
                id="c-name"
                label="Full name"
                value={contacts.fullName}
                placeholder="Jordan Ellis"
                autoComplete="name"
                onChange={(v) => update("fullName", v)}
              />
              <Field
                id="c-email"
                label="Email"
                type="email"
                value={contacts.email}
                placeholder="jordan@example.com"
                autoComplete="email"
                onChange={(v) => update("email", v)}
              />
              <Field
                id="c-phone"
                label="Phone"
                type="tel"
                value={contacts.phone}
                placeholder="(415) 555-0142"
                autoComplete="tel"
                onChange={(v) => update("phone", v)}
              />
              <Field
                id="c-mobile"
                label="Mobile"
                type="tel"
                value={contacts.mobile}
                placeholder="+1 415 555 0199"
                autoComplete="tel-national"
                hint="Optional, if you keep a separate mobile number."
                onChange={(v) => update("mobile", v)}
              />
            </div>

            <Field
              id="c-address"
              label="Street address"
              value={contacts.address}
              placeholder="1234 Market Street"
              autoComplete="street-address"
              onChange={(v) => update("address", v)}
            />

            <div className="grid grid-3">
              <Field
                id="c-city"
                label="City"
                value={contacts.city}
                placeholder="San Francisco"
                autoComplete="address-level2"
                onChange={(v) => update("city", v)}
              />
              <Field
                id="c-region"
                label="State or region"
                value={contacts.region}
                placeholder="CA"
                autoComplete="address-level1"
                onChange={(v) => update("region", v)}
              />
              <Field
                id="c-postal"
                label="Postal code"
                value={contacts.postalCode}
                placeholder="94103"
                autoComplete="postal-code"
                onChange={(v) => update("postalCode", v)}
              />
            </div>

            <div className="grid grid-2">
              <Field
                id="c-country"
                label="Country"
                value={contacts.country}
                placeholder="USA"
                autoComplete="country-name"
                onChange={(v) => update("country", v)}
              />
              <Field
                id="c-links"
                label="Links, separated by commas"
                value={contacts.links.join(", ")}
                placeholder="linkedin.com/in/jordanellis, github.com/jordanellis"
                onChange={(v) => update("links", v.split(",").map((s) => s.trim()).filter(Boolean))}
              />
            </div>

            {error && (
              <div className="alert bad" role="alert">
                {error}
              </div>
            )}
            {saved && (
              <div className="alert good" role="status">
                <IconCheckCircle size={13} /> Saved. The next model call uses these values immediately.
              </div>
            )}

            <div className="row row-between">
              <p className="hint" style={{ margin: 0 }}>
                {formattedAddress ? `Address on the resume: ${formattedAddress}` : "No postal address set."}
              </p>
              <div className="row" style={{ gap: 8 }}>
                <Tip label="Removes every stored detail. Pattern matching still strips emails and phone numbers, but your name and address will no longer be caught.">
                  <button className="button ghost small" onClick={clear} disabled={saving || literals === 0}>
                    Clear
                  </button>
                </Tip>
                <Tip label="Saves these details to a file on this machine only. They are used for the resume header and stripped before anything is sent to a model.">
                  <button className="button primary" onClick={save} disabled={saving}>
                    {saving ? <span className="spin" /> : <IconShield size={15} />}
                    {saving ? "Saving" : "Save contact details"}
                  </button>
                </Tip>
              </div>
            </div>
          </>
        )}

        {preview && preview.sample && (
          <>
            <hr className="divider" />
            <div className="section-label">What a model would see</div>
            <pre className="dump" style={{ maxHeight: 140 }}>{preview.sample}</pre>
            <p className="hint">
              {literals > 0
                ? `Removed on every call: ${preview.note}.`
                : "Nothing stored yet, so only pattern detection runs (emails and phone-shaped numbers)."}
            </p>
          </>
        )}

        {literals === 0 && (
          <div className="alert warn">
            <strong style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <IconAlert size={13} />
              Without stored details, only pattern matching protects you
            </strong>
            <p style={{ marginTop: 4 }}>
              Emails, phone numbers and street addresses in a resume are still detected and removed, but a
              name or a bare city can only be stripped if it is stored here.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
