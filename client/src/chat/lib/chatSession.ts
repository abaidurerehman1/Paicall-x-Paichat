/** Stable dashboard session for a logged-in user + bot (syncs across devices). */
export function dashboardSessionId(userId: string, chatbotId: string): string {
  return `dash_user_${userId}_${chatbotId}`;
}

/**
 * Chat session id used when loading/saving message history.
 * - Dashboard (with userId): deterministic per user+bot so history syncs across devices.
 * - Public/embed: random per-browser id in localStorage (visitors stay isolated).
 */
export function getChatSessionId(
  scope: "dash" | "pub",
  chatbotId: string,
  userId?: string | null,
): string {
  if (scope === "dash" && userId) {
    const id = dashboardSessionId(userId, chatbotId);
    try {
      localStorage.setItem(`paichat_chat_session_${scope}_${chatbotId}`, id);
    } catch {
      /* private mode / quota — still return stable id */
    }
    return id;
  }

  const key = `paichat_chat_session_${scope}_${chatbotId}`;
  try {
    const existing = localStorage.getItem(key);
    if (existing) return existing;
    const id =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? `${scope}_${chatbotId}_${crypto.randomUUID()}`
        : `${scope}_${chatbotId}_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    localStorage.setItem(key, id);
    return id;
  } catch {
    return `${scope}_${chatbotId}_${Date.now()}`;
  }
}

/** CHT-07: a random visitor id kept in this browser per chatbot (its earlier chats are the AI's context). */
export function getVisitorId(chatbotId: string): string | null {
  const key = `paichat_visitor_${chatbotId}`;
  try {
    const existing = localStorage.getItem(key);
    if (existing && /^[A-Za-z0-9_-]{12,80}$/.test(existing)) return existing;
    const id = `v_${typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().replace(/-/g, "") : `${Date.now()}${Math.random().toString(36).slice(2)}`}`;
    localStorage.setItem(key, id);
    return id;
  } catch {
    return null;
  }
}

export type StoredChatMessage = {
  role: "user" | "assistant";
  content: string;
};

export function mapApiMessages(
  rows: Array<{ role?: string; content?: string }>,
): StoredChatMessage[] {
  return rows
    .filter((r) => r?.content && (r.role === "user" || r.role === "assistant"))
    .map((r) => ({
      role: r.role as "user" | "assistant",
      content: String(r.content),
    }));
}
