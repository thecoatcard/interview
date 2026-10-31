import { useState, useMemo, useRef, useEffect, memo } from "react";
import {
  type SessionRecord,
  type Command,
} from "../shared/contracts";
import { AnswerCard } from "./components";
import { Icon, ConfirmButton } from "./ui";
import { distillConversationTranscript } from "../services/interview/transcript-cleaner";
export {
  cleanTranscriptText,
  deduplicateAndMergeSegments,
  distillConversationTranscript,
} from "../services/interview/transcript-cleaner";

export interface HistoryPageProps {
  history: SessionRecord[];
  chosenHistory?: string;
  onSelectSession: (id: string) => void;
  onRefreshHistory: () => void;
  retainHistory: boolean;
  send: <T = unknown>(command: Command) => Promise<T | undefined>;
  onCopy: (text: string) => void;
  onPracticeAgain: (question: string, instruction?: string) => void;
  onAskGemini: (question: string) => void;
  onNavigateSettings?: () => void;
}

// Format relative date / timestamp
export function formatRelativeTime(timestamp: number): string {
  const diff = Date.now() - timestamp;
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;

  if (diff < minute) return "Just now";
  if (diff < hour) return `${Math.floor(diff / minute)}m ago`;
  if (diff < day) return `${Math.floor(diff / hour)}h ago`;
  if (diff < 2 * day) return "Yesterday";
  return new Date(timestamp).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year:
      new Date(timestamp).getFullYear() !== new Date().getFullYear()
        ? "numeric"
        : undefined,
  });
}

// Format session duration
export function formatDuration(
  started: number,
  ended: number | null,
): string {
  if (!ended) return "In progress";
  const diffMs = Math.max(0, ended - started);
  const totalSeconds = Math.floor(diffMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const hours = Math.floor(minutes / 60);

  if (hours > 0) {
    const remMins = minutes % 60;
    return `${hours}h ${remMins}m`;
  }
  if (minutes > 0) return `${minutes}m`;
  return "< 1m";
}

// Format relative transcript offset (+01:23)
export function formatTranscriptOffset(offsetMs: number): string {
  const totalSecs = Math.max(0, Math.floor(offsetMs / 1000));
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  return `+${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

// Derive a clean, human-readable session title
export function deriveSessionTitle(session: SessionRecord): string {
  if (session.title?.trim()) return session.title.trim();
  if (session.answers && session.answers.length > 0) {
    const first = session.answers[0];
    const cat = first.category ? `${first.category}: ` : "";
    const cleanQ = first.question.trim().replace(/^[\d\s.\-:]+/, "");
    const truncated =
      cleanQ.length > 45 ? `${cleanQ.slice(0, 42)}…` : cleanQ;
    return `${cat}${truncated}`;
  }
  if (session.transcripts && session.transcripts.length > 0) {
    const snippet = session.transcripts[0].text.trim();
    if (snippet)
      return snippet.length > 40 ? `${snippet.slice(0, 37)}…` : snippet;
  }
  return `Interview (${new Date(session.started).toLocaleDateString()})`;
}

// Helper to trigger client-side file download
export function downloadFile(
  filename: string,
  content: string,
  mimeType = "text/markdown;charset=utf-8",
) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// Generate structured Markdown representation of a session
export function exportSessionToMarkdown(session: SessionRecord): string {
  const title = deriveSessionTitle(session);
  const dateStr = new Date(session.started).toLocaleString();
  const duration = formatDuration(session.started, session.ended);
  const status = session.ended ? "Completed" : "Interrupted / In progress";

  let md = `# ${title}\n\n`;
  md += `- **Date:** ${dateStr}\n`;
  md += `- **Duration:** ${duration}\n`;
  md += `- **Status:** ${status}\n`;
  const answers = session.answers ?? [];
  md += `- **Questions Answered:** ${answers.length}\n`;

  if (session.tags && session.tags.length > 0) {
    md += `- **Tags:** ${session.tags.map((t) => `\`#${t}\``).join(" ")}\n`;
  }

  if (session.notes?.trim()) {
    md += `\n### 📝 Session Notes\n\n${session.notes.trim()}\n`;
  }

  md += `\n---\n\n## Questions & Answers\n\n`;

  if (!answers.length) {
    md += `*No questions were recorded during this session.*\n\n`;
  } else {
    answers.forEach((ans, idx) => {
      md += `### ${idx + 1}. ${ans.question}\n\n`;
      if (ans.category) md += `**Category:** ${ans.category}  \n`;
      if (ans.timeComplexity || ans.spaceComplexity) {
        md += `**Complexity:** Time: \`${ans.timeComplexity || "N/A"}\` | Space: \`${ans.spaceComplexity || "N/A"}\`  \n`;
      }
      md += `\n#### Explanation\n${ans.answer}\n\n`;

      if (ans.code) {
        const lang = (ans.language || "typescript").toLowerCase();
        md += `#### Code (${ans.language || "TypeScript"})\n\`\`\`${lang}\n${ans.code}\n\`\`\`\n\n`;
      }

      if (ans.codeExplanation) {
        md += `#### Code Walkthrough\n${ans.codeExplanation}\n\n`;
      }

      if (ans.keyPoints && ans.keyPoints.length > 0) {
        md += `#### Key Takeaways\n`;
        ans.keyPoints.forEach((kp) => {
          md += `- ${kp}\n`;
        });
        md += `\n`;
      }

      md += `---\n\n`;
    });
  }

  if (session.transcripts && session.transcripts.length > 0) {
    const distilled = distillConversationTranscript(session.transcripts);
    md += `## 🎙️ Spoken Dialogue & Key Constraints\n\n`;

    if (distilled.technicalConstraints.length > 0) {
      md += `**Technical Constraints Identified:**\n`;
      distilled.technicalConstraints.forEach((c) => {
        md += `- \`${c}\`\n`;
      });
      md += `\n`;
    }

    if (distilled.questions.length > 0) {
      md += `**Interviewer Questions in Spoken Dialogue:**\n`;
      distilled.questions.forEach((q) => {
        md += `- ${q}\n`;
      });
      md += `\n`;
    }

    md += `### Clean Conversation Transcript\n\n`;
    distilled.cleanedSegments.forEach((t) => {
      const offset = formatTranscriptOffset(t.timestamp - session.started);
      const speaker = t.speaker || "Interviewer";
      md += `- **[${offset}] ${speaker}:** ${t.text}\n`;
    });
    md += `\n`;
  }

  return md;
}

