import { useState } from "react";
import { useSavedDraft } from "./hooks";
import { ConfirmButton } from "./ui";
import type { Profile } from "../shared/contracts";
export function ProfileForm({
  profile,
  onSave,
  onImport,
  onExtract,
  resumeBusy,
  resumeError,
  onDelete,
}: {
  profile: Profile;
  onSave: (p: Profile) => Promise<void>;
  onImport: () => Promise<Profile | undefined>;
  onExtract: (text: string) => Promise<Profile | undefined>;
  resumeBusy?: boolean;
  resumeError?: string | null;
  onDelete: () => void;
}) {
  const [draft, setDraft] = useSavedDraft(profile);
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(profile);
  const field = (
    key: Exclude<keyof Profile, "resumeFacts" | "resumeExtractedAt">,
    label: string,
    multiline = false,
    placeholder = "",
  ) => (
    <div className="profile-field" key={key}>
      <label htmlFor={`profile-${key}`}>{label}</label>
      {multiline ? (
        <textarea
          id={`profile-${key}`}
          value={draft[key] ?? ""}
          placeholder={placeholder}
          maxLength={30000}
          onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
        />
      ) : (
        <input
          id={`profile-${key}`}
          value={draft[key] ?? ""}
          placeholder={placeholder}
          maxLength={30000}
          onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
        />
      )}
    </div>
  );
  const resumeFacts = profile.resumeFacts ?? [];
  const resumeText = draft.resume ?? "";

  return (
    <form className="profile-workspace"
      onSubmit={(e) => {
        e.preventDefault();
        setSaving(true);
        void onSave(draft).finally(() => setSaving(false));
      }}
    >
      <div className="card form-card">
        <div className="section-heading">
          <div>
            <h2>Your interview context</h2>
            <p className="muted">
              Resume import fills the related fields automatically and saves
              them on this device. Review or edit any details; your job
              description is preserved.
            </p>
          </div>
        </div>
        <div className="form-grid">
          {field("name", "Your name", false, "Preferred name")}
          {field("role", "Target role", false, "Senior Software Engineer")}
          {field("company", "Company")}
          {field("experience", "Experience level")}
          {field(
            "skills",
            "Technical skills",
            false,
            "Java, Spring Boot, distributed systems",
          )}
        </div>
      </div>
      <div className="card form-card">
        <h2>Answer preferences</h2>
        <div className="form-grid">
          {field("language", "Answer language")}
          <label>
            Answer style
            <select
              value={draft.style}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  style: e.target.value as Profile["style"],
                })
              }
            >
              {["Conversational", "Structured", "Detailed"].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label>
            Answer length
            <select
              value={draft.length}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  length: e.target.value as Profile["length"],
                })
              }
            >
              {["Short", "Balanced", "Detailed"].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
        </div>
      </div>
      <div className="card form-card">
        <div className="section-heading">
          <h2>Resume import</h2>
          <button
            type="button"
            disabled={resumeBusy || saving || importing}
            onClick={() => {
              setImporting(true);
              void onImport()
                .then((importedProfile) => {
                  if (importedProfile)
                    setDraft((current) => ({
                      ...current,
                      resume: importedProfile.resume,
                      resumeFacts: importedProfile.resumeFacts,
                      resumeExtractedAt: importedProfile.resumeExtractedAt,
                    }));
                })
                .finally(() => setImporting(false));
            }}
          >
            {resumeBusy
              ? "Extracting resume…"
              : importing
                ? "Reading resume…"
                : "Import resume"}
          </button>
        </div>
        <p className="muted small">
          Upload PDF, DOCX, TXT or Markdown. Resume text is sent to Gemini once
          for extraction and saved on this device.
        </p>
        <button
          type="button"
          disabled={resumeBusy || saving || resumeText.trim().length < 20}
          onClick={() =>
            void onExtract(resumeText).then((extractedProfile) => {
              if (extractedProfile)
                setDraft((current) => ({
                  ...current,
                  resume: extractedProfile.resume,
                  resumeFacts: extractedProfile.resumeFacts,
                  resumeExtractedAt: extractedProfile.resumeExtractedAt,
                }));
            })
          }
        >
          Extract profile details
        </button>
        {resumeError && <p role="alert">{resumeError}</p>}
        {resumeBusy && (
          <p role="status" className="muted small">
            Extracting source-backed facts with Gemini…
          </p>
        )}
        {profile.resumeExtractedAt && (
          <p className="muted small">
            Facts saved {new Date(profile.resumeExtractedAt).toLocaleString()} ·{" "}
            {draft.resume === profile.resume
              ? "Saved resume is in use"
              : "Resume has unsaved edits; extracted facts refer to the saved version"}
          </p>
        )}
        {!!resumeFacts.length && (
          <details className="resume-facts">
            <summary>{resumeFacts.length} saved resume facts</summary>
            {[...new Set(resumeFacts.map((fact) => fact.category))].map(
              (category) => (
                <details key={category} className="fact-category">
                  <summary>
                    {category} ·{" "}
                    {
                      resumeFacts.filter((fact) => fact.category === category)
                        .length
                    }
                  </summary>
                  {resumeFacts
                    .filter((fact) => fact.category === category)
                    .map((fact, i) => (
                      <div key={`${fact.title}-${i}`}>
                        <strong>{fact.title}</strong>
                        <p>{fact.sourceQuote}</p>
                      </div>
                    ))}
                </details>
              ),
            )}
          </details>
        )}
        <details className="resume-source help-details">
          <summary>View source text / paste a resume</summary>
          <p className="muted small">
            Source text supports extraction and grounding. After pasting a new
            resume, use Extract profile details to populate the separate fields.
          </p>
          {field("resume", "Resume source text", true)}
        </details>
      </div>
      <div className="card form-card">
        <h2>Professional summary</h2>
        {field("summary", "Professional summary", true)}
      </div>
      <div className="card form-card">
        <h2>Projects and achievements</h2>
        <div className="form-grid long-fields">
          {field("projects", "Important projects", true)}
          {field("achievements", "Professional achievements", true)}
        </div>
      </div>
      <div className="card form-card">
        <h2>Education and certifications</h2>
        <div className="form-grid long-fields">
          {field("education", "Education", true)}
          {field("certifications", "Certifications", true)}
        </div>
      </div>
      <div className="card form-card">
        <h2>Job description</h2>
        <p className="muted small">
          Resume upload leaves this field exactly as you entered it.
        </p>
        {field("jobDescription", "Job description", true)}
      </div>
      <div className="card form-card">
        <h2>Answer instructions and additional context</h2>
        <div className="form-grid long-fields">
          {field("instructions", "Custom instructions", true)}
          {field("notes", "Additional experience and notes", true)}
        </div>
        <p className="muted small">
          Use accurate experience. The assistant is instructed to flag missing
          personal details.
        </p>
        <ConfirmButton
          className="danger"
          label="Delete saved profile"
          confirmLabel="Confirm profile deletion?"
          onConfirm={onDelete}
        />
      </div>
      <footer className="save-bar">
        <span role="status">
          {dirty ? "Unsaved profile changes" : "Profile up to date"}
        </span>
        <div className="row">
          <button
            type="button"
            disabled={!dirty || saving || resumeBusy || importing}
            onClick={() => setDraft(profile)}
          >
            Discard profile edits
          </button>
          <button
            className="primary"
            disabled={saving || resumeBusy || importing}
          >
            {saving ? "Saving…" : "Save profile"}
          </button>
        </div>
      </footer>
    </form>
  );
}
