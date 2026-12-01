"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

/**
 * Which profile the app is working in.
 *
 * Every API route already reads an `x-workspace-id` header, and a profile *is* a workspace.
 * Setting that header from one place is therefore all it takes to make the whole app
 * multi-profile — no page had to learn about profiles.
 *
 * The choice is kept in localStorage so a reload returns to the same person, and it is
 * announced through an event so components that fetch on their own (the sidebar) refresh
 * when it changes.
 */

const STORAGE_KEY = "resume-builder.activeProfile";
const FALLBACK = "default";
export const PROFILE_CHANGED_EVENT = "resume-builder:profile-changed";

/** Read the active profile id outside React (used by the api helper). */
export function currentProfileId(): string {
  if (typeof window === "undefined") return FALLBACK;
  try {
    return window.localStorage.getItem(STORAGE_KEY) || FALLBACK;
  } catch {
    return FALLBACK;
  }
}

export function setCurrentProfileId(id: string): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // A browser with storage disabled still works, it just forgets on reload.
  }
  window.dispatchEvent(new CustomEvent(PROFILE_CHANGED_EVENT, { detail: { id } }));
}

interface ProfileContextValue {
  profileId: string;
  setProfile: (id: string) => void;
}

const ProfileContext = createContext<ProfileContextValue>({ profileId: FALLBACK, setProfile: () => {} });

export function ProfileProvider({ children }: { children: ReactNode }) {
  const [profileId, setProfileId] = useState(FALLBACK);

  // Read the stored choice after mount: the server render cannot see localStorage, so doing
  // it during render would produce a hydration mismatch.
  useEffect(() => {
    setProfileId(currentProfileId());
    const onChange = () => setProfileId(currentProfileId());
    window.addEventListener(PROFILE_CHANGED_EVENT, onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener(PROFILE_CHANGED_EVENT, onChange);
      window.removeEventListener("storage", onChange);
    };
  }, []);

  const setProfile = useCallback((id: string) => {
    setCurrentProfileId(id);
    setProfileId(id);
  }, []);

  const value = useMemo(() => ({ profileId, setProfile }), [profileId, setProfile]);
  return <ProfileContext.Provider value={value}>{children}</ProfileContext.Provider>;
}

export function useProfile(): ProfileContextValue {
  return useContext(ProfileContext);
}
