"use client";

import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "./client";
import { IconAlert, IconCheckCircle, IconDownload, IconFile, IconInfo } from "./icons";

/**
 * Saving resumes to the hard drive.
 *
 * Kept as one component because the same choices appear in two places — the Build screen,
 * where a resume is finished, and Settings, where the folder is set once. The wording is
 * deliberately plain: this writes real files to a real folder, so the screen shows the exact
 * path and what was written rather than a vague "saved".
 */

export interface SavePreferences {
  directory: string;
  filenameTemplate: string;
  formats: Array<"pdf" | "docx" | "md" | "txt">;
  autoSaveOnBuild: boolean;
}

export interface SavedFile {
  id: string;
  path: string;
  format: "pdf" | "docx" | "md" | "txt";
  bytes: number;
  savedAt: string;
  company: string;
  role: string;
  automatic: boolean;
}

const FORMATS: Array<{ value: SavePreferences["formats"][number]; label: string }> = [
  { value: "pdf", label: "PDF" },
  { value: "docx", label: "Word (DOCX)" },
  { value: "md", label: "Markdown" },
  { value: "txt", label: "Plain text" },
];

function bytesLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function whenLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** The last two path segments, which is what identifies a folder at a glance. */
function shortPath(value: string): string {
  const parts = value.split(/[\\/]/).filter(Boolean);
  return parts.length <= 2 ? value : `…\\${parts.slice(-2).join("\\")}`;
}

