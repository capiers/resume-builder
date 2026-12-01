"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

/**
 * Which profile the app is working in.
 *
 * Every API route already reads an `x-workspace-id` header, and a profile *is* a workspace.
 * Setting that header from one place is therefore all it takes to make the whole app
 * multi-profile — no page had to learn about profiles.
 *
 * There is deliberately no default profile: `profileId` is null until a profile is chosen, and
 * becomes null again if the chosen one is deleted. Requests made in that state are refused by
 * the server with a clear message rather than quietly landing in a shared workspace, so the app
 * can never write into a profile the user did not pick.
 *
 * The choice is kept in localStorage so a reload returns to the same person, and it is
 * announced through an event so components that fetch on their own (the sidebar) refresh when
 * it changes.
 */

const STORAGE_KEY = "resume-builder.activeProfile";
/**
 * Where the chosen profile is now kept.
 *
 * The old key held a bare id, and the sidebar used to write one into it the moment the app
 * loaded — so a value under it may record a profile the user never picked. It is therefore
 * treated as untrusted and discarded once. A value under the v2 key is only ever written by an
 * explicit choice or by creating a profile.
 */
const CHOSEN_KEY = "resume-builder.chosenProfile.v2";
export const PROFILE_CHANGED_EVENT = "resume-builder:profile-changed";

function forget(value: string): void {
  try {
    window.localStorage.removeItem(value);
  } catch {
    // Nothing to forget in a browser that refuses storage.
  }
}

/** Read the active profile id outside React (used by the api helper). Null when none is chosen. */
export function currentProfileId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    // Drop a selection the old build may have made on the user's behalf, once.
    if (window.localStorage.getItem(STORAGE_KEY)) forget(STORAGE_KEY);
    const chosen = window.localStorage.getItem(CHOSEN_KEY);
    if (!chosen) return null;
    const parsed = JSON.parse(chosen) as { id?: unknown };
    return typeof parsed?.id === "string" && parsed.id ? parsed.id : null;
  } catch {
    return null;
  }
}

export function setCurrentProfileId(id: string | null): void {
  try {
    forget(STORAGE_KEY);
    if (id) window.localStorage.setItem(CHOSEN_KEY, JSON.stringify({ id }));
    else forget(CHOSEN_KEY);
  } catch {
    // A browser with storage disabled still works, it just forgets on reload.
  }
  window.dispatchEvent(new CustomEvent(PROFILE_CHANGED_EVENT, { detail: { id } }));
}

interface ProfileContextValue {
  /** The profile being worked in, or null when none has been chosen yet. */
  profileId: string | null;
  setProfile: (id: string | null) => void;
  /** True once the stored choice has been read, so pages can avoid a flash of "no profile". */
  ready: boolean;
}

const ProfileContext = createContext<ProfileContextValue>({
  profileId: null,
  setProfile: () => {},
  ready: false,
});

export function ProfileProvider({ children }: { children: ReactNode }) {
  const [profileId, setProfileId] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  // Read the stored choice after mount: the server render cannot see localStorage, so doing it
  // during render would produce a hydration mismatch.
  useEffect(() => {
    setProfileId(currentProfileId());
    setReady(true);
    const onChange = () => setProfileId(currentProfileId());
    window.addEventListener(PROFILE_CHANGED_EVENT, onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener(PROFILE_CHANGED_EVENT, onChange);
      window.removeEventListener("storage", onChange);
    };
  }, []);

  const setProfile = useCallback((id: string | null) => {
    setCurrentProfileId(id);
    setProfileId(id);
  }, []);

  const value = useMemo(() => ({ profileId, setProfile, ready }), [profileId, setProfile, ready]);
  return <ProfileContext.Provider value={value}>{children}</ProfileContext.Provider>;
}

export function useProfile(): ProfileContextValue {
  return useContext(ProfileContext);
}
