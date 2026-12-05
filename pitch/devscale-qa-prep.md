# Possible Q&A — Halfspace Pitch (Devscale APEII Batch II)

Panduan jawaban cepat & tajam untuk pertanyaan mentor/juri seputar materi kelas **AI Product Engineering with TypeScript (Batch II)**: Arsitektur Anvia, Workflow vs Agent, MCP, RAG, Evals, Observability, Data Safety, hingga Production Deployment.

---

## 1. Tech Stack & `@anvia/*` Framework

### Q1: Kenapa pakai `@anvia/core`, `@anvia/server`, dan `@anvia/react-ui` dibanding framework lain (misal LangChain atau Vercel AI SDK)?
- **Jawaban singkat**: Anvia dibangun khusus untuk *production agentic apps* di TypeScript dengan protokol streaming native `anvia.client.v3` (NDJSON), tool-loop terstruktur (`maxTurns`), memory store pluggable (`MemoryStore` ke PostgreSQL `halfspace.chat_sessions`), evals suite bawaan (`@anvia/core/evals`), serta observability langsung ke **Anvia Lens**.
- **Nilai tambah di Halfspace**: Di frontend, `useChat` dari `@anvia/react` langsung memberi `regenerate()`, `stop()`, dan `setMessages()`, sehingga kami bisa membangun **Continue in Background**, **Analyst Reasoning Drawer**, dan switcher **`Response 1 / 2`** tanpa boilerplate state streaming yang rapuh.

### Q2: Kenapa default model pakai `deepseek-v4-pro` lewat Sumopod Gateway, dan apakah terkunci di satu model?
- **Jawaban singkat**: Tidak terkunci. Di `packages/agents/src/models.ts`, kami memakai `OpenAIClient` yang diarahkan ke OpenAI-compatible gateway (`ai.sumopod.com/v1`), sehingga user bisa langsung switch model (DeepSeek v4 Pro, GPT-5.4 Mini, Claude Sonnet 5.5, Gemini 3.8 Flash) hanya lewat parameter `modelId`.
- **Alasan default `deepseek-v4-pro`**: Keseimbangan kuat antara kemampuan reasoning multi-step (penting untuk simulasi Python & komparasi taktis), biaya token terjangkau, dan dukungan reasoning block yang bisa ditampilkan transparan di UI.

---

## 2. Workflow vs. AI Agent Boundary (Materi Inti Kelas)

### Q3: Di Halfspace, mana bagian yang **Agentic Workflow (Deterministic)** dan mana yang **AI Agent (Autonomous)**? Kenapa dipisah?
- **Jawaban singkat**: Prinsipnya *"anything that MUST be consistent belongs in deterministic code; anything requiring open-ended judgment belongs to the agent"*:
  - **Deterministic Workflow**:
    1. **Hybrid News Sync (`workflow-news-sync.ts`)**: pipeline tetap (fetch RSS/Tavily $\rightarrow$ tag klub/pemain $\rightarrow$ upsert `halfspace.rag_documents`).
    2. **Sample-Size & Positional Guardrails (`packages/db/src/analytics.ts`)**: filter minimal `>= 450` menit (atau `>= 180` menit + badge `Early Season Sample` di musim berjalan `26/27`), true role share `>= 35%`, dan `PAdj` per 500 opponent touches dihitung di SQL/TypeScript, **bukan dihitung oleh LLM**.
    3. **Zod Schema & `toStrictJson` Validator**: memastikan payload visual card bersih dari `undefined`/`BigInt` dan angkanya 100% berasal dari DB.
  - **Autonomous AI Agent (`packages/agents/src/agent.ts`)**:
    - Memilih kombinasi dari **13 tools** sesuai pertanyaan bebas user (misal: tarik klasemen $\rightarrow$ jalankan Python Monte Carlo $\rightarrow$ render `render_custom_visual`), menyintesis narasi taktis, dan membedakan kapan harus menjawab vs **abstain**.

---

## 3. MCP (Producer & Consumer)

