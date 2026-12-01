"use client";

import Link from "next/link";
import { useProfile } from "@/components/profile-context";
import { EmptyState } from "@/components/ui";
import { IconUser } from "@/components/icons";

/**
 * Shown in place of a page that needs a profile when none has been chosen.
 *
 * Without this, a new person who lands on Import, Critique or Target job would see their
 * request refused by the API with no route forward. Rather than teach every page about
 * profiles, they render this in that one case: a short explanation and a button to the screen
 * that fixes it.
 */
export function NeedsProfile() {
  return (
    <EmptyState
      icon={<IconUser size={18} />}
      title="Choose or create a profile first"
      action={
        <Link href="/start" className="button primary">
          Create a profile
        </Link>
      }
    >
      This app keeps each person&rsquo;s career history separate, so it needs to know whose work you are
      looking at. A profile needs only a name to start.
    </EmptyState>
  );
}

/**
 * True once a profile has been chosen. Renders the fallback while `ready` is false, so a page
 * avoids briefly flashing the wrong state before localStorage has been read.
 */
export function useProfileGate(): { ready: boolean; hasProfile: boolean } {
  const { profileId, ready } = useProfile();
  return { ready, hasProfile: Boolean(profileId) };
}
