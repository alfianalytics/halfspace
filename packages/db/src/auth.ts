import crypto from "node:crypto";
import { ensureHalfspaceSchema, getPgPool } from "./client.js";

export type AuthUser = {
  id: string;
  email: string;
  name: string;
  role: "demo" | "analyst" | "admin";
};

export const DEMO_ACCOUNT = {
  id: "usr_demo_halfspace",
  email: "demo@halfspace.id",
  password: "halfspace-demo",
  name: "Demo Scout",
  role: "demo" as const,
};

export const SESSION_COOKIE_NAME = "halfspace_session";
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

function getAuthSecret(): string {
  return (
    process.env.AUTH_SECRET ||
    process.env.OPENAI_API_KEY ||
    "halfspace-editorial-session-secret-v1"
  );
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(":");
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, "hex");
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

let demoSeeded = false;

export async function ensureDemoUser(): Promise<void> {
  if (demoSeeded) return;
  await ensureHalfspaceSchema();
  const passwordHash = hashPassword(DEMO_ACCOUNT.password);
  await getPgPool().query(
    `INSERT INTO halfspace.users (id, email, name, role, password_hash)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (email) DO NOTHING`,
    [
      DEMO_ACCOUNT.id,
      DEMO_ACCOUNT.email,
      DEMO_ACCOUNT.name,
      DEMO_ACCOUNT.role,
      passwordHash,
    ],
  );
  demoSeeded = true;
}

export async function authenticateUser(
  email: string,
  password: string,
): Promise<AuthUser | null> {
  await ensureDemoUser();
  const normalized = email.trim().toLowerCase();
  const res = await getPgPool().query<{
    id: string;
    email: string;
    name: string;
    role: string;
    password_hash: string;
  }>(
    `SELECT id, email, name, role, password_hash
     FROM halfspace.users
     WHERE email = $1
     LIMIT 1`,
    [normalized],
  );
  const row = res.rows[0];
  if (!row) return null;
  if (!verifyPassword(password, row.password_hash)) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: (row.role as AuthUser["role"]) || "analyst",
  };
}

export async function getDemoUser(): Promise<AuthUser> {
  await ensureDemoUser();
  return {
    id: DEMO_ACCOUNT.id,
    email: DEMO_ACCOUNT.email,
    name: DEMO_ACCOUNT.name,
    role: DEMO_ACCOUNT.role,
  };
}

export async function registerUser(input: {
  name: string;
  email: string;
  password: string;
}): Promise<{ ok: true; user: AuthUser } | { ok: false; error: string }> {
  await ensureDemoUser();
  const normalizedEmail = input.email.trim().toLowerCase();
  const cleanName = input.name.trim();
  if (!normalizedEmail.includes("@") || normalizedEmail.length < 5) {
    return { ok: false, error: "Format email tidak valid." };
  }
  if (cleanName.length < 2) {
    return { ok: false, error: "Nama minimal 2 karakter." };
  }
  if (input.password.length < 6) {
    return { ok: false, error: "Password minimal 6 karakter." };
  }

  const existing = await getPgPool().query(
    `SELECT 1 FROM halfspace.users WHERE email = $1 LIMIT 1`,
    [normalizedEmail],
  );
  if (existing.rows.length > 0) {
    return { ok: false, error: "Email sudah terdaftar. Silakan login." };
  }

  const id = `usr_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const passwordHash = hashPassword(input.password);
  await getPgPool().query(
    `INSERT INTO halfspace.users (id, email, name, role, password_hash)
     VALUES ($1, $2, $3, 'analyst', $4)`,
    [id, normalizedEmail, cleanName, passwordHash],
  );

  return {
    ok: true,
    user: { id, email: normalizedEmail, name: cleanName, role: "analyst" },
  };
}

export async function listUsers(): Promise<Array<AuthUser & { createdAt: string }>> {
  await ensureDemoUser();
  const res = await getPgPool().query<{
    id: string;
    email: string;
    name: string;
    role: string;
    created_at: Date | string;
  }>(
    `SELECT id, email, name, role, created_at
     FROM halfspace.users
     ORDER BY created_at ASC`,
  );
  return res.rows.map((r) => ({
    id: r.id,
    email: r.email,
    name: r.name,
    role: (r.role as AuthUser["role"]) || "analyst",
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
  }));
}

export async function upsertInvitedUser(input: {
  name: string;
  email: string;
  password: string;
  role?: AuthUser["role"];
}): Promise<{ ok: true; user: AuthUser } | { ok: false; error: string }> {
  await ensureDemoUser();
  const normalizedEmail = input.email.trim().toLowerCase();
  const cleanName = input.name.trim();
  const role: AuthUser["role"] =
    input.role === "admin" || input.role === "demo" ? input.role : "analyst";

  if (!normalizedEmail.includes("@") || normalizedEmail.length < 5) {
    return { ok: false, error: "Format email tidak valid." };
  }
  if (cleanName.length < 2) {
    return { ok: false, error: "Nama minimal 2 karakter." };
  }
  if (input.password.length < 6) {
    return { ok: false, error: "Password minimal 6 karakter." };
  }

  const id = `usr_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const passwordHash = hashPassword(input.password);
  const res = await getPgPool().query<{
    id: string;
    email: string;
    name: string;
    role: string;
  }>(
    `INSERT INTO halfspace.users (id, email, name, role, password_hash)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (email) DO UPDATE SET
       name = EXCLUDED.name,
       role = EXCLUDED.role,
       password_hash = EXCLUDED.password_hash
     RETURNING id, email, name, role`,
    [id, normalizedEmail, cleanName, role, passwordHash],
  );
  const row = res.rows[0]!;
  return {
    ok: true,
    user: {
      id: row.id,
      email: row.email,
      name: row.name,
      role: (row.role as AuthUser["role"]) || role,
    },
  };
}

export async function deleteUserByIdOrEmail(target: string): Promise<boolean> {
  await ensureHalfspaceSchema();
  const clean = target.trim();
  if (!clean) return false;
  const res = await getPgPool().query(
    `DELETE FROM halfspace.users WHERE id = $1 OR LOWER(email) = LOWER($1)`,
    [clean],
  );
  return (res.rowCount ?? 0) > 0;
}

export function createSessionToken(user: AuthUser): string {
  const payload = {
    userId: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getAuthSecret())
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string | undefined): AuthUser | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac("sha256", getAuthSecret())
    .update(encoded)
    .digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as {
      userId?: string;
      email?: string;
      name?: string;
      role?: AuthUser["role"];
      exp?: number;
    };
    if (!parsed.userId || !parsed.email || !parsed.exp) return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return {
      id: parsed.userId,
      email: parsed.email,
      name: parsed.name || parsed.email,
      role: parsed.role || "analyst",
    };
  } catch {
    return null;
  }
}
