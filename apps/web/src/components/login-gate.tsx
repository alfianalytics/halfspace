import { useState, type FormEvent } from "react";
import { KeyRound, Loader2, ShieldCheck, UserPlus } from "lucide-react";

const baseUrl = import.meta.env.VITE_API_URL ?? "http://localhost:8000";

export type AuthUserInfo = {
  id: string;
  email: string;
  name: string;
  role: "demo" | "analyst" | "admin";
};

type LoginGateProps = {
  onAuthenticated: () => void;
};

export function LoginGate({ onAuthenticated }: LoginGateProps) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const endpoint = mode === "login" ? "/api/auth/login" : "/api/auth/register";
      const payload = mode === "login" ? { email, password } : { name, email, password };
      const res = await fetch(`${baseUrl}${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Autentikasi gagal.");
      }
      onAuthenticated();
    } catch (err: any) {
      setError(err?.message || "Autentikasi gagal.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen w-screen bg-[#0F172A] text-[#F8FAFC] flex items-center justify-center p-6 font-data relative overflow-hidden">
      {/* Subtle tactical grid backdrop */}
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.04]"
        style={{
          backgroundImage:
            "linear-gradient(to right, #94A3B8 1px, transparent 1px), linear-gradient(to bottom, #94A3B8 1px, transparent 1px)",
          backgroundSize: "40px 40px",
        }}
      />

      <div className="relative w-full max-w-md rounded-xl border border-[#334155] bg-[#0B1120]/95 shadow-2xl overflow-hidden">
        {/* Top editorial bar */}
        <div className="px-7 pt-7 pb-5 border-b border-[#334155]">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-baseline gap-1.5">
              <span className="font-editorial text-2xl font-bold tracking-tight text-[#F8FAFC]">
                Halfspace<span className="text-[#6EE7B7]">.</span>
              </span>
              <span className="font-tech text-[10px] uppercase tracking-widest text-[#64748B]">
                Desk
              </span>
            </div>
            <span className="font-tech text-[10px] px-2 py-0.5 rounded border border-[#6EE7B7]/40 bg-[#6EE7B7]/10 text-[#6EE7B7]">
              8 LEAGUES • AI + MCP
            </span>
          </div>
          <p className="text-xs text-[#94A3B8] leading-relaxed">
            Masuk ke ruang redaksi taktis &amp; scouting sepak bola berbasis data Sofascore + PostgreSQL.
          </p>
        </div>

        {/* Email / Password Login & Registration Form */}
        <form onSubmit={(e) => void handleSubmit(e)} className="px-7 py-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#CBD5E1] flex items-center gap-1.5">
              {mode === "login" ? (
                <>
                  <KeyRound className="w-3.5 h-3.5 text-[#38BDF8]" />
                  Login Akun
                </>
              ) : (
                <>
                  <UserPlus className="w-3.5 h-3.5 text-[#38BDF8]" />
                  Daftar Akun Baru
                </>
              )}
            </h2>
            <button
              type="button"
              onClick={() => {
                setMode(mode === "login" ? "register" : "login");
                setError(null);
              }}
              className="text-[11px] text-[#38BDF8] hover:underline cursor-pointer"
            >
              {mode === "login" ? "Buat akun baru" : "Sudah punya akun? Login"}
            </button>
          </div>

          {mode === "register" && (
            <div>
              <label className="block font-tech text-[10px] uppercase tracking-wider text-[#94A3B8] mb-1">
                Nama Analis
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Misal: Alfian Hakim"
                className="w-full rounded-lg border border-[#334155] bg-[#0F172A] px-3 py-2 text-xs text-[#F8FAFC] placeholder-[#475569] focus:outline-none focus:border-[#38BDF8]"
              />
            </div>
          )}

          <div>
            <label className="block font-tech text-[10px] uppercase tracking-wider text-[#94A3B8] mb-1">
              Email
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="nama@email.com"
              className="w-full rounded-lg border border-[#334155] bg-[#0F172A] px-3 py-2 text-xs text-[#F8FAFC] placeholder-[#475569] focus:outline-none focus:border-[#38BDF8]"
            />
          </div>

          <div>
            <label className="block font-tech text-[10px] uppercase tracking-wider text-[#94A3B8] mb-1">
              Password
            </label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full rounded-lg border border-[#334155] bg-[#0F172A] px-3 py-2 text-xs text-[#F8FAFC] placeholder-[#475569] focus:outline-none focus:border-[#38BDF8]"
            />
          </div>

          {error && (
            <div className="rounded border border-[#FF6350]/40 bg-[#FF6350]/10 px-3 py-2 text-xs text-[#FCA5A5]">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full flex items-center justify-center gap-2 rounded-lg bg-[#6EE7B7] hover:bg-[#34D399] text-[#0F172A] px-4 py-2.5 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
          >
            {loading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="w-3.5 h-3.5" />
            )}
            {mode === "login" ? "Masuk ke Halfspace" : "Daftar & Masuk"}
          </button>
        </form>
      </div>
    </div>
  );
}