### Q4: Apa peran MCP di proyek ini? Kalian jadi Producer, Consumer, atau keduanya?
- **Jawaban singkat**: **Keduanya**.
  - **MCP Producer (`packages/mcp-server` — `liga1-intelligence-mcp`)**: Berjalan lewat `stdio` dan HTTP `/mcp` (di-mount langsung di Hono `https://halfspace.alfianhakim.web.id/mcp`). Mengekspos tool goal-oriented (`scout_players`, `get_player_report`, `get_team_style_profile`, `get_prematch_context`, `get_upcoming_fixtures`, `get_league_standings`, `compare_radar`, serta `query_liga1_readonly_sql`). Artinya server MCP kami bisa langsung dipakai ulang oleh klien eksternal seperti Claude Desktop atau Cursor.
  - **MCP Consumer (`packages/agents/src/mcp.ts`)**: Backend agent kami mengonsumsi tool internal sekaligus menghubungkan pencarian web live (**Tavily / Web Search MCP**) untuk berita matchday terbaru.

### Q5: Kenapa desain tool MCP-nya *goal-oriented* (seperti `scout_players`, `get_prematch_context`), bukan cuma 1 tool `run_sql` saja?
- **Jawaban singkat**: Memberi LLM akses SQL mentah saja rawan salah join, lupa filter menit minimal, salah rumus PAdj, dan boros token. Tool *goal-oriented* mengunci metodologi domain di kode TypeScript/SQL yang sudah teruji, sementara `query_liga1_readonly_sql` tetap disediakan sebagai **guarded fallback** untuk pertanyaan ad-hoc unik (dilengkapi *self-healing schema dictionary* kalau ada error kolom `42703`/`42P01`).

---

## 4. RAG & Grounding

### Q6: Kenapa butuh Hybrid RAG kalau sudah punya PostgreSQL yang lengkap?
- **Jawaban singkat**: PostgreSQL menyimpan **data terstruktur historis** (statistik per match, xG, klasemen, market value), tapi tidak tahu **konteks tidak terstruktur terbaru** — misalnya siapa yang cedera latihan kemarin, siapa yang 50/50 diragukan tampil, atau bunyi regulasi PSSI/LIB soal starter U-23 dan kuota 6 pemain asing. Hybrid RAG (`halfspace.rag_documents` + local curated fallback + live sync) mengisi celah konteks itu dan mewajibkan sitasi `[doc_id]`.

### Q7: Bagaimana mencegah RAG Liga 1 "bocor" ketika user bertanya soal Premier League atau Liga Eropa?
- **Jawaban singkat**: Ini salah satu bug nyata yang kami temui dan selesaikan di **ADR 0021**. Kami mengunci pemanggilan RAG berita klub Liga 1, RAG regulasi U-23/kuota asing, dan `quotaCheck` secara ketat ke kondisi `tournamentId === 1015` (Indonesia Super League), sehingga preview Premier League seperti *Chelsea vs Liverpool* bersih dari berita klub Liga 1 dan aturan kuota domestik.

---

## 5. Evals & Observability (Materi Kunci Kelas)

### Q8: Bagaimana kalian mengevaluasi kualitas agent (Evals)? Metrik apa yang diukur?
- **Jawaban singkat**: Kami punya suite **`@anvia/core/evals`** berisi **25 Golden Test Cases** (`packages/agents/src/evals/cases.ts` & `run.ts`, bisa jalan `--quick` 6 kasus atau full 25 kasus) yang terbagi menjadi 3 kategori:
  1. **10 kasus Numerical & Scouting Grounding**: memastikan metrik (`PAdj`, `450`/`180` menit, `35%` share, proxy `accurate_long_balls`, dan `key_pass` tidak dijumlahkan dengan assist) akurat terhadap ground truth.
  2. **8 kasus Pre-Match, News & Liga 1 Rules**: memverifikasi pengecualian *Confirmed Out*, anotasi *50/50 Doubtful + Backup*, kuota U-23/asing, serta sitasi `[doc_id]`.
  3. **7 kasus Abstention**: memastikan agent menolak dengan bersih saat ditanya data di luar cakupan (gaji/kontrak privat, rekam medis, kecepatan sprint GPS km/h, Liga 2/3, atau odds judi).

