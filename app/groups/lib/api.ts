import { SupabaseClient } from "@supabase/supabase-js";
import { apiFetch } from "@/app/chat/lib/api";
import { supabase } from "@/app/shared/lib/supabase";

const db = supabase as unknown as SupabaseClient<any>;

export type GroupChat = {
  id: string; owner_id: string; title: string; max_members: number;
  created_at: string; updated_at: string; membersCount: number; myRole: string;
};
export type GroupMember = {
  user_id: string; display_name: string; avatar_url: string | null;
  member_role: string; joined_at: string;
};
export type GroupMessage = {
  id: string; chat_id: string; sender_id: string | null;
  requested_by?: string | null; kind: string; content: string; created_at: string;
};

export async function hasBusinessAccess(): Promise<boolean> {
  const result = await apiFetch<{ user?: { plan?: string } }>("/auth/me");
  return result.user?.plan?.toLowerCase() === "business";
}
export async function getCurrentGroupUserId(): Promise<string> {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user?.id) throw new Error("UNAUTHENTICATED");
  return data.user.id;
}
function throwDatabaseError(error: { message?: string; code?: string } | null): void {
  if (error) throw new Error(error.code ? error.code + ": " + error.message : error.message || "DATABASE_ERROR");
}

export async function listGroupChats(): Promise<GroupChat[]> {
  const userId = await getCurrentGroupUserId();
  const membershipsResult = await db.from("shared_chat_members").select("chat_id, role").eq("user_id", userId);
  throwDatabaseError(membershipsResult.error);
  const memberships = membershipsResult.data ?? [];
  const ids = Array.from(new Set(memberships.map((row: any) => String(row.chat_id))));
  if (!ids.length) return [];
  const [chatsResult, membersResult] = await Promise.all([
    db.from("shared_chats").select("id, owner_id, title, max_members, created_at, updated_at")
      .in("id", ids).is("archived_at", null).order("updated_at", { ascending: false }),
    db.from("shared_chat_members").select("chat_id, user_id, role").in("chat_id", ids),
  ]);
  throwDatabaseError(chatsResult.error);
  throwDatabaseError(membersResult.error);
  const memberRows = membersResult.data ?? [];
  return (chatsResult.data ?? []).map((chat: any) => {
    const own = memberships.find((item: any) => item.chat_id === chat.id);
    return {
      id: String(chat.id), owner_id: String(chat.owner_id), title: String(chat.title || "Chat grupal"),
      max_members: Number(chat.max_members || 10), created_at: String(chat.created_at),
      updated_at: String(chat.updated_at),
      membersCount: memberRows.filter((item: any) => item.chat_id === chat.id).length,
      myRole: String(own?.role || "member"),
    };
  });
}

export async function getGroupConversation(chatId: string): Promise<{
  group: Omit<GroupChat, "membersCount" | "myRole">; members: GroupMember[]; messages: GroupMessage[];
}> {
  const groupResult = await db.from("shared_chats")
    .select("id, owner_id, title, max_members, created_at, updated_at")
    .eq("id", chatId).is("archived_at", null).maybeSingle();
  throwDatabaseError(groupResult.error);
  if (!groupResult.data) throw new Error("NOT_A_CHAT_MEMBER");
  const [membersResult, messagesResult] = await Promise.all([
    db.rpc("get_shared_chat_members", { p_chat_id: chatId }),
    db.from("shared_chat_messages").select("id, chat_id, sender_id, requested_by, kind, content, created_at")
      .eq("chat_id", chatId).order("created_at", { ascending: true }).limit(250),
  ]);
  throwDatabaseError(membersResult.error);
  throwDatabaseError(messagesResult.error);
  return {
    group: groupResult.data as Omit<GroupChat, "membersCount" | "myRole">,
    members: (membersResult.data ?? []) as GroupMember[],
    messages: (messagesResult.data ?? []) as GroupMessage[],
  };
}

export async function createGroupChat(title: string): Promise<string> {
  if (!title.trim() || title.trim().length > 120) throw new Error("INVALID_CHAT_TITLE");
  const { data, error } = await db.rpc("create_shared_chat", { p_title: title.trim() });
  throwDatabaseError(error);
  const id = String(data ?? "");
  if (!id) throw new Error("SHARED_CHAT_CREATE_FAILED");
  return id;
}
export async function createGroupInvite(chatId: string, remainingPlaces: number): Promise<string> {
  const { data, error } = await db.rpc("create_shared_chat_invite", {
    p_chat_id: chatId, p_expires_in_hours: 168,
    p_max_uses: Math.max(1, Math.min(9, remainingPlaces)),
  });
  throwDatabaseError(error);
  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.invite_token) throw new Error("INVITE_CREATE_FAILED");
  return String(row.invite_token);
}
export async function joinGroupChat(value: string): Promise<string> {
  const input = value.trim();
  let token = input;
  try {
    const url = new URL(input);
    token = url.searchParams.get("invite") || url.searchParams.get("token") || input;
  } catch { /* Puede ser un token pegado directamente. */ }
  if (!token || token.length < 32) throw new Error("INVITE_INVALID_OR_EXPIRED");
  const { data, error } = await db.rpc("join_shared_chat", { p_token: token });
  throwDatabaseError(error);
  const id = String(data ?? "");
  if (!id) throw new Error("INVITE_INVALID_OR_EXPIRED");
  return id;
}
export async function sendGroupMessage(chatId: string, content: string): Promise<void> {
  const userId = await getCurrentGroupUserId();
  const text = content.trim();
  if (!text || text.length > 20000) return;
  const { error } = await db.from("shared_chat_messages").insert({
    chat_id: chatId, sender_id: userId, kind: "text", content: text, attachments: [], metadata: {},
  });
  throwDatabaseError(error);
}
export function subscribeGroupMessages(chatId: string, onChange: () => void): () => void {
  const channel = supabase.channel("shared-chat-" + chatId)
    .on("postgres_changes", {
      event: "*", schema: "public", table: "shared_chat_messages", filter: "chat_id=eq." + chatId,
    }, onChange).subscribe();
  return () => { void supabase.removeChannel(channel); };
}
