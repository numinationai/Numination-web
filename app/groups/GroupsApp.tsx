"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Copy, Link2, Loader2, MessageCircle, Plus, RefreshCw, Search, Send, ShieldCheck, Users, X } from "lucide-react";
import { WorkspaceShell } from "@/app/workspace/WorkspaceShell";
import {
  createGroupChat, createGroupInvite, getCurrentGroupUserId, getGroupConversation, hasBusinessAccess,
  joinGroupChat, listGroupChats, sendGroupMessage, subscribeGroupMessages,
  type GroupChat, type GroupMember, type GroupMessage,
} from "./lib/api";
import styles from "./groups.module.css";

function friendlyError(cause: unknown): string {
  const value = cause instanceof Error ? cause.message : String(cause);
  const code = value.toUpperCase();
  if (code.includes("BUSINESS_PLAN_REQUIRED")) return "Esta función requiere un plan Business activo.";
  if (code.includes("INVITE_INVALID_OR_EXPIRED")) return "El enlace de invitación no es válido o ya venció.";
  if (code.includes("SHARED_CHAT_FULL") || code.includes("INVITE_USES_EXCEED_REMAINING_CAPACITY")) return "El grupo alcanzó el límite de 10 integrantes.";
  if (code.includes("NOT_A_CHAT_MEMBER") || code.includes("CHAT_MEMBERSHIP_REQUIRED")) return "Ya no tienes acceso a este grupo.";
  if (code.includes("CHAT_ADMIN_REQUIRED")) return "Solo el propietario o un administrador puede generar invitaciones.";
  if (code.includes("UNAUTHENTICATED")) return "La sesión expiró. Inicia sesión nuevamente.";
  return value.split(":").slice(-1)[0]?.trim() || "No se pudo completar la operación.";
}
function initials(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() || "").join("") || "U";
}
function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat("es-CO", { hour: "numeric", minute: "2-digit" }).format(date);
}