### Q9: Bagaimana kalian melakukan Observability / Tracing di produksi?
- **Jawaban singkat**: Kami pakai pendekatan **Dual Observability**:
  1. **Anvia Lens** (`packages/agents/src/lens.ts` + `infra/lens/docker-compose.yml`) untuk full trace LLM calls, tool spans, latency, dan token spend.
  2. **In-App Trace Drawer** (`GET /api/traces`) langsung di header setiap chat Halfspace — menampilkan `traceId`, model yang dipakai, daftar MCP tools yang dipanggil, dan RAG docs yang disitasi secara real-time saat demo bahkan tanpa membuka dashboard terpisah.

---

## 6. Data Safety, Hallucination & Sandbox

### Q10: Apa jaminannya agent tidak menghapus/merusak data PostgreSQL atau mengarang angka statistik?
- **Jawaban singkat**: Ada 3 lapis pengaman:
  1. **Database-level read-only**: `queryReadOnly()` membungkus setiap query ke `sofascore.*` di dalam transaksi `BEGIN READ ONLY`, memblokir regex keyword mutasi (`INSERT/UPDATE/DELETE/DROP/ALTER/TRUNCATE`), memasang `SET LOCAL statement_timeout`, dan memaksa `LIMIT 50`. Data tulis (users, chat sessions, RAG, cache) diisolasi di schema terpisah (`halfspace.*`).
  2. **Anti-halusinasi di Visual Cards**: Seluruh 6 template visual card di-hydrate langsung dari JSON output tool database (divalidasi Zod), bukan teks bebas LLM.
  3. **Python Sandbox terisolasi**: Untuk simulasi probabilitas (seperti peluang degradasi Manchester United), LLM dilarang menebak persentase di kepala — wajib menarik klasemen asli via `get_league_standings` lalu menghitung 10.000 simulasi nyata di `run_python_analytics_sandbox`.

### Q11: Kalau ada user tanya soal *transfer budget* / *market value*, bukannya itu masuk abstention?
- **Jawaban singkat**: Kami bedakan secara tegas (**ADR 0019**):
  - **Market Value (`sofascore.dim_player.market_value` / `marketValueEur` dalam EUR)** adalah data publik yang **tersedia** di database kami, sehingga dipakai untuk scouting berbasis budget.
  - **Gaji/upah privat, klausul kontrak, dan rekam medis internal** tidak ada di database, sehingga tetap memicu **abstention**.

---

## 7. Production, Auth & Product Scope

### Q12: Bagaimana arsitektur deployment-nya? Apakah sudah aman untuk publik?
- **Jawaban singkat**:
  - Aplikasi berjalan sebagai **single-origin Docker container** (`halfspace-app`, API + Web SPA + MCP dalam satu origin) di Sumopod VPS di belakang **Caddy Reverse Proxy** dengan SSL otomatis Let's Encrypt (`https://halfspace.alfianhakim.web.id`) dan `flush_interval -1` agar streaming NDJSON tetap mulus.
  - Database PostgreSQL terpisah di Tencent VPS.
  - Seluruh endpoint `/api/*` (kecuali `/api/health` dan `/api/auth/*`) diproteksi autentikasi cookie `HttpOnly` + `Secure` + HMAC-SHA256 (`halfspace.users` dengan password hashing `scrypt`), lengkap dengan **1-Click Demo Account** (`demo@halfspace.id`) agar penguji bisa langsung mencoba.

### Q13: Kenapa fokusnya Liga Indonesia (Liga 1), tapi ada juga Top 5 Liga Eropa?
- **Jawaban singkat**: **Liga 1 adalah core moat & domain specialization kami** — di pasar Indonesia belum ada tools analitik ramah non-coder yang memahami regulasi U-23, kuota asing, progression proxy, dan berita klub lokal. Penambahan Top 5 Liga Eropa + UCL (dari skema Sofascore yang sama) berfungsi sebagai **multi-league stress test & demo hook** (misal simulasi degradasi Manchester United) yang membuktikan arsitektur kami *league-agnostic* dan siap scale.

### Q14: Apa *next step* jika proyek ini dilanjutkan pasca bootcamp?
- **Jawaban singkat**:
  1. Otomatisasi ingestion pipeline Sofascore harian (cron scraping + LightGBM position prediction langsung ke PostgreSQL).
  2. *Per-user session isolation* & workspace tim/klub (watchlist scouting bersama + export PDF/slide laporan pra-pertandingan).
  3. Upgrade RAG ke hybrid semantic `pgvector` + BM25 reranking serta automated CI eval regression check di setiap PR.