// Generate compiled Markdown of all sessions
export function exportAllSessionsToMarkdown(sessions: SessionRecord[]): string {
  let md = `# Interview Practice History & Study Notes\n\n`;
  md += `Exported on ${new Date().toLocaleString()} · Total Sessions: ${sessions.length}\n\n`;
  md += `---\n\n`;

  sessions.forEach((s, idx) => {
    md += `## Session ${idx + 1}: ${deriveSessionTitle(s)}\n\n`;
    md += exportSessionToMarkdown(s);
    md += `\n\n========================================\n\n`;
  });

  return md;
}

export const HistoryPage = memo(function HistoryPage({
  history,
  chosenHistory,
  onSelectSession,
  onRefreshHistory,
  retainHistory,
  send,
  onCopy,
  onPracticeAgain,
  onAskGemini,
  onNavigateSettings,
}: HistoryPageProps) {
  // Search and filter states
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [dateFilter, setDateFilter] = useState<"ALL" | "TODAY" | "WEEK">("ALL");
  const [activeTab, setActiveTab] = useState<"QA" | "TRANSCRIPT" | "ANALYTICS">(
    "QA",
  );

  // Detail panel editable states
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [isEditingNotes, setIsEditingNotes] = useState(false);
  const [notesDraft, setNotesDraft] = useState("");
  const [newTagInput, setNewTagInput] = useState("");
  const [copiedNotification, setCopiedNotification] = useState<string | null>(
    null,
  );
  const [transcriptSearch, setTranscriptSearch] = useState("");
  const [cleanTranscriptMode, setCleanTranscriptMode] = useState(true);

  const searchInputRef = useRef<HTMLInputElement>(null);

  // Identify currently selected session
  const selectedSession = useMemo(() => {
    if (!history.length) return undefined;
    if (chosenHistory) {
      const found = history.find((s) => s.id === chosenHistory);
      if (found) return found;
    }
    return history[0];
  }, [history, chosenHistory]);

  // Distilled and cleaned transcript for the selected session
  const distilledTranscript = useMemo(() => {
    if (!selectedSession?.transcripts || selectedSession.transcripts.length === 0)
      return null;
    return distillConversationTranscript(selectedSession.transcripts);
  }, [selectedSession]);

  // Synchronize title and notes draft when selected session changes
  useEffect(() => {
    if (selectedSession) {
      setTitleDraft(selectedSession.title ?? deriveSessionTitle(selectedSession));
      setNotesDraft(selectedSession.notes ?? "");
      setIsEditingTitle(false);
      setIsEditingNotes(false);
    }
  }, [selectedSession]);

  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    };
  }, []);

  // Flash copied feedback
  const flashCopied = (label: string) => {
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    setCopiedNotification(label);
    copiedTimer.current = setTimeout(() => setCopiedNotification(null), 2000);
  };

  // Filter history based on search, category, date
  const filteredHistory = useMemo(() => {
    const q = search.trim().toLowerCase();
    const now = Date.now();
    const oneDay = 24 * 60 * 60 * 1000;
    const oneWeek = 7 * oneDay;

    return history.filter((s) => {
      // Date filter
      if (dateFilter === "TODAY" && now - s.started > oneDay) return false;
      if (dateFilter === "WEEK" && now - s.started > oneWeek) return false;

      // Category filter
      if (categoryFilter !== "all") {
        const answers = s.answers ?? [];
        const matchesCategory = answers.some(
          (a) =>
            a.category === categoryFilter ||
            (categoryFilter === "coding" && (!!a.code || a.category === "coding")),
        );
        if (!matchesCategory) return false;
      }

      // Search query
      if (!q) return true;

      // Check title
      if (s.title && s.title.toLowerCase().includes(q)) return true;
      // Check tags
      if (s.tags && s.tags.some((t) => t.toLowerCase().includes(q))) return true;
      // Check notes
      if (s.notes && s.notes.toLowerCase().includes(q)) return true;

      // Check answers
      const answers = s.answers ?? [];
      const matchesAnswer = answers.some(
        (a) =>
          a.question.toLowerCase().includes(q) ||
          a.answer.toLowerCase().includes(q) ||
          a.keyPoints?.some((kp) => kp.toLowerCase().includes(q)) ||
          (a.code && a.code.toLowerCase().includes(q)),
      );
      if (matchesAnswer) return true;

      // Check transcripts
      const transcripts = s.transcripts ?? [];
      const matchesTranscript = transcripts.some((t) =>
        t.text.toLowerCase().includes(q),
      );
      return matchesTranscript;
    });
  }, [history, search, categoryFilter, dateFilter]);

  // Aggregate statistics
  const stats = useMemo(() => {
    let totalQuestions = 0;
    let totalTimeMs = 0;
    const catCounts: Record<string, number> = {};

    history.forEach((s) => {
      const answers = s.answers ?? [];
      totalQuestions += answers.length;
      if (s.ended) totalTimeMs += Math.max(0, s.ended - s.started);
      answers.forEach((a) => {
        const cat = a.category || "General";
        catCounts[cat] = (catCounts[cat] || 0) + 1;
      });
    });

    const hours = Math.floor(totalTimeMs / (1000 * 60 * 60));
    const minutes = Math.floor((totalTimeMs % (1000 * 60 * 60)) / (1000 * 60));
    const timeFormatted =
      hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m practice`;

    return {
      sessionCount: history.length,
      questionCount: totalQuestions,
      timeFormatted,
      topCategories: Object.entries(catCounts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3),
    };
  }, [history]);

  // Save updated session title
  const handleSaveTitle = async () => {
    if (!selectedSession) return;
    const trimmed = titleDraft.trim();
    if (!trimmed) {
      setTitleDraft(deriveSessionTitle(selectedSession));
      setIsEditingTitle(false);
      return;
    }
    await send({
      type: "updateSession",
      value: { id: selectedSession.id, title: trimmed },
    });
    setIsEditingTitle(false);
    onRefreshHistory();
  };

  // Save updated session notes
  const handleSaveNotes = async () => {
    if (!selectedSession) return;
    await send({
      type: "updateSession",
      value: { id: selectedSession.id, notes: notesDraft.trim() },
    });
    setIsEditingNotes(false);
    flashCopied("Notes saved");
    onRefreshHistory();
  };

  // Add tag
  const handleAddTag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSession || !newTagInput.trim()) return;
    const cleanTag = newTagInput
      .trim()
      .replace(/^#/, "")
      .slice(0, 30);
    const existingTags = selectedSession.tags || [];
    if (existingTags.includes(cleanTag)) {
      setNewTagInput("");
      return;
    }
    const updatedTags = [...existingTags, cleanTag];
    await send({
      type: "updateSession",
      value: { id: selectedSession.id, tags: updatedTags },
    });
    setNewTagInput("");
    onRefreshHistory();
  };

  // Remove tag
  const handleRemoveTag = async (tagToRemove: string) => {
    if (!selectedSession) return;
    const updatedTags = (selectedSession.tags || []).filter(
      (t) => t !== tagToRemove,
    );
    await send({
      type: "updateSession",
      value: { id: selectedSession.id, tags: updatedTags },
    });
    onRefreshHistory();
  };

  // Export current session as Markdown
  const handleExportSingleMarkdown = (session: SessionRecord) => {
    const md = exportSessionToMarkdown(session);
    const filename = `session-${new Date(session.started)
      .toISOString()
      .slice(0, 10)}-${session.id.slice(0, 6)}.md`;
    downloadFile(filename, md);
    flashCopied("Exported Markdown");
  };

  // Copy current session Markdown
  const handleCopySingleMarkdown = (session: SessionRecord) => {
    const md = exportSessionToMarkdown(session);
    onCopy(md);
    flashCopied("Markdown copied to clipboard");
  };

  // Export all sessions
  const handleExportAll = () => {
    if (!history.length) return;
    const md = exportAllSessionsToMarkdown(history);
    downloadFile(`interview-practice-export-${Date.now()}.md`, md);
    flashCopied("Exported all sessions");
  };

  return (
    <div className="history-page">
      {/* Top Banner & Stats Overview */}
      <header className="history-stats-banner">
        <div className="stats-group">
          <div className="stat-pill">
            <span className="stat-val">{stats.sessionCount}</span>
            <span className="stat-lbl">Sessions</span>
          </div>
          <div className="stat-pill">
            <span className="stat-val">{stats.questionCount}</span>
            <span className="stat-lbl">Questions</span>
          </div>
          <div className="stat-pill">
            <span className="stat-val">{stats.timeFormatted}</span>
            <span className="stat-lbl">Total Time</span>
          </div>
          {stats.topCategories.map(([cat, count]) => (
            <div key={cat} className="stat-pill category-pill">
              <span className="stat-val">{count}</span>
              <span className="stat-lbl">{cat}</span>
            </div>
          ))}
        </div>

        <div className="history-global-actions">
          {history.length > 0 && (
            <button
              type="button"
              className="action-btn"
              onClick={handleExportAll}
              title="Download entire history as Markdown"
            >
              <Icon name="download" size={14} />
              <span>Export All (.md)</span>
            </button>
          )}

          <ConfirmButton
            className="danger action-btn"
            label="Clear all"
            confirmLabel="Confirm delete all?"
            onConfirm={() => {
              void send({ type: "clearHistory" }).then(onRefreshHistory);
            }}
          />
        </div>
      </header>

      {/* Retention Notice if disabled */}
      {!retainHistory && (
        <div className="history-retention-notice" role="alert">
          <Icon name="clock" size={15} />
          <div>
            <strong>History retention is currently off.</strong> Future
            sessions won&apos;t be saved after restarting the application.
          </div>
          {onNavigateSettings && (
            <button
              type="button"
              className="inline-link-btn"
              onClick={onNavigateSettings}
            >
              Enable in Settings →
            </button>
          )}
        </div>
      )}

      {/* Copied Feedback Toast */}
      {copiedNotification && (
        <div className="history-toast" role="status">
          <Icon name="check" size={14} />
          <span>{copiedNotification}</span>
        </div>
      )}

      {/* Main Two-Panel Layout */}
      <div className="history-layout">
        {/* Left Panel: Sessions Browser */}
        <aside className="history-sidebar">
          {/* Search Bar */}
          <div className="history-search-wrapper">
            <Icon name="search" size={15} />
            <input
              ref={searchInputRef}
              type="text"
              className="history-search-input"
              placeholder="Search questions, code, transcripts…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search sessions"
            />
            {search && (
              <button
                type="button"
                className="search-clear-btn"
                onClick={() => setSearch("")}
                aria-label="Clear search"
              >
                <Icon name="close" size={13} />
              </button>
            )}
          </div>

          {/* Category & Date Filters */}
          <div className="history-filters-row">
            <div className="filter-pill-group" role="radiogroup" aria-label="Category filter">
              {(
                [
                  "all",
                  "coding",
                  "system-design",
                  "behavioral",
                  "technical",
                ] as const
              ).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className={`filter-chip ${categoryFilter === cat ? "active" : ""}`}
                  onClick={() => setCategoryFilter(cat)}
                >
                  {cat === "all"
                    ? "All"
                    : cat === "coding"
                      ? "Coding"
                      : cat === "system-design"
                        ? "System Design"
                        : cat === "behavioral"
                          ? "Behavioral"
                          : "Technical"}
                </button>
              ))}
            </div>

            <div className="date-filter-group">
              <select
                className="date-select"
                value={dateFilter}
                onChange={(e) =>
                  setDateFilter(e.target.value as "ALL" | "TODAY" | "WEEK")
                }
                aria-label="Filter by date range"
              >
                <option value="ALL">All time</option>
                <option value="TODAY">Today</option>
                <option value="WEEK">This week</option>
              </select>
            </div>
          </div>

          {/* Results count */}
          <div className="history-list-header">
            <span>
              {filteredHistory.length} of {history.length} sessions
            </span>
            {search && (
              <span className="search-match-text">
                matching &ldquo;{search}&rdquo;
              </span>
            )}
          </div>

          {/* Sessions List */}
          <div className="history-cards-scroll">
            {filteredHistory.map((s) => {
              const isSelected = selectedSession?.id === s.id;
              const title = deriveSessionTitle(s);
              const duration = formatDuration(s.started, s.ended);
              const timeAgo = formatRelativeTime(s.started);
              const hasCode = s.answers.some((a) => !!a.code);
              const codingCount = s.answers.filter((a) => !!a.code).length;

              return (
                <div
                  key={s.id}
                  className={`history-card ${isSelected ? "selected" : ""}`}
                  onClick={() => onSelectSession(s.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onSelectSession(s.id);
                    }
                  }}
                  aria-selected={isSelected}
                >
                  <div className="card-top-row">
                    <strong className="card-title" title={title}>
                      {title}
                    </strong>
                    <span className="card-time">{timeAgo}</span>
                  </div>

                  <div className="card-meta-row">
                    <span className="meta-pill">
                      <Icon name="clock" size={11} />
                      {duration}
                    </span>
                    <span className="meta-pill">
                      {s.answers.length}{" "}
                      {s.answers.length === 1 ? "answer" : "answers"}
                    </span>
                    {hasCode && (
                      <span className="meta-pill code-pill">
                        <Icon name="code" size={11} />
                        {codingCount} {codingCount === 1 ? "snippet" : "snippets"}
                      </span>
                    )}
                    {s.transcripts && s.transcripts.length > 0 && (
                      <span className="meta-pill transcript-pill">
                        <Icon name="mic" size={11} />
                        {s.transcripts.length} turns
                      </span>
                    )}
                  </div>

                  {/* Tags */}
                  {s.tags && s.tags.length > 0 && (
                    <div className="card-tags-row">
                      {s.tags.slice(0, 3).map((tag) => (
                        <span key={tag} className="tag-badge">
                          #{tag}
                        </span>
                      ))}
                      {s.tags.length > 3 && (
                        <span className="tag-more">
                          +{s.tags.length - 3}
                        </span>
                      )}
                    </div>
                  )}

                  {/* Actions */}
                  <div
                    className="card-quick-actions"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      className="card-action-btn"
                      title="Export as Markdown"
                      onClick={() => handleExportSingleMarkdown(s)}
                    >
                      <Icon name="download" size={13} />
                    </button>
                    <ConfirmButton
                      ariaLabel="Delete session"
                      icon="close"
                      className="card-action-btn danger"
                      confirmLabel="Delete?"
                      onConfirm={() => {
                        void send({
                          type: "deleteSession",
                          value: s.id,
                        }).then(onRefreshHistory);
                      }}
                    />
                  </div>
                </div>
              );
            })}

            {!filteredHistory.length && (
              <div className="history-empty-state">
                <div className="empty-icon-wrap">
                  <Icon name="search" size={24} />
                </div>
                <h3>No sessions match your filter</h3>
                <p>Try clearing your search terms or selecting another category.</p>
                {(search || categoryFilter !== "all" || dateFilter !== "ALL") && (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      setSearch("");
                      setCategoryFilter("all");
                      setDateFilter("ALL");
                    }}
                  >
                    Reset all filters
                  </button>
                )}
              </div>
            )}
          </div>
        </aside>

        {/* Right Panel: Selected Session Deep-Dive */}
        <main className="history-detail-panel">
          {selectedSession ? (
            <div className="history-detail-content">
              {/* Session Top Bar */}
              <div className="session-detail-header">
                <div className="session-title-container">
                  {isEditingTitle ? (
                    <div className="title-edit-form">
                      <input
                        type="text"
                        className="title-edit-input"
                        value={titleDraft}
                        onChange={(e) => setTitleDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") void handleSaveTitle();
                          if (e.key === "Escape") setIsEditingTitle(false);
                        }}
                        autoFocus
                        maxLength={120}
                        aria-label="Edit session title"
                      />
                      <button
                        type="button"
                        className="primary save-btn"
                        onClick={handleSaveTitle}
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        className="cancel-btn"
                        onClick={() => setIsEditingTitle(false)}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="title-display-row">
                      <h2>{deriveSessionTitle(selectedSession)}</h2>
                      <button
                        type="button"
                        className="edit-icon-btn"
                        title="Edit title"
                        onClick={() => {
                          setTitleDraft(deriveSessionTitle(selectedSession));
                          setIsEditingTitle(true);
                        }}
                      >
                        <Icon name="edit" size={14} />
                      </button>
                    </div>
                  )}

                  <div className="session-meta-line">
                    <span>
                      <Icon name="calendar" size={13} />
                      {new Date(selectedSession.started).toLocaleString()}
                    </span>
                    <span>·</span>
                    <span>
                      <Icon name="clock" size={13} />
                      Duration:{" "}
                      {formatDuration(
                        selectedSession.started,
                        selectedSession.ended,
                      )}
                    </span>
                    <span>·</span>
                    <span>
                      <Icon name="mic" size={13} />
                      {selectedSession.transcripts?.length || 0} spoken turns
                    </span>
                    <span>·</span>
                    <span
                      className={`status-chip ${selectedSession.ended ? "done" : "live"}`}
                    >
                      {selectedSession.ended ? "Completed" : "Interrupted"}
                    </span>
                  </div>
                </div>

                {/* Session Action Toolbar */}
                <div className="session-actions-toolbar">
                  <button
                    type="button"
                    className="toolbar-btn"
                    onClick={() => handleExportSingleMarkdown(selectedSession)}
                    title="Download as Markdown"
                  >
                    <Icon name="download" size={14} />
                    <span>Export .md</span>
                  </button>
                  <button
                    type="button"
                    className="toolbar-btn"
                    onClick={() => handleCopySingleMarkdown(selectedSession)}
                    title="Copy full session notes to clipboard"
                  >
                    <Icon name="copy" size={14} />
                    <span>Copy notes</span>
                  </button>
                  <ConfirmButton
                    className="toolbar-btn danger"
                    label="Delete"
                    icon="close"
                    confirmLabel="Confirm delete?"
                    onConfirm={() => {
                      void send({
                        type: "deleteSession",
                        value: selectedSession.id,
                      }).then(onRefreshHistory);
                    }}
                  />
                </div>
              </div>

              {/* Tags & Notes Drawer */}
              <div className="session-annotations">
                {/* Tags Row */}
                <div className="session-tags-editor">
                  <span className="tags-label">
                    <Icon name="tag" size={12} />
                    Tags:
                  </span>
                  <div className="tags-chips-list">
                    {(selectedSession.tags || []).map((t) => (
                      <span key={t} className="active-tag-chip">
                        #{t}
                        <button
                          type="button"
                          className="remove-tag-btn"
                          aria-label={`Remove tag ${t}`}
                          onClick={() => handleRemoveTag(t)}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                    <form onSubmit={handleAddTag} className="add-tag-form">
                      <input
                        type="text"
                        placeholder="+ Add tag…"
                        className="add-tag-input"
                        value={newTagInput}
                        onChange={(e) => setNewTagInput(e.target.value)}
                        maxLength={25}
                      />
                    </form>
                  </div>
                </div>

                {/* Notes Accordion */}
                <div className="session-notes-box">
                  <div className="notes-box-header">
                    <span className="notes-label">
                      📝 Personal Practice Notes &amp; Reflections
                    </span>
                    {!isEditingNotes && (
                      <button
                        type="button"
                        className="inline-edit-btn"
                        onClick={() => setIsEditingNotes(true)}
                      >
                        {selectedSession.notes ? "Edit notes" : "+ Add notes"}
                      </button>
                    )}
                  </div>
                  {isEditingNotes ? (
                    <div className="notes-editor">
                      <textarea
                        className="notes-textarea"
                        placeholder="Write down reflections, what went well, areas for improvement, or interviewer feedback…"
                        value={notesDraft}
                        onChange={(e) => setNotesDraft(e.target.value)}
                        rows={3}
                        maxLength={5000}
                      />
                      <div className="notes-actions">
                        <button
                          type="button"
                          className="primary"
                          onClick={handleSaveNotes}
                        >
                          Save Notes
                        </button>
                        <button
                          type="button"
                          className="secondary"
                          onClick={() => setIsEditingNotes(false)}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div
                      className={`notes-preview ${selectedSession.notes ? "" : "empty"}`}
                      onClick={() => setIsEditingNotes(true)}
                    >
                      {selectedSession.notes || (
                        <em>
                          No notes written for this session yet. Click here to add
                          feedback or follow-up items.
                        </em>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Segmented View Switcher */}
              <div
                className="session-tabs-bar"
                role="tablist"
                aria-label="Session sections"
              >
                <button
                  type="button"
                  role="tab"
                  className={`tab-btn ${activeTab === "QA" ? "active" : ""}`}
                  aria-selected={activeTab === "QA"}
                  onClick={() => setActiveTab("QA")}
                >
                  Questions &amp; Answers ({selectedSession.answers.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  className={`tab-btn ${activeTab === "TRANSCRIPT" ? "active" : ""}`}
                  aria-selected={activeTab === "TRANSCRIPT"}
                  onClick={() => setActiveTab("TRANSCRIPT")}
                >
                  <Icon name="mic" size={13} />
                  Live Audio Transcript (
                  {selectedSession.transcripts?.length || 0})
                </button>
                <button
                  type="button"
                  role="tab"
                  className={`tab-btn ${activeTab === "ANALYTICS" ? "active" : ""}`}
                  aria-selected={activeTab === "ANALYTICS"}
                  onClick={() => setActiveTab("ANALYTICS")}
                >
                  Session Insights
                </button>
              </div>

              {/* Tab 1: Questions & Answers */}
              {activeTab === "QA" && (
                <div className="qa-tab-view">
                  {selectedSession.answers.map((a, i) => (
                    <div key={i} className="history-qa-card">
                      <div className="history-qa-header">
                        <span className="qa-num-badge">Q{i + 1}</span>
                        {a.category && (
                          <span className="category-pill">{a.category}</span>
                        )}
                        {a.language && (
                          <span className="lang-pill">{a.language}</span>
                        )}
                        <div className="qa-actions">
                          <button
                            type="button"
                            className="secondary action-pill"
                            title="Open in interview mode"
                            onClick={() => onPracticeAgain(a.question)}
                          >
                            Practice again →
                          </button>
                          <button
                            type="button"
                            className="secondary action-pill"
                            title="Discuss with Gemini in Chat"
                            onClick={() => onAskGemini(a.question)}
                          >
                            Ask Gemini ↗
                          </button>
                          <button
                            type="button"
                            className="secondary action-pill"
                            title="Copy answer text"
                            onClick={() => {
                              onCopy(a.answer);
                              flashCopied("Answer copied");
                            }}
                          >
                            <Icon name="copy" size={12} />
                            <span>Copy</span>
                          </button>
                        </div>
                      </div>

                      <AnswerCard
                        answer={a}
                        busy={false}
                        onCopy={onCopy}
                        onAction={(instruction) =>
                          onPracticeAgain(a.question, instruction)
                        }
                      />
                    </div>
                  ))}

                  {!selectedSession.answers.length && (
                    <div className="history-empty-state">
                      <p>
                        No questions or answers were generated during this
                        session.
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* Tab 2: Audio Transcript Timeline */}
              {activeTab === "TRANSCRIPT" && (
                <div className="transcript-tab-view">
                  <div className="transcript-toolbar">
                    <input
                      type="text"
                      className="transcript-search-input"
                      placeholder="Filter spoken dialogue…"
                      value={transcriptSearch}
                      onChange={(e) => setTranscriptSearch(e.target.value)}
                    />

                    <div
                      className="segmented-toggle transcript-mode-toggle"
                      role="group"
                      aria-label="Transcript view mode"
                    >
                      <button
                        type="button"
                        className={`segment-btn ${cleanTranscriptMode ? "active" : ""}`}
                        onClick={() => setCleanTranscriptMode(true)}
                        title="Speech disfluencies, fillers, and chatter stripped out"
                      >
                        <span>✨ Cleaned &amp; Focused</span>
                      </button>
                      <button
                        type="button"
                        className={`segment-btn ${!cleanTranscriptMode ? "active" : ""}`}
                        onClick={() => setCleanTranscriptMode(false)}
                        title="Raw speech recognition segments"
                      >
                        <span>Raw stream</span>
                      </button>
                    </div>

                    {selectedSession.transcripts?.length > 0 && (
                      <button
                        type="button"
                        className="secondary action-pill"
                        onClick={() => {
                          const targetSegments =
                            cleanTranscriptMode && distilledTranscript
                              ? distilledTranscript.cleanedSegments
                              : selectedSession.transcripts;
                          const full = targetSegments
                            .map(
                              (t) =>
                                `[${formatTranscriptOffset(t.timestamp - selectedSession.started)}] ${t.speaker || "Interviewer"}: ${t.text}`,
                            )
                            .join("\n");
                          onCopy(full);
                          flashCopied(
                            cleanTranscriptMode
                              ? "Clean transcript copied"
                              : "Raw transcript copied",
                          );
                        }}
                      >
                        <Icon name="copy" size={13} />
                        <span>Copy dialogue</span>
                      </button>
                    )}
                  </div>

                  {/* Distilled Key Points & Constraints Card */}
                  {cleanTranscriptMode && distilledTranscript && (
                    <div className="distilled-summary-card">
                      <div className="distilled-card-header">
                        <h4>🎯 Distilled Discussion Points &amp; Constraints</h4>
                        <span className="distilled-badge">No Fillers</span>
                      </div>

                      {distilledTranscript.technicalConstraints.length > 0 && (
                        <div className="distilled-section">
                          <span className="distilled-subhead">
                            Technical Constraints &amp; Specs:
                          </span>
                          <div className="constraints-chips-row">
                            {distilledTranscript.technicalConstraints.map((c) => (
                              <span key={c} className="constraint-pill">
                                {c}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      {distilledTranscript.questions.length > 0 && (
                        <div className="distilled-section">
                          <span className="distilled-subhead">
                            Interviewer Questions:
                          </span>
                          <ul className="questions-bullet-list">
                            {distilledTranscript.questions.map((q, idx) => (
                              <li key={idx}>
                                <span>{q}</span>
                                <button
                                  type="button"
                                  className="inline-ask-btn"
                                  title="Practice this question"
                                  onClick={() => onPracticeAgain(q)}
                                >
                                  Practice →
                                </button>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {distilledTranscript.keyTopics.length > 0 && (
                        <div className="distilled-section">
                          <span className="distilled-subhead">
                            Topics Discussed:
                          </span>
                          <div className="topics-chips-row">
                            {distilledTranscript.keyTopics.map((topic) => (
                              <span key={topic} className="topic-chip">
                                #{topic}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="transcript-timeline">
                    {(
                      (cleanTranscriptMode && distilledTranscript
                        ? distilledTranscript.cleanedSegments
                        : selectedSession.transcripts) || []
                    )
                      .filter((t) =>
                        transcriptSearch.trim()
                          ? t.text
                              .toLowerCase()
                              .includes(transcriptSearch.trim().toLowerCase())
                          : true,
                      )
                      .map((t, idx) => {
                        const offset = formatTranscriptOffset(
                          t.timestamp - selectedSession.started,
                        );
                        const isCandidate =
                          t.speaker?.toLowerCase().includes("candidate") ||
                          t.speaker?.toLowerCase().includes("user");

                        return (
                          <div
                            key={t.id || idx}
                            className={`transcript-bubble ${isCandidate ? "candidate" : "interviewer"}`}
                          >
                            <div className="bubble-meta">
                              <span className="bubble-speaker">
                                {t.speaker || "Interviewer"}
                              </span>
                              <span className="bubble-time">{offset}</span>
                            </div>
                            <div className="bubble-text">{t.text}</div>
                          </div>
                        );
                      })}

                    {(!selectedSession.transcripts ||
                      selectedSession.transcripts.length === 0) && (
                      <div className="history-empty-state">
                        <Icon name="mic" size={24} />
                        <h3>No audio transcript recorded</h3>
                        <p>
                          Spoken interviewer dialogue will appear here when a Live
                          interview session with microphone or system audio
                          capture is active.
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Tab 3: Session Insights */}
              {activeTab === "ANALYTICS" && (
                <div className="insights-tab-view">
                  <div className="insights-grid">
                    <div className="card insight-card">
                      <h3>Breakdown by Category</h3>
                      <div className="insight-bars">
                        {Object.entries(
                          selectedSession.answers.reduce(
                            (acc, a) => {
                              const c = a.category || "General";
                              acc[c] = (acc[c] || 0) + 1;
                              return acc;
                            },
                            {} as Record<string, number>,
                          ),
                        ).map(([cat, count]) => {
                          const pct = Math.round(
                            (count / selectedSession.answers.length) * 100,
                          );
                          return (
                            <div key={cat} className="bar-row">
                              <div className="bar-label">
                                <span>{cat}</span>
                                <span>
                                  {count} ({pct}%)
                                </span>
                              </div>
                              <div className="bar-track">
                                <div
                                  className="bar-fill"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    <div className="card insight-card">
                      <h3>Code Implementations</h3>
                      <p>
                        {selectedSession.answers.filter((a) => !!a.code).length}{" "}
                        of {selectedSession.answers.length} questions included a
                        full runnable code solution.
                      </p>
                      <div className="languages-list">
                        {Array.from(
                          new Set(
                            selectedSession.answers
                              .map((a) => a.language)
                              .filter(Boolean),
                          ),
                        ).map((lang) => (
                          <span key={lang} className="lang-pill">
                            {lang}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="card insight-card">
                      <h3>Complexity Analysis</h3>
                      <div className="complexity-list">
                        {selectedSession.answers
                          .filter((a) => a.timeComplexity || a.spaceComplexity)
                          .map((a, i) => (
                            <div key={i} className="complexity-item">
                              <strong>Q{i + 1}:</strong> {a.question.slice(0, 35)}
                              …
                              <div>
                                {a.timeComplexity && (
                                  <span>Time: {a.timeComplexity}</span>
                                )}
                                {a.spaceComplexity && (
                                  <span>Space: {a.spaceComplexity}</span>
                                )}
                              </div>
                            </div>
                          ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="history-empty-state main-empty">
              <div className="empty-icon-wrap">
                <Icon name="History" size={32} />
              </div>
              <h2>Select an interview session</h2>
              <p>
                Pick a past session from the sidebar to review questions, code
                implementations, and transcript recordings.
              </p>
            </div>
          )}
        </main>
      </div>
    </div>
  );
});