export function GroupsApp() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const inviteFromUrl = searchParams.get("invite") || "";
  const [checkingAccess, setCheckingAccess] = useState(true);
  const [authorized, setAuthorized] = useState(false);
  const [gateError, setGateError] = useState("");
  const [userId, setUserId] = useState("");
  const [groups, setGroups] = useState<GroupChat[]>([]);
  const [loadingGroups, setLoadingGroups] = useState(false);
  const [groupsError, setGroupsError] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(() => searchParams.get("group"));
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [messages, setMessages] = useState<GroupMessage[]>([]);
  const [loadingConversation, setLoadingConversation] = useState(false);
  const [conversationError, setConversationError] = useState("");
  const [search, setSearch] = useState("");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [joinOpen, setJoinOpen] = useState(false);
  const [inviteValue, setInviteValue] = useState("");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteLink, setInviteLink] = useState("");
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (inviteFromUrl) {
      setInviteValue(window.location.href);
      setJoinOpen(true);
    }
  }, [inviteFromUrl]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const business = await hasBusinessAccess();
        if (!alive) return;
        if (!business) {
          router.replace("/plans");
          return;
        }
        const id = await getCurrentGroupUserId();
        if (!alive) return;
        setUserId(id);
        setAuthorized(true);
        setLoadingGroups(true);
        const rows = await listGroupChats();
        if (!alive) return;
        setGroups(rows);
        if (!selectedId && rows.length) setSelectedId(rows[0].id);
      } catch (cause) {
        if (!alive) return;
        const text = friendlyError(cause);
        if (text.includes("sesión expiró")) router.replace("/auth/login?next=/groups");
        else setGateError(text);
      } finally {
        if (alive) {
          setCheckingAccess(false);
          setLoadingGroups(false);
        }
      }
    })();
    return () => { alive = false; };
  // Revalidate the effective Business entitlement whenever this protected page mounts.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  useEffect(() => {
    if (!authorized || !selectedId) {
      setMembers([]);
      setMessages([]);
      return;
    }
    let alive = true;
    const load = async () => {
      try {
        setLoadingConversation(true);
        setConversationError("");
        const result = await getGroupConversation(selectedId);
        if (!alive) return;
        setMembers(result.members);
        setMessages(result.messages);
      } catch (cause) {
        if (!alive) return;
        setConversationError(friendlyError(cause));
        setMembers([]);
        setMessages([]);
      } finally {
        if (alive) setLoadingConversation(false);
      }
    };
    void load();
    const unsubscribe = subscribeGroupMessages(selectedId, () => { void load(); });
    return () => { alive = false; unsubscribe(); };
  }, [authorized, selectedId]);

  useEffect(() => {
    if (!authorized) return;
    const url = new URL(window.location.href);
    if (selectedId) url.searchParams.set("group", selectedId);
    else url.searchParams.delete("group");
    url.searchParams.delete("invite");
    window.history.replaceState(window.history.state, "", url.pathname + url.search);
  }, [authorized, selectedId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  const selectedGroup = groups.find((group) => group.id === selectedId) ?? null;
  const visibleGroups = useMemo(() => groups.filter((group) => group.title.toLowerCase().includes(search.trim().toLowerCase())), [groups, search]);
  const memberNames = useMemo(() => new Map(members.map((member) => [member.user_id, member.display_name || "Usuario"])), [members]);

  async function refreshGroups(selectId?: string) {
    setLoadingGroups(true);
    try {
      setGroups(await listGroupChats());
      setGroupsError("");
      if (selectId) setSelectedId(selectId);
    } catch (cause) {
      setGroupsError(friendlyError(cause));
    } finally {
      setLoadingGroups(false);
    }
  }
  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!groupName.trim() || working) return;
    setWorking(true); setError("");
    try {
      const id = await createGroupChat(groupName);
      setCreateOpen(false); setGroupName("");
      await refreshGroups(id);
      setNotice("Grupo creado. Genera un enlace para invitar a los integrantes.");
    } catch (cause) { setError(friendlyError(cause)); }
    finally { setWorking(false); }
  }
  async function handleJoin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!inviteValue.trim() || working) return;
    setWorking(true); setError("");
    try {
      const id = await joinGroupChat(inviteValue);
      setJoinOpen(false); setInviteValue("");
      await refreshGroups(id);
      setNotice("Te uniste al grupo.");
    } catch (cause) { setError(friendlyError(cause)); }
    finally { setWorking(false); }
  }
  async function handleInvite() {
    if (!selectedGroup || working) return;
    if (members.length >= selectedGroup.max_members) {
      setError("El grupo ya tiene sus 10 integrantes.");
      return;
    }
    setWorking(true); setError("");
    try {
      const token = await createGroupInvite(selectedGroup.id, selectedGroup.max_members - members.length);
      const link = new URL("/groups", window.location.origin);
      link.searchParams.set("invite", token);
      setInviteLink(link.toString());
      setInviteOpen(true);
    } catch (cause) { setError(friendlyError(cause)); }
    finally { setWorking(false); }
  }
  async function copyInvite() {
    if (!inviteLink) return;
    try {
      await navigator.clipboard.writeText(inviteLink);
      setNotice("Enlace copiado.");
    } catch {
      setError("No se pudo copiar el enlace. Selecciónalo y cópialo manualmente.");
    }
  }
  async function handleSend(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const content = message.trim();
    if (!selectedId || !content || sending) return;
    setSending(true); setError(""); setMessage("");
    try { await sendGroupMessage(selectedId, content); }
    catch (cause) { setMessage(content); setError(friendlyError(cause)); }
    finally { setSending(false); }
  }
  function composerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void handleSend();
    }
  }

  if (checkingAccess) {
    return <WorkspaceShell active="groups" title="Chats grupales"><div className={styles.centerState}><Loader2 className={styles.spin} size={22} />Verificando plan Business…</div></WorkspaceShell>;
  }
  if (!authorized) {
    return <WorkspaceShell active="chat" title="Chats grupales"><div className={styles.centerState}>
      <ShieldCheck size={24} /><strong>No se pudo confirmar tu plan Business.</strong>
      <span>{gateError || "El acceso permanece bloqueado hasta recibir confirmación del servidor."}</span>
      <button type="button" className={styles.secondaryButton} onClick={() => router.replace("/plans")}>Ver planes</button>
    </div></WorkspaceShell>;
  }

  const headerActions = <div className={styles.headerButtons}>
    <button type="button" className={styles.secondaryButton} onClick={() => { setJoinOpen(true); setError(""); }}><Link2 size={15} /> Unirse</button>
    <button type="button" className={styles.primaryButton} onClick={() => { setCreateOpen(true); setError(""); }}><Plus size={16} /> Crear grupo</button>
  </div>;

  return <WorkspaceShell active="groups" title="Chats grupales" actions={headerActions}>
    <div className={styles.groupsPage}>
      <aside className={styles.groupRail}>
        <div className={styles.railHeading}><div><span className={styles.eyebrow}>BUSINESS</span><h2>Equipos</h2></div>
          <button type="button" className={styles.iconButton} onClick={() => void refreshGroups()} aria-label="Actualizar grupos" title="Actualizar"><RefreshCw size={16} /></button>
        </div>
        <label className={styles.searchBox}><Search size={15} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar grupos…" /></label>
        <div className={styles.groupList}>
          {loadingGroups ? <div className={styles.listHint}><Loader2 className={styles.spin} size={16} />Cargando grupos…</div> :
           groupsError ? <div className={styles.listHint}>{groupsError}<button type="button" onClick={() => void refreshGroups()}>Reintentar</button></div> :
           visibleGroups.length ? visibleGroups.map((group) => <button type="button" key={group.id} className={styles.groupItem + (selectedId === group.id ? " " + styles.groupItemActive : "")} onClick={() => { setSelectedId(group.id); setError(""); setNotice(""); }}>
              <span className={styles.groupAvatar}><Users size={17} /></span><span className={styles.groupItemText}><strong>{group.title}</strong><small>{group.membersCount} de {group.max_members} miembros</small></span><span className={styles.groupChevron}>›</span>
           </button>) : <div className={styles.noGroups}><MessageCircle size={22} /><strong>{search ? "Sin resultados" : "Aún no hay grupos"}</strong><span>{search ? "Prueba con otro nombre." : "Crea un grupo para comenzar a conversar con tu equipo."}</span></div>}
        </div>
        <div className={styles.railFooter}><ShieldCheck size={14} />Acceso protegido por Business</div>
      </aside>

      <section className={styles.conversationPanel}>
        {selectedGroup ? <>
          <header className={styles.conversationHeader}>
            <div className={styles.groupAvatarLarge}><Users size={19} /></div>
            <div className={styles.conversationTitle}><h2>{selectedGroup.title}</h2><span>{members.length || selectedGroup.membersCount} miembros · Grupo privado</span></div>
            <button type="button" className={styles.inviteButton} disabled={working || loadingConversation || Boolean(conversationError) || members.length >= selectedGroup.max_members} onClick={() => void handleInvite()}>{working ? <Loader2 className={styles.spin} size={15} /> : <Plus size={16} />}Invitar</button>
          </header>
          <div className={styles.membersStrip}><Users size={14} /><div className={styles.memberAvatars}>{members.slice(0, 6).map((member) => <span key={member.user_id} className={styles.memberAvatar} title={member.display_name}>{initials(member.display_name)}</span>)}</div>
            <span>{members.map((member) => member.display_name).join(", ") || "Integrantes del grupo"}</span><strong>{members.length}/{selectedGroup.max_members}</strong>
          </div>
          <div className={styles.messages}>
            {loadingConversation ? <div className={styles.centerState}><Loader2 className={styles.spin} size={20} />Cargando conversación…</div> :
             conversationError ? <div className={styles.centerState}><strong>No se pudo abrir el grupo</strong><span>{conversationError}</span><button type="button" className={styles.secondaryButton} onClick={() => setSelectedId(selectedGroup.id)}>Reintentar</button></div> :
             messages.length ? messages.map((item: GroupMessage) => {
               const sender = item.sender_id ? memberNames.get(item.sender_id) || "Usuario" : "Numination";
               const mine = item.sender_id === userId;
               return <div key={item.id} className={styles.messageRow + (mine ? " " + styles.messageMine : "")}>
                 {!mine ? <span className={styles.messageAvatar}>{initials(sender)}</span> : null}
                 <div className={styles.messageContent}>{!mine ? <span className={styles.senderName}>{sender}</span> : null}<div className={styles.messageBubble}>{item.content}</div><time>{formatTime(item.created_at)}</time></div>
               </div>;
             }) : <div className={styles.emptyConversation}><span className={styles.emptyIcon}><MessageCircle size={25} /></span><h3>Inicia la conversación</h3><p>Envía el primer mensaje para que todos los integrantes lo vean.</p></div>}
            <div ref={bottomRef} />
          </div>
          {error ? <p className={styles.inlineError}>{error}</p> : null}
          {notice ? <p className={styles.inlineNotice}>{notice}</p> : null}
          <form className={styles.composer} onSubmit={(event) => void handleSend(event)}>
            <textarea value={message} onChange={(event) => setMessage(event.target.value)} onKeyDown={composerKeyDown} placeholder="Escribe un mensaje al equipo…" rows={1} maxLength={20000} />
            <button type="submit" aria-label="Enviar mensaje" disabled={!message.trim() || sending}>{sending ? <Loader2 className={styles.spin} size={17} /> : <Send size={17} />}</button>
          </form>
          <p className={styles.composerHint}>Enter para enviar · Shift + Enter para nueva línea</p>
        </> : <div className={styles.emptyConversation}>
          <span className={styles.emptyIcon}><Users size={26} /></span><h3>Tu equipo, en una sola conversación</h3><p>Crea un grupo privado de hasta 10 integrantes o entra con un enlace de invitación.</p>
          <div className={styles.emptyActions}><button type="button" className={styles.primaryButton} onClick={() => setCreateOpen(true)}><Plus size={16} />Crear grupo</button><button type="button" className={styles.secondaryButton} onClick={() => setJoinOpen(true)}><Link2 size={16} />Unirse con enlace</button></div>
        </div>}
      </section>
    </div>

    {createOpen ? <div className={styles.modalBackdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setCreateOpen(false); }}>
      <section className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="create-group-title">
        <header className={styles.modalHeader}><h2 id="create-group-title">Crear grupo</h2><button type="button" className={styles.iconButton} onClick={() => setCreateOpen(false)} aria-label="Cerrar"><X size={18} /></button></header>
        <form onSubmit={(event) => void handleCreate(event)}>
          <div className={styles.modalBody}><div className={styles.createIdentity}><span className={styles.groupAvatarXL}><Users size={25} /></span><div><strong>Nuevo espacio de equipo</strong><span>Hasta 10 integrantes</span></div></div>
            <label className={styles.fieldLabel} htmlFor="group-name">NOMBRE DEL GRUPO</label><input id="group-name" className={styles.modalInput} autoFocus value={groupName} onChange={(event) => setGroupName(event.target.value)} placeholder="Ej. Equipo de lanzamiento" maxLength={120} required />
            <div className={styles.infoRow}><ShieldCheck size={16} /><span>Solo las personas con un enlace de invitación podrán unirse. El propietario debe conservar Business activo.</span></div>
            <div className={styles.infoRow}><Link2 size={16} /><span>Después de crear el grupo podrás generar un enlace de invitación válido durante 7 días.</span></div>{error ? <p className={styles.inlineError}>{error}</p> : null}
          </div>
          <footer className={styles.modalFooter}><button type="button" className={styles.secondaryButton} onClick={() => setCreateOpen(false)}>Cancelar</button><button type="submit" className={styles.primaryButton} disabled={working || !groupName.trim()}>{working ? <Loader2 className={styles.spin} size={16} /> : <Plus size={16} />}Crear grupo</button></footer>
        </form>
      </section>
    </div> : null}

    {joinOpen ? <div className={styles.modalBackdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setJoinOpen(false); }}>
      <section className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="join-group-title">
        <header className={styles.modalHeader}><h2 id="join-group-title">Unirse a un grupo</h2><button type="button" className={styles.iconButton} onClick={() => setJoinOpen(false)} aria-label="Cerrar"><X size={18} /></button></header>
        <form onSubmit={(event) => void handleJoin(event)}>
          <div className={styles.modalBody}><p className={styles.modalDescription}>Pega el enlace completo o el código que te compartió el propietario.</p><label className={styles.fieldLabel} htmlFor="group-invite">ENLACE O CÓDIGO</label>
            <input id="group-invite" className={styles.modalInput} autoFocus value={inviteValue} onChange={(event) => setInviteValue(event.target.value)} placeholder="https://…/groups?invite=…" required />{error ? <p className={styles.inlineError}>{error}</p> : null}
          </div>
          <footer className={styles.modalFooter}><button type="button" className={styles.secondaryButton} onClick={() => setJoinOpen(false)}>Cancelar</button><button type="submit" className={styles.primaryButton} disabled={working || !inviteValue.trim()}>{working ? <Loader2 className={styles.spin} size={16} /> : <Users size={16} />}Unirse al grupo</button></footer>
        </form>
      </section>
    </div> : null}

    {inviteOpen ? <div className={styles.modalBackdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setInviteOpen(false); }}>
      <section className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="invite-group-title">
        <header className={styles.modalHeader}><h2 id="invite-group-title">Invitar integrantes</h2><button type="button" className={styles.iconButton} onClick={() => setInviteOpen(false)} aria-label="Cerrar"><X size={18} /></button></header>
        <div className={styles.modalBody}><div className={styles.infoRow}><ShieldCheck size={16} /><span>El enlace vence en 7 días y admite hasta {Math.max(0, (selectedGroup?.max_members || 10) - members.length)} nuevos integrantes.</span></div>
          <label className={styles.fieldLabel} htmlFor="invite-link">ENLACE DE INVITACIÓN</label><div className={styles.copyField}><input id="invite-link" value={inviteLink} readOnly /><button type="button" onClick={() => void copyInvite()} aria-label="Copiar enlace"><Copy size={16} /></button></div>{notice ? <p className={styles.inlineNotice}>{notice}</p> : null}
        </div>
        <footer className={styles.modalFooter}><button type="button" className={styles.secondaryButton} onClick={() => setInviteOpen(false)}>Cerrar</button><button type="button" className={styles.primaryButton} onClick={() => void copyInvite()}><Copy size={16} />Copiar enlace</button></footer>
      </section>
    </div> : null}
  </WorkspaceShell>;
}
