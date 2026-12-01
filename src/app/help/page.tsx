"use client";

import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { IconArrowRight, IconShield } from "@/components/icons";

/**
 * How to use the app.
 *
 * Written for someone opening it for the first time. Every claim here is true of the app as
 * built — no aspirational features — because a help page that describes something that does
 * not exist is worse than no help page.
 */

const SECTIONS: Array<{ id: string; label: string }> = [
  { id: "start", label: "Getting started" },
  { id: "profiles", label: "Profiles and resumes" },
  { id: "import", label: "Importing a resume" },
  { id: "profile", label: "The master profile" },
  { id: "job", label: "Targeting a job" },
  { id: "tailor", label: "Tailoring" },
  { id: "critique", label: "Critique" },
  { id: "edit", label: "Editing" },
  { id: "save", label: "Saving and exporting" },
  { id: "privacy", label: "Privacy" },
  { id: "grounding", label: "Why it refuses to invent" },
  { id: "trouble", label: "When something goes wrong" },
];

export default function HelpPage() {
  return (
    <>
      <PageHeader
        step="Help"
        title="How Resume Builder works"
        description="Everything the app does, in the order you would normally do it. Two minutes to read."
        actions={
          <Link href="/start" className="button primary">
            Start a resume
            <IconArrowRight size={15} />
          </Link>
        }
      />

      <div className="help-split">
        <nav className="help-toc" aria-label="On this page">
          <div className="nav-group-label">On this page</div>
          {SECTIONS.map((section) => (
            <a key={section.id} href={`#${section.id}`}>
              {section.label}
            </a>
          ))}
        </nav>

        <div className="help-body">
          <section id="start">
            <h2>Getting started</h2>
            <p>
              Open <Link href="/start">Start a new resume</Link> and pick the path that matches what you have. There
              are three, and they all end in the same place — a master profile you can tailor against any job:
            </p>
            <ul>
              <li>
                <strong>You already have a resume.</strong> Import the file. It is read on this machine and every
                claim it contains is kept with the exact words you wrote.
              </li>
              <li>
                <strong>You do not have one.</strong> Type your roles and achievements into a form. Numbers you leave
                out stay out.
              </li>
              <li>
                <strong>You would rather be asked questions.</strong> A guided form walks you through one section at a
                time.
              </li>
            </ul>
            <p className="hint">
              Whichever you choose, the app saves as you go. You can close it and come back.
            </p>
          </section>

          <section id="profiles">
            <h2>Profiles and resumes</h2>
            <p>
              A <strong>profile</strong> is one person&rsquo;s career history. A <strong>resume</strong> is one version
              of that history aimed at one job.
            </p>
            <ul>
              <li>
                One profile can hold <strong>many resumes</strong> — one per job you apply for. That is the point: the
                same history, shaped differently for each posting.
              </li>
              <li>
                Only <strong>one resume is active at a time</strong>. The active one is what Critique, Tailor and Export
                use. Switch it on <Link href="/profiles">Profiles &amp; resumes</Link>.
              </li>
              <li>
                Use separate profiles for separate people, or for career tracks that should not share a history.
              </li>
              <li>
                Both can be deleted from the same screen. Deletion asks first, and removing a resume never touches your
                profile.
              </li>
            </ul>
            <p className="hint">
              The profile switcher at the top of the sidebar shows which profile you are in. It is the quickest way to
              tell two windows apart.
            </p>
          </section>

          <section id="import">
            <h2>Importing a resume</h2>
            <ul>
              <li>
                Accepts <strong>PDF, Word (DOCX), Markdown and plain text</strong>, or text you paste in.
              </li>
              <li>
                The importer is deliberately forgiving: unusual layouts, Markdown, dates written as{" "}
                <code>Mar 2021 – Present</code> or <code>03/2019</code>, and headings in English, German, French or
                Spanish all work.
              </li>
              <li>
                <strong>Anything it could not read is reported</strong> on the import screen rather than silently
                dropped. If a scan has no selectable text, it says so and asks you to paste the text instead.
              </li>
            </ul>
          </section>

          <section id="profile">
            <h2>The master profile</h2>
            <p>
              The profile is the source of truth. Every line of every resume is traced back to something in it — a
              quote from your resume, or an answer you gave.
            </p>
            <p>
              After importing, the app asks <strong>targeted questions</strong> ranked by how much they would improve
              your resume: missing numbers, unclear scope, who did what. Answering them is the single biggest
              improvement you can make. Skip any you cannot answer honestly — the app would rather report a gap than
              invent a number.
            </p>
          </section>

          <section id="job">
            <h2>Targeting a job</h2>
            <p>
              On <Link href="/tailor">Target job</Link>, paste a job posting URL or the description text. The app reads
              the requirements and marks which ones your profile can evidence and which it cannot.
            </p>
            <p className="hint">
              Links to private or local addresses are refused, so a pasted URL cannot reach something on your own
              network. If a page is gated or built entirely in JavaScript, paste the text instead.
            </p>
          </section>

          <section id="tailor">
            <h2>Tailoring</h2>
            <p>
              Tailoring produces a resume aimed at that posting, then <strong>checks every line</strong> against your
              profile before showing it to you.
            </p>
            <ul>
              <li>
                <strong>What it will not do:</strong> invent a metric, an employer, a date, or a tool you never used.
                If a requirement needs evidence you do not have, it appears as a gap, not as a padded bullet.
              </li>
              <li>
                <strong>Length is honoured.</strong> A one-page target drops lower-priority lines — and tells you how
                many, rather than quietly shortening the document.
              </li>
              <li>
                <strong>Each tailored resume is kept</strong> under your profile, so you can come back to an application
                from last month.
              </li>
            </ul>
          </section>

          <section id="critique">
            <h2>Critique</h2>
            <p>
              Scores your profile on clarity, impact, specificity, level calibration, ATS readiness and grounding, and
              lists the most important fixes first. It changes nothing — run it as often as you like.
            </p>
          </section>

          <section id="edit">
            <h2>Editing</h2>
            <p>
              The editor works on the document itself, with a live preview beside it, and the preview is drawn from the
              same description the exports use — so what you arrange is what prints.
            </p>
            <ul>
              <li>
                <strong>Content</strong> changes wording: summary, roles, achievements, skills, education,
                certifications, projects, awards, publications, languages.
              </li>
              <li>
                <strong>Sections &amp; order</strong> reorders sections, hides one without deleting it, adds your own
                section, and renames headings (Experience → Employment History).
              </li>
              <li>
                <strong>Design</strong> sets density, type size and an accent colour. These change presentation only and
                are never counted as you asserting a fact.
              </li>
            </ul>
            <p className="hint">
              Words you write are recorded as <em>your own</em>, with the original kept beside them. The audit trail
              stays honest about which lines are yours.
            </p>
          </section>

          <section id="save">
            <h2>Saving and exporting</h2>
            <ul>
              <li>
                <strong>Download</strong> gives you a one-off copy of the active resume as PDF, Word, Markdown or plain
                text.
              </li>
              <li>
                <strong>Save to disk</strong> writes it to a folder you choose, in Settings. Set the folder once and
                every save goes there.
              </li>
              <li>
                <strong>A save never overwrites a file.</strong> Saving twice gives you <code>cv.pdf</code> and{" "}
                <code>cv (2).pdf</code>, so an application you already sent is never replaced.
              </li>
            </ul>
          </section>

          <section id="privacy">
            <h2>Privacy</h2>
            <ul>
              <li>
                Your files, profile and exports <strong>never leave this machine</strong>.
              </li>
              <li>
                What <em>is</em> sent, and only when you ask for critique or tailoring, is the text of your resume or
                the job posting.
              </li>
              <li>
                <strong>Contact details are kept out of that text.</strong> Your email, phone and address live in a
                local file; they are replaced with placeholders before anything goes to a model, and put back for the
                final document.
              </li>
              <li>
                Different people&rsquo;s profiles are separate files. Nothing crosses between them.
              </li>
            </ul>
          </section>

          <section id="grounding">
            <h2>Why it refuses to invent</h2>
            <p>
              The rule the app will not break: every claim must trace to your resume or to an answer you gave. It is
              enforced in code, not just in wording, and it applies to model-written text exactly as to imported text.
            </p>
            <p>
              A line the model produces that carries a number or tool you never mentioned is <strong>removed</strong>,
              and you are shown what was removed and why. It is better to send a shorter true resume than a longer
              impressive-sounding one you have to defend in an interview.
            </p>
            <div className="alert info" style={{ marginTop: 10 }}>
              <IconShield size={13} /> This is also why a requirement with no evidence shows up as a{" "}
              <em>gap</em> rather than a bullet. Gaps are facts about your experience, not defects in the app.
            </div>
          </section>

          <section id="trouble">
            <h2>When something goes wrong</h2>
            <ul>
              <li>
                <strong>An import found nothing.</strong> The file may be a scan or image-only. Paste the text instead.
              </li>
              <li>
                <strong>A job URL will not load.</strong> The page is probably gated or JavaScript-only. Paste the
                description text.
              </li>
              <li>
                <strong>An AI step fails.</strong> It will say why — usually a missing or rejected provider key. Open{" "}
                <Link href="/settings">Settings</Link> and check the provider line. The app never silently falls back to
                a fake result.
              </li>
              <li>
                <strong>Download does not match what you see.</strong> Changes must be saved before exporting; while
                editing, the download buttons are disabled on purpose.
              </li>
              <li>
                <strong>Wrong person&rsquo;s data.</strong> Check the profile switcher — you are probably in a different
                profile.
              </li>
            </ul>
          </section>

          <section>
            <h2>Keyboard and accessibility</h2>
            <p>
              Controls are reachable by keyboard, and the tooltips that explain each one appear on focus as well as on
              hover. Tabs in the editor move with the arrow keys. Every destructive action asks before it acts.
            </p>
          </section>

          <p className="hint mt-16">
            Still stuck? <Link href="/settings">Settings</Link> shows which model each step uses and whether a provider
            key is being found. The Desktop <strong>Health Check</strong> shortcut reports Node, dependencies, the MCP
            bundle, key location, data folder and port.
          </p>
        </div>
      </div>
    </>
  );
}
