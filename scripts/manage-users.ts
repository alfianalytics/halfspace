import {
  deleteUserByIdOrEmail,
  getPgPool,
  listUsers,
  upsertInvitedUser,
  type AuthUser,
} from "../packages/db/src/index.js";
import "dotenv/config";

async function main() {
  const [action, ...rest] = process.argv.slice(2);

  if (!action || action === "list") {
    const users = await listUsers();
    console.table(users);
    return;
  }

  if (action === "add") {
    const [email, password, name, roleArg] = rest;
    if (!email || !password || !name) {
      console.error('Usage: pnpm.cmd user:add <email> <password> "<name>" [admin|analyst|demo]');
      process.exitCode = 1;
      return;
    }
    const role = (roleArg as AuthUser["role"]) || "analyst";
    const res = await upsertInvitedUser({ email, password, name, role });
    if (!res.ok) {
      console.error("Failed:", res.error);
      process.exitCode = 1;
      return;
    }
    console.log("Upserted user:", res.user);
    return;
  }

  if (action === "delete") {
    const [target] = rest;
    if (!target) {
      console.error("Usage: pnpm.cmd user:delete <email_or_id>");
      process.exitCode = 1;
      return;
    }
    const ok = await deleteUserByIdOrEmail(target);
    console.log(ok ? `Deleted user: ${target}` : `No user matched: ${target}`);
    return;
  }

  console.error("Unknown action. Use: list | add | delete");
  process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await getPgPool().end().catch(() => {});
  });