export function SavePanel({
  variant = "full",
}: {
  /** "full" shows settings and history; "compact" is the inline action on the Build screen. */
  variant?: "full" | "compact";
}) {
  const [preferences, setPreferences] = useState<SavePreferences | null>(null);
  const [directory, setDirectory] = useState("");
  const [defaultDirectory, setDefaultDirectory] = useState("");
  const [files, setFiles] = useState<SavedFile[]>([]);
  const [canSave, setCanSave] = useState(false);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revealWarning, setRevealWarning] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api<{
        ok: boolean;
        preferences: SavePreferences;
        directory: string;
        defaultDirectory: string;
        savedFiles: SavedFile[];
        canSave: boolean;
      }>("/api/saves");
      setPreferences(data.preferences);
      setDirectory(data.directory);
      setDefaultDirectory(data.defaultDirectory);
      setFiles(data.savedFiles);
      setCanSave(data.canSave);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(overrides?: Partial<SavePreferences>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const data = await api<{
        ok: boolean;
        files: SavedFile[];
        directory: string;
        savedFiles: SavedFile[];
      }>("/api/saves", {
        method: "POST",
        body: JSON.stringify({ preferences: { ...preferences, ...overrides } }),
      });
      setFiles(data.savedFiles);
      setDirectory(data.directory);
      setNotice(
        `Saved ${data.files.length} file${data.files.length === 1 ? "" : "s"} to ${data.directory}`,
      );
    } catch (err) {
      const apiError = err as ApiError;
      setError(apiError.message);
    } finally {
      setBusy(false);
    }
  }

  async function pickFolder() {
    setPicking(true);
    setError(null);
    try {
      const data = await api<{ ok: boolean; available: boolean; directory?: string; error?: string }>(
        "/api/saves/pick",
        { method: "POST", body: JSON.stringify({ directory }) },
      );
      if (data.ok && data.directory) {
        setPreferences((prev) => (prev ? { ...prev, directory: data.directory! } : prev));
        setNotice(`Folder set to ${data.directory}. Save once to write the files there.`);
      } else if (data.error) {
        setError(data.error);
      }
    } catch (err) {
      // The picker needs a desktop session; the text field below always works.
      setError(`${(err as Error).message} Type the folder path instead.`);
    } finally {
      setPicking(false);
    }
  }

  async function reveal(target: string, mode: "file" | "folder") {
    setRevealWarning(null);
    try {
      await api("/api/saves", { method: "PUT", body: JSON.stringify({ path: target, mode }) });
    } catch (err) {
      setRevealWarning((err as Error).message);
    }
  }

  if (!preferences) {
    return (
      <div className="hint" role="status">
        {error ?? "Loading save settings…"}
      </div>
    );
  }

  if (variant === "compact") {
    return (
      <div className="stack">
        <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <button
            className="button primary"
            onClick={() => void save()}
            disabled={busy || !canSave}
            title={canSave ? undefined : "Build a resume first"}
          >
            {busy ? <span className="spin" /> : <IconDownload size={15} />}
            {busy ? "Saving" : "Save to disk"}
          </button>
          <span className="hint" style={{ flex: 1, minWidth: 180 }}>
            Writes {preferences.formats.join(", ").toUpperCase()} to{" "}
            <strong title={directory}>{shortPath(directory)}</strong>
          </span>
          <button className="button ghost small" onClick={() => void reveal(directory, "folder")}>
            Open folder
          </button>
        </div>
        {notice && (
          <div className="alert good" role="status">
            <IconCheckCircle size={13} /> {notice}
          </div>
        )}
        {error && (
          <div className="alert bad" role="alert">
            <IconAlert size={13} /> {error}
          </div>
        )}
        {revealWarning && (
          <div className="alert warn" role="status">
            {revealWarning}
          </div>
        )}
        {files.length > 0 && (
          <p className="hint">
            Last saved: {whenLabel(files[0]!.savedAt)} — {files[0]!.path}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="stack">
      <section className="card">
        <div className="card-head">
          <span className="card-title">
            <IconFile size={15} />
            Save to your hard drive
          </span>
        </div>
        <div className="card-body stack">
          <p className="hint">
            The download buttons give you a one-off copy in whichever folder your browser picked. This
            writes the file where you choose, every time, and remembers where it went. Nothing leaves
            this machine.
          </p>

          <div>
            <label className="label" htmlFor="save-directory">
              Folder
            </label>
            <div className="row" style={{ gap: 8 }}>
              <input
                id="save-directory"
                type="text"
                value={preferences.directory || directory}
                placeholder={directory}
                onChange={(event) =>
                  setPreferences({ ...preferences, directory: event.target.value })
                }
                style={{ flex: 1 }}
              />
              <button className="button secondary" onClick={() => void pickFolder()} disabled={picking}>
                {picking ? "Choosing…" : "Choose…"}
              </button>
            </div>
            <p className="hint" style={{ marginTop: 6 }}>
              Leave it empty to use {defaultDirectory || "the default folder"}. A save never
              overwrites an existing file: a second save of the same name gets a number.
            </p>
          </div>

          <div>
            <label className="label" htmlFor="save-template">
              File name
            </label>
            <input
              id="save-template"
              type="text"
              value={preferences.filenameTemplate}
              onChange={(event) =>
                setPreferences({ ...preferences, filenameTemplate: event.target.value })
              }
            />
            <p className="hint" style={{ marginTop: 6 }}>
              Tokens: <code>{"{name}"}</code>, <code>{"{company}"}</code>, <code>{"{role}"}</code>,{" "}
              <code>{"{date}"}</code>. Example:{" "}
              <em>Jordan Ellis - Northwind Payments - 2026-11-30.pdf</em>
            </p>
          </div>

          <div>
            <span className="label">Formats written on each save</span>
            <div className="row" style={{ gap: 14, flexWrap: "wrap" }}>
              {FORMATS.map((format) => (
                <label
                  key={format.value}
                  className="row"
                  style={{ gap: 6, alignItems: "center", fontSize: 13 }}
                >
                  <input
                    type="checkbox"
                    checked={preferences.formats.includes(format.value)}
                    onChange={(event) => {
                      const next = event.target.checked
                        ? [...preferences.formats, format.value]
                        : preferences.formats.filter((f) => f !== format.value);
                      // At least one format is required; the schema enforces it, and an empty
                      // selection would make "Save" a no-op.
                      setPreferences({ ...preferences, formats: next.length ? next : preferences.formats });
                    }}
                  />
                  {format.label}
                </label>
              ))}
            </div>
          </div>

          <label className="row" style={{ gap: 8, alignItems: "center", fontSize: 13 }}>
            <input
              type="checkbox"
              checked={preferences.autoSaveOnBuild}
              onChange={(event) =>
                setPreferences({ ...preferences, autoSaveOnBuild: event.target.checked })
              }
            />
            Save automatically whenever a resume is rebuilt
          </label>

          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <button className="button primary" onClick={() => void save()} disabled={busy || !canSave}>
              {busy ? <span className="spin" /> : <IconDownload size={15} />}
              {busy ? "Saving" : "Save now"}
            </button>
            <button className="button ghost" onClick={() => void reveal(directory, "folder")}>
              Open folder
            </button>
            {!canSave && <span className="hint">Build a resume first, then it can be saved.</span>}
          </div>

          {notice && (
            <div className="alert good" role="status">
              <IconCheckCircle size={13} /> {notice}
            </div>
          )}
          {error && (
            <div className="alert bad" role="alert">
              <IconAlert size={13} /> {error}
            </div>
          )}
          {revealWarning && (
            <div className="alert warn" role="status">
              {revealWarning}
            </div>
          )}
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <span className="card-title">Saved files</span>
          {files.length > 0 && <span className="badge neutral">{files.length}</span>}
        </div>
        <div className="card-body">
          {files.length === 0 ? (
            <div className="alert info">
              <IconInfo size={13} /> Nothing saved yet. Your first save will appear here with its
              full path.
            </div>
          ) : (
            <ul className="saved-list">
              {files.slice(0, 12).map((file) => (
                <li key={file.id}>
                  <span className={`chip ${file.automatic ? "" : "strong"}`}>{file.format.toUpperCase()}</span>
                  <span className="saved-name" title={file.path}>
                    {file.path.split(/[\\/]/).pop()}
                  </span>
                  <span className="saved-meta">
                    {bytesLabel(file.bytes)} · {whenLabel(file.savedAt)}
                  </span>
                  <button
                    className="button ghost small"
                    onClick={() => void reveal(file.path, "file")}
                    title="Show this file in its folder"
                  >
                    Show
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}
