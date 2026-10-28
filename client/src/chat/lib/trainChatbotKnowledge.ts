import { api, authFetch, getApiBase } from "@/chat/lib/api";

export async function createSimpleBot(form: {
  name: string;
  details?: string;
  url?: string;
  welcome?: string;
  files?: File[];
}) {
  const fd = new FormData();
  fd.append("name", form.name);
  if (form.details) fd.append("details", form.details);
  if (form.url) fd.append("url", form.url);
  if (form.welcome) fd.append("welcome", form.welcome);
  for (const f of form.files || []) fd.append("files", f);

  const res = await authFetch(`${getApiBase()}/api/chat-platform/simple-bot`, {
    method: "POST",
    body: fd,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Failed to create chatbot");
  return data as { data: { id: string; name: string }; trained: unknown[] };
}

export async function addKnowledgeText(chatbotId: string, fileName: string, content: string) {
  return api("/api/knowledge/text", {
    method: "POST",
    body: JSON.stringify({ chatbot_id: chatbotId, file_name: fileName, content }),
  });
}

export async function addKnowledgeUrl(chatbotId: string, url: string) {
  return api("/api/knowledge/url", {
    method: "POST",
    body: JSON.stringify({ chatbot_id: chatbotId, url }),
  });
}

export async function addKnowledgeFile(chatbotId: string, file: File) {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("chatbot_id", chatbotId);
  const res = await authFetch(`${getApiBase()}/api/chat-platform/knowledge/upload`, {
    method: "POST",
    body: fd,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Upload failed");
  return data;
}
