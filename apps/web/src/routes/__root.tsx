import { useState } from "react";
import {
  Link,
  Outlet,
  createRootRoute,
  useRouter,
} from "@tanstack/react-router";
import {
  CheckCircle2,
  ExternalLink,
  LogOut,
  MessageSquare,
  Newspaper,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { LoginGate, type AuthUserInfo } from "../components/login-gate";
import "../styles.css";

const baseUrl = import.meta.env.VITE_API_URL ?? "http://localhost:8000";

export type SessionItem = {
  id: string;
  title: string;
  updatedAt: string;
};

type RootLoaderData = {
  user: AuthUserInfo | null;
  sessions: SessionItem[];
  lastSyncDate: string;
};

async function loadRootData(): Promise<RootLoaderData> {
  try {
    const authRes = await fetch(`${baseUrl}/api/auth/me`, { credentials: "include" });
    const authData = authRes.ok
      ? ((await authRes.json()) as {
          authenticated: boolean;
          user: AuthUserInfo | null;
        })
      : { authenticated: false, user: null };

    if (!authData.authenticated || !authData.user) {
      return {
        user: null,
        sessions: [],
        lastSyncDate: "2026-12-02",
      };
    }

    const [sessRes, newsRes] = await Promise.all([
      fetch(`${baseUrl}/api/session`, { credentials: "include" }),
      fetch(`${baseUrl}/api/news/status`, { credentials: "include" }),
    ]);
    const sessions = sessRes.ok ? ((await sessRes.json()) as { sessions: SessionItem[] }).sessions ?? [] : [];
    const lastSyncDate = newsRes.ok
      ? ((await newsRes.json()) as { lastSyncDate: string }).lastSyncDate || "2026-12-02"
      : "2026-12-02";
    return { user: authData.user, sessions, lastSyncDate };
  } catch {
    return { user: null, sessions: [], lastSyncDate: "2026-12-02" };
  }
}

export const Route = createRootRoute({
  loader: () => loadRootData(),
  component: RootLayout,
});

function RootLayout() {
  const { user, sessions, lastSyncDate } = Route.useLoaderData();
  const router = useRouter();
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [newsModalOpen, setNewsModalOpen] = useState(false);
  const [newsLoading, setNewsLoading] = useState(false);
  const [newsFilter, setNewsFilter] = useState<"all" | "news" | "regulation">("all");
  const [usersModalOpen, setUsersModalOpen] = useState(false);
  const [managedUsers, setManagedUsers] = useState<Array<AuthUserInfo & { createdAt?: string }>>([]);
  const [newUserName, setNewUserName] = useState("");
  const [newUserEmail, setNewUserEmail] = useState("");
  const [newUserPassword, setNewUserPassword] = useState("");
  const [newUserRole, setNewUserRole] = useState<"analyst" | "admin" | "demo">("analyst");
  const [userMgmtMsg, setUserMgmtMsg] = useState<string | null>(null);

  async function openUsersModal() {
    setUsersModalOpen(true);
    setUserMgmtMsg(null);
    try {
      const res = await fetch(`${baseUrl}/api/admin/users`, { credentials: "include" });
      if (res.ok) {
        const data = await res.json();
        setManagedUsers(data.users ?? []);
      }
    } catch {
      // ignore
    }
  }

  async function handleSaveUser(e: React.FormEvent) {
    e.preventDefault();
    setUserMgmtMsg(null);
    try {
      const res = await fetch(`${baseUrl}/api/admin/users`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          name: newUserName,
          email: newUserEmail,
          password: newUserPassword,
          role: newUserRole,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setUserMgmtMsg(data.error || "Gagal menyimpan user.");
        return;
      }
      setNewUserName("");
      setNewUserEmail("");
      setNewUserPassword("");
      setUserMgmtMsg(`User ${data.user?.email} tersimpan.`);
      await openUsersModal();
    } catch {
      setUserMgmtMsg("Gagal menyimpan user.");
    }
  }

  async function handleDeleteUser(id: string) {
    try {
      await fetch(`${baseUrl}/api/admin/users/${encodeURIComponent(id)}`, {
        method: "DELETE",
        credentials: "include",
      });
      await openUsersModal();
    } catch {
      // ignore
    }
  }
  const [newsDocs, setNewsDocs] = useState<
    Array<{
      docId: string;
      title: string;
      category: string;
      club?: string;
      publishedDate: string;
      sourceUrl: string;
      content: string;
    }>
  >([]);

  async function openNewsDrawer() {
    setNewsModalOpen(true);
    setNewsLoading(true);
    try {
      const res = await fetch(`${baseUrl}/api/news/list?limit=50`, { credentials: "include" });
      if (res.ok) {
        const data = await res.json();
        setNewsDocs(data.documents ?? []);
      }
    } catch {
      // ignore
    } finally {
      setNewsLoading(false);
    }
  }

  if (!user) {
    return (
      <LoginGate
        onAuthenticated={() => {
          void router.invalidate();
        }}
      />
    );
  }

  async function handleLogout() {
    try {
      await fetch(`${baseUrl}/api/auth/logout`, {
        method: "POST",
        credentials: "include",
      });
      await router.invalidate();
    } catch {
      // ignore
    }
  }

  async function handleDeleteSession(e: React.MouseEvent, id: string) {
    e.preventDefault();
    e.stopPropagation();
    try {
      await fetch(`${baseUrl}/api/session/${id}`, { method: "DELETE" });
      await router.invalidate();
    } catch {
      // ignore
    }
  }

  async function handleManualNewsSync() {
    setSyncing(true);
    setSyncMsg(null);
    try {
      const res = await fetch(`${baseUrl}/api/news/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      setSyncMsg(`Synced (${data.documentsUpserted ?? 0} live articles)`);
      await router.invalidate();
    } catch {
      setSyncMsg("Using curated local RAG corpus");
    } finally {
      setSyncing(false);
    }
  }

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#0F172A] text-[#F8FAFC] font-data">
      {/* Editorial Left Rail */}
      <aside className="w-68 border-r border-[#334155] bg-[#0B1120] flex flex-col shrink-0">
        {/* Masthead */}
        <div className="px-5 py-4 border-b border-[#334155] flex items-baseline justify-between">
          <Link to="/" className="group flex items-baseline gap-1.5">
            <span className="font-editorial text-xl font-bold tracking-tight text-[#F8FAFC] group-hover:text-[#6EE7B7] transition-colors">
              Halfspace<span className="text-[#6EE7B7]">.</span>
            </span>
            <span className="font-tech text-[10px] uppercase tracking-widest text-[#64748B]">
              Desk
            </span>
          </Link>
          <span className="font-tech text-[10px] text-[#6EE7B7] border border-[#334155] px-1.5 py-0.5 rounded">
            8 LEAGUES
          </span>
        </div>

        {/* Primary Workspace Navigation */}
        <div className="p-3 space-y-1 border-b border-[#334155]">
          <Link
            to="/"
            activeOptions={{ exact: true }}
            activeProps={{
              className: "bg-[#1E293B] text-[#6EE7B7] border-[#6EE7B7]/50",
            }}
            inactiveProps={{
              className: "text-[#CBD5E1] hover:text-[#F8FAFC] hover:bg-[#1E293B]/40 border-transparent",
            }}
            className="w-full flex items-center justify-between px-3 py-2 rounded border text-xs font-semibold transition-colors"
          >
            <span className="flex items-center gap-2">
              <Sparkles className="w-3.5 h-3.5 text-[#6EE7B7]" />
              Intelligence Chat
            </span>
            <span className="font-tech text-[9px] text-[#64748B]">AI + MCP</span>
          </Link>

          <Link
            to="/studio"
            activeProps={{
              className: "bg-[#1E293B] text-[#38BDF8] border-[#38BDF8]/50",
            }}
            inactiveProps={{
              className: "text-[#CBD5E1] hover:text-[#F8FAFC] hover:bg-[#1E293B]/40 border-transparent",
            }}
            className="w-full flex items-center justify-between px-3 py-2 rounded border text-xs font-semibold transition-colors"
          >
            <span className="flex items-center gap-2">
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#38BDF8]" />
              Visual Studio Lab
            </span>
            <span className="font-tech text-[9px] px-1 border border-[#38BDF8]/40 text-[#38BDF8]">
              TEMPLATES
            </span>
          </Link>
        </div>

        {/* Actions */}
        <div className="p-3.5 space-y-2 border-b border-[#334155]">
          <Link
            to="/"
            className="w-full flex items-center justify-center gap-2 rounded bg-[#6EE7B7] hover:bg-[#34D399] text-[#0F172A] px-3 py-2 text-xs font-bold transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            Brief Percakapan Baru
          </Link>

          <button
            type="button"
            disabled={syncing}
            onClick={() => void handleManualNewsSync()}
            className="w-full flex items-center justify-center gap-2 rounded border border-[#334155] bg-[#0F172A] hover:border-[#6EE7B7]/60 text-[#CBD5E1] px-3 py-1.5 text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 text-[#38BDF8] ${syncing ? "animate-spin" : ""}`} />
            {syncing ? "Syncing Berita..." : "Sync Berita RAG"}
          </button>

          <div className="flex items-center justify-between px-0.5 pt-0.5 font-tech text-[10px] text-[#64748B]">
            <span>LAST RAG SYNC</span>
            <span className="text-[#6EE7B7] tabular">{lastSyncDate}</span>
          </div>

          <button
            type="button"
            onClick={() => void openNewsDrawer()}
            className="w-full flex items-center justify-center gap-1.5 rounded border border-[#334155]/80 bg-[#0B1120] hover:border-[#38BDF8]/60 hover:text-[#38BDF8] text-[#94A3B8] px-2.5 py-1.5 font-tech text-[10px] transition-colors cursor-pointer"
          >
            <Newspaper className="w-3 h-3 text-[#6EE7B7]" />
            Lihat Daftar Berita &amp; Dokumen RAG
          </button>

          {syncMsg && (
            <div className="flex items-center gap-1.5 px-2 py-1 border border-[#6EE7B7]/30 bg-[#6EE7B7]/10 text-[10px] text-[#6EE7B7] rounded">
              <CheckCircle2 className="w-3 h-3 shrink-0" />
              <span className="truncate">{syncMsg}</span>
            </div>
          )}
        </div>

        {/* Session History */}
        <div className="px-4 py-2.5 font-tech text-[10px] uppercase tracking-widest text-[#64748B] border-b border-[#334155]/60">
          Arsip Analisis ({sessions.length})
        </div>

        <nav className="flex-1 overflow-y-auto divide-y divide-[#334155]/40">
          {sessions.length === 0 ? (
            <div className="px-4 py-8 text-xs text-[#64748B] leading-relaxed">
              Belum ada arsip. Tulis pertanyaan bebas di layar utama atau buat grafik di Visual Studio.
            </div>
          ) : (
            sessions.map((session) => (
              <Link
                key={session.id}
                to="/s/$id"
                params={{ id: session.id }}
                activeProps={{
                  className: "bg-[#1E293B]/80 text-[#F8FAFC] border-l-2 border-l-[#6EE7B7]",
                }}
                inactiveProps={{
                  className: "text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-[#1E293B]/40 border-l-2 border-l-transparent",
                }}
                className="group flex items-center justify-between gap-2 px-4 py-2.5 text-xs transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <MessageSquare className="w-3.5 h-3.5 shrink-0 text-[#38BDF8]" />
                  <div className="truncate font-medium">{session.title}</div>
                </div>
                <button
                  type="button"
                  title="Hapus sesi"
                  onClick={(e) => void handleDeleteSession(e, session.id)}
                  className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-[#FF6350]/20 hover:text-[#FF6350] text-[#64748B] transition-all cursor-pointer shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </Link>
            ))
          )}
        </nav>

        {/* Footer & User Session */}
        <div className="px-4 py-3 border-t border-[#334155] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-[#F8FAFC] truncate flex items-center gap-1.5">
                <span>{user.name}</span>
                <span className="font-tech text-[9px] uppercase px-1 py-0.2 rounded border border-[#6EE7B7]/40 text-[#6EE7B7]">
                  {user.role}
                </span>
              </div>
              <div className="text-[10px] text-[#64748B] truncate">{user.email}</div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {user.role === "admin" && (
                <button
                  type="button"
                  title="Kelola User (Admin)"
                  onClick={() => void openUsersModal()}
                  className="p-1.5 rounded border border-[#334155] hover:border-[#6EE7B7]/60 hover:text-[#6EE7B7] text-[#94A3B8] transition-colors cursor-pointer"
                >
                  <Users className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                title="Keluar"
                onClick={() => void handleLogout()}
                className="p-1.5 rounded border border-[#334155] hover:border-[#FF6350]/60 hover:text-[#FF6350] text-[#94A3B8] transition-colors cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          <div className="font-tech text-[10px] text-[#64748B] flex items-center justify-between">
            <span>POSTGRES + MCP + RAG</span>
            <span className="text-[#38BDF8]">ANVIA v3</span>
          </div>
        </div>
      </aside>

      {/* Main Content Outlet */}
      <main className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        <Outlet />
      </main>

      {/* Admin Invited User Management Modal */}
      {usersModalOpen && user.role === "admin" && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-lg max-h-[85vh] flex flex-col rounded-xl border border-[#334155] bg-[#0B1120] shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#334155] flex items-center justify-between">
              <div>
                <div className="font-tech text-[10px] uppercase tracking-widest text-[#6EE7B7]">
                  Admin • Invite-Only Access
                </div>
                <h2 className="font-editorial text-lg font-bold text-[#F8FAFC]">
                  Kelola User ({managedUsers.length})
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setUsersModalOpen(false)}
                className="p-1.5 rounded border border-[#334155] hover:border-[#FF6350] hover:text-[#FF6350] text-[#94A3B8] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveUser(e)} className="p-5 border-b border-[#334155] space-y-3 bg-[#0F172A]/60">
              <div className="font-tech text-[10px] uppercase text-[#94A3B8]">
                Tambah atau Reset Password User
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="text"
                  required
                  value={newUserName}
                  onChange={(e) => setNewUserName(e.target.value)}
                  placeholder="Nama lengkap"
                  className="rounded border border-[#334155] bg-[#0B1120] px-2.5 py-1.5 text-xs text-[#F8FAFC]"
                />
                <input
                  type="email"
                  required
                  value={newUserEmail}
                  onChange={(e) => setNewUserEmail(e.target.value)}
                  placeholder="Email user"
                  className="rounded border border-[#334155] bg-[#0B1120] px-2.5 py-1.5 text-xs text-[#F8FAFC]"
                />
                <input
                  type="password"
                  required
                  value={newUserPassword}
                  onChange={(e) => setNewUserPassword(e.target.value)}
                  placeholder="Password (min 6)"
                  className="rounded border border-[#334155] bg-[#0B1120] px-2.5 py-1.5 text-xs text-[#F8FAFC]"
                />
                <select
                  value={newUserRole}
                  onChange={(e) => setNewUserRole(e.target.value as "analyst" | "admin" | "demo")}
                  className="rounded border border-[#334155] bg-[#0B1120] px-2.5 py-1.5 text-xs text-[#F8FAFC]"
                >
                  <option value="analyst">analyst</option>
                  <option value="admin">admin</option>
                  <option value="demo">demo</option>
                </select>
              </div>
              {userMgmtMsg && (
                <div className="font-tech text-[10px] text-[#6EE7B7]">{userMgmtMsg}</div>
              )}
              <button
                type="submit"
                className="w-full rounded bg-[#6EE7B7] hover:bg-[#34D399] text-[#0F172A] py-1.5 text-xs font-bold cursor-pointer"
              >
                Simpan / Undang User
              </button>
            </form>

            <div className="flex-1 overflow-y-auto divide-y divide-[#334155]/60 px-5">
              {managedUsers.map((u) => (
                <div key={u.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#F8FAFC] flex items-center gap-1.5">
                      <span>{u.name}</span>
                      <span className="font-tech text-[9px] uppercase px-1 rounded border border-[#6EE7B7]/40 text-[#6EE7B7]">
                        {u.role}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#64748B] truncate">{u.email}</div>
                  </div>
                  {u.id !== user.id && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteUser(u.id)}
                      className="p-1 rounded hover:bg-[#FF6350]/20 hover:text-[#FF6350] text-[#64748B] cursor-pointer"
                      title="Hapus user"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* RAG News & Knowledge Base Modal */}
      {newsModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-2xl max-h-[82vh] flex flex-col rounded-xl border border-[#334155] bg-[#0B1120] shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#334155] flex items-center justify-between gap-3">
              <div>
                <div className="font-tech text-[10px] uppercase tracking-widest text-[#6EE7B7]">
                  PostgreSQL RAG Corpus • Last Sync: {lastSyncDate}
                </div>
                <h2 className="font-editorial text-lg font-bold text-[#F8FAFC]">
                  Daftar Berita &amp; Regulasi Tersimpan ({newsDocs.length})
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setNewsModalOpen(false)}
                className="p-1.5 rounded border border-[#334155] hover:border-[#FF6350] hover:text-[#FF6350] text-[#94A3B8] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-2.5 border-b border-[#334155]/70 flex items-center gap-2 bg-[#0F172A]/60">
              {(["all", "news", "regulation"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setNewsFilter(tab)}
                  className={`px-2.5 py-1 rounded font-tech text-[10px] uppercase cursor-pointer border transition-colors ${
                    newsFilter === tab
                      ? "border-[#6EE7B7] bg-[#6EE7B7]/15 text-[#6EE7B7]"
                      : "border-[#334155] text-[#94A3B8] hover:text-[#F8FAFC]"
                  }`}
                >
                  {tab === "all" ? "Semua" : tab === "news" ? "Berita Live & Curated" : "Regulasi & Metodologi"}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-[#334155]/60 px-5">
              {newsLoading ? (
                <div className="py-12 text-center font-tech text-xs text-[#94A3B8]">
                  Memuat dokumen RAG dari PostgreSQL...
                </div>
              ) : (
                newsDocs
                  .filter((d) =>
                    newsFilter === "all"
                      ? true
                      : newsFilter === "news"
                        ? d.category === "news"
                        : d.category !== "news",
                  )
                  .map((doc) => (
                    <div key={doc.docId} className="py-3.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-tech text-[10px] px-1.5 py-0.5 rounded border border-[#38BDF8]/40 bg-[#38BDF8]/10 text-[#38BDF8] uppercase">
                            {doc.category}
                          </span>
                          {doc.club && (
                            <span className="font-tech text-[10px] px-1.5 py-0.5 rounded border border-[#6EE7B7]/40 bg-[#6EE7B7]/10 text-[#6EE7B7]">
                              {doc.club}
                            </span>
                          )}
                          <span className="font-tech text-[10px] text-[#64748B]">{doc.publishedDate}</span>
                        </div>
                        {doc.sourceUrl && doc.sourceUrl.startsWith("http") && (
                          <a
                            href={doc.sourceUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-tech text-[10px] text-[#38BDF8] hover:underline shrink-0"
                          >
                            Sumber <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                      <div className="text-xs font-semibold text-[#F8FAFC]">{doc.title}</div>
                      <p className="text-[11px] text-[#94A3B8] leading-relaxed line-clamp-2">{doc.content}</p>
                      <div className="font-tech text-[9px] text-[#64748B]">[{doc.docId}]</div>
                    </div>
                  ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
