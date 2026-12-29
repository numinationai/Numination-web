import { supabase } from "../../shared/lib/supabase";

export type ChatSummary = {
  id: string;
  title?: string | null;
  created_at?: string;
  updated_at?: string;
  createdAt?: string;
  updatedAt?: string;
};

export type ChatMessage = {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  created_at?: string;
};

const CHAT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidChatId(value: unknown): value is string {
  return typeof value === "string" && CHAT_ID_PATTERN.test(value);
}

function requireChatId(value: unknown): string {
  if (!isValidChatId(value)) {
    throw new Error("No se puede consultar esta conversación: falta un ID de chat válido.");
  }
  return value;
}

function apiBase(): string {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!base) throw new Error("Falta NEXT_PUBLIC_SUPABASE_URL");
  return `${base.replace(/\/+$/, "")}/functions/v1/api`;
}

async function token(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  if (typeof path !== "string" || !path.startsWith("/")) {
    throw new Error("La ruta de la API debe ser una ruta relativa válida.");
  }
  const chatMessagesMatch = path.match(/^\/chats\/([^/]+)\/messages(?:[?#]|$)/);
  if (chatMessagesMatch) {
    let chatId = chatMessagesMatch[1];
    try { chatId = decodeURIComponent(chatId); } catch {
      throw new Error("El ID de la conversación no tiene un formato válido.");
    }
    requireChatId(chatId);
  }

  const access = await token();
  if (!access) throw new Error("UNAUTHENTICATED");

  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  headers.set("Authorization", `Bearer ${access}`);
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (key) headers.set("apikey", key);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(`${apiBase()}${path}`, {
    ...init,
    headers,
    cache: "no-store",
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(String(json.error || json.message || res.statusText));
  }
  return json as T;
}

export async function listChats(): Promise<ChatSummary[]> {
  const data = await apiFetch<{ chats?: ChatSummary[] } | ChatSummary[]>(
    "/chats",
  );
  if (Array.isArray(data)) return data;
  return data.chats ?? [];
}

export async function createChat(title?: string): Promise<ChatSummary> {
  const data = await apiFetch<{ chat?: ChatSummary }>("/chats", {
    method: "POST",
    body: JSON.stringify({
      title: title || "Nuevo chat",
      mode: "chat",
      isGhost: false,
    }),
  });
  if (!isValidChatId(data.chat?.id)) {
    throw new Error("El servidor no devolvió un ID válido para el chat creado.");
  }
  return data.chat;
}

export async function listMessages(chatId: string): Promise<ChatMessage[]> {
  const id = requireChatId(chatId);
  const data = await apiFetch<
    { messages?: ChatMessage[] } | ChatMessage[]
  >(`/chats/${encodeURIComponent(id)}/messages`);
  if (Array.isArray(data)) return data;
  return data.messages ?? [];
}

export type AiChatJob = {
  jobId: string;
  status: "queued" | "processing" | "completed" | "failed" | string;
  pollAfterMs?: number | null;
  streamText?: string;
  result?: {
    response?: string;
    userMessageId?: string;
    assistantMessageId?: string;
    remainingCredits?: number;
  } | null;
  error?: { code?: string; message?: string } | null;
};

export type AiChatStreamDone = {
  response?: string;
  userMessageId?: string;
  assistantMessageId?: string;
  remainingCredits?: number;
  sources?: Array<{ title?: string; url?: string }>;
};

export async function streamChatMessage(
  prompt: string,
  chatId: string,
  onToken: (delta: string) => void,
  onStarted?: () => void,
): Promise<AiChatStreamDone> {
  const id = requireChatId(chatId);
  const access = await token();
  if (!access) throw new Error("UNAUTHENTICATED");

  const headers = new Headers({
    Accept: "text/event-stream",
    Authorization: `Bearer ${access}`,
    "Content-Type": "application/json",
  });
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (key) headers.set("apikey", key);

  const response = await fetch(`${apiBase()}/ai/chat/stream`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      prompt,
      mode: "chat",
      overthink: false,
      webSearch: false,
      chatId: id,
    }),
    cache: "no-store",
  });

  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(String(body.error || body.message || response.statusText));
  }
  if (!response.body) throw new Error("El servidor no abrió el flujo de respuesta.");
  onStarted?.();

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let completed: AiChatStreamDone | null = null;

  const processFrame = (frame: string) => {
    let name = "message";
    const data: string[] = [];
    for (const line of frame.split("\n")) {
      if (line.startsWith("event:")) name = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
    if (!data.length) return;

    let payload: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(data.join("\n"));
      payload = parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : {};
    } catch {
      payload = {};
    }

    if (name === "token") {
      const delta = typeof payload.delta === "string" ? payload.delta : "";
      if (delta) onToken(delta);
    } else if (name === "done") {
      completed = payload as AiChatStreamDone;
    } else if (name === "error") {
      throw new Error(String(payload.error || "La generación se interrumpió."));
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      buffer = buffer.replace(/\r\n/g, "\n");
      let boundary = buffer.indexOf("\n\n");
      while (boundary >= 0) {
        processFrame(buffer.slice(0, boundary));
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf("\n\n");
      }
    }
    buffer += decoder.decode();
    buffer = buffer.replace(/\r\n/g, "\n");
    if (buffer.trim()) processFrame(buffer);
  } finally {
    try { await reader.cancel(); } catch { /* Stream already closed. */ }
  }

  const finalPayload = completed as AiChatStreamDone | null;
  if (finalPayload === null) throw new Error("El flujo terminó sin un evento final.");
  return finalPayload;
}

export async function queueChatMessage(
  prompt: string,
  chatId: string,
): Promise<{ jobId: string; pollAfterMs: number }> {
  const id = requireChatId(chatId);
  const data = await apiFetch<{ jobId?: string; pollAfterMs?: number }>(
    "/ai/chat/queue",
    {
      method: "POST",
      body: JSON.stringify({
        prompt,
        mode: "chat",
        overthink: false,
        webSearch: false,
        chatId: id,
      }),
    },
  );

  if (!data.jobId) {
    throw new Error("La API no devolvió el identificador de la respuesta.");
  }

  return {
    jobId: data.jobId,
    pollAfterMs: typeof data.pollAfterMs === "number" ? data.pollAfterMs : 1500,
  };
}

export async function getChatAiJob(jobId: string): Promise<AiChatJob> {
  if (!isValidChatId(jobId)) throw new Error("El identificador de la respuesta no es válido.");
  return apiFetch<AiChatJob>(`/ai/jobs/${encodeURIComponent(jobId)}`);
}
