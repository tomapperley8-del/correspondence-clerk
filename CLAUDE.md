# CLAUDE.md

Single source of truth for Claude Code sessions on Correspondence Clerk.

## Quick Commands

- **UI overhaul (Oct 2026 onwards):** read `docs/ui-overhaul-plan.md` first. It holds the audit, Tom's decisions, the stage list and its status, and takes precedence over older plans in this file and in `docs/UX_AUDIT_PLAN.md`.

- **"lets go"** — open `docs/ui-overhaul-plan.md`, read the Stages table and the last few Log entries, and do the next unfinished step. Work on the `ui-overhaul` branch and commit after each step. Never merge to `main` or push it without Tom saying so (`main` auto-deploys to production). Never apply a migration to the live database without Tom's go-ahead for that migration. `docs/UX_AUDIT_PLAN.md` is the finished older plan; don't work from it.

## Managing your own context

A session has a limited context window, and this project is big. Work so that nothing important lives only in the conversation.

1. **Start lean.** Read `docs/ui-overhaul-plan.md` (Stages, Decisions, the latest Log entries) and only the files the next step needs. Don't read whole folders or old docs unless the step requires it.
2. **The plan is the memory.** Decisions go in the Decisions table, progress in the Stages table, and what happened in the Log. Chat history can be summarised away at any time; the plan can't.
3. **Small steps, written down.** After each meaningful step: commit on `ui-overhaul`, then update the stage status and add a dated Log line saying what changed and how it was verified.
4. **Keep big output out of the conversation.** Cap SQL results (aggregate, `LIMIT`, pick columns). Write dumps, long query results and logs to files in `supabase/.local/` (git-ignored) and read back only the lines needed. Pipe long command output through `tail`, `head` or `grep`.
5. **Stop at a clean point before the window fills.** When the context gauge passes about 70%, or a summary notice appears, finish the current small step, commit, and add a Log entry headed **"Next session starts here"** with the exact next action, any half-done work, and anything waiting on Tom. Then tell Tom it's a good point to start a fresh session.
6. **Don't redo work.** A new session trusts the plan and the git log rather than re-auditing. Re-check only what the next step depends on.
7. **Live data is read-only by default.** Investigate with read-only queries. Any write to the live database, Vercel or the Mastersheet needs Tom's explicit go-ahead for that specific action, recorded in the Log.

## Production

- **URL:** https://correspondenceclerk.com (also https://correspondence-clerk.vercel.app)
- **Vercel:** tom-apperleys-projects / correspondence-clerk (prj_TLkqSYexjPOdnZNKJGGcq3AGpSO9)
- **Auto-deploys** from `main` branch (the Vercel production branch was wrongly `master` until 16 Sep 2026; check it if a push doesn't go live)

## Commands

```bash
npm run dev                              # Dev server (localhost:3000)
npm run build                            # Production build
npm run lint                             # ESLint
npm run dev:setup                        # Seed dev database with test data
npm run db:migrate                       # Run migrations (dev only)
npx tsx scripts/test-ai-formatting.ts    # Test AI formatting
git push origin main                     # Deploy (auto via Vercel)
vercel --prod --yes                      # Manual deploy
```

## Hard Rules

These 10 rules override everything else:

1. **PRESERVE USER WORDING EXACTLY** - No rewriting, polishing, summarizing
2. **NEVER INVENT CONTENT** - No suggestions, reminders, auto follow-ups
   _(Audit note F15, 22 Oct 2026: the deterministic task engine and the Needs attention list do raise reminders from rules, with no invented text. Whether this rule should say so is Tom's call; until then, never generate wording on Tom's behalf.)_
3. **ENFORCE FORCED FILING** - Cannot save without business AND named contact
4. **SHOW CONTACT DETAILS** - Role, email, phone always visible
5. **FAIL GRACEFULLY** - AI outage never blocks saving
6. **NO PLACEHOLDERS** - Must name real person every time
7. **STRICT JSON ONLY** - AI returns validated JSON, never prose
8. **MANUAL EDITS ONLY** - Edits are human corrections, not AI rewrites
9. **CLEAR LABELS** - No icon-only buttons, all actions labeled
10. **PRESERVE ORIGINALS** - Keep raw_text_original and formatted_text_original

## Architecture

**Stack:** Next.js 16 (App Router, React 19) | Supabase (PostgreSQL + Auth) | Anthropic Claude (Sonnet for premium, Haiku for economy — see `lib/ai/models.ts`) | Tailwind CSS v4 + shadcn/ui | Vercel

**Data flow:** User pastes text -> thread detection (client) -> Anthropic API (structured outputs) -> validate JSON -> save to Supabase. If AI fails -> save unformatted (never blocks).

### Key Files

```
app/actions/
  businesses.ts          Business CRUD + delete
  contacts.ts            Contact CRUD + delete + update
  correspondence.ts      Correspondence CRUD + manual edits + delete + duplicate detection
  duplicate-dismissals.ts  Dismiss duplicate pairs
  ai-formatter.ts        Anthropic API (structured outputs, retry, fallback)
  search.ts              Full-text search (tsvector + GIN)
  import-mastersheet.ts  CSV import with duplicate merging
  export-google-docs.ts  Google Docs export via MCP
  organizations.ts       Org CRUD + getNavData() (single round-trip for nav state)
  membership-types.ts    Per-org configurable membership types
  files.ts               File upload/delete/download (Supabase Storage)

app/
  today/page.tsx               HOME (`/` redirects here). Built on v_business_attention (lib/today-source.ts):
                               Your to-dos box, one Needs attention list folded by kind, week calendar.
                               Nav badge = the overdue count (getOverdueCount, same items as the page).
  businesses/page.tsx          Businesses table (Mastersheet look) with saved views: All active, Needs attention,
                               Renewals, Outreach, Leads, Unreviewed, Prospects, Former members, Internal and
                               community, Everything; board toggle for Renewals/Outreach; Club Card view (Stage 6b)
  businesses/[id]/page.tsx     Business page: at-a-glance header (deal from contracts, main contact, attention
                               reason) + one merged history; review bar for auto-created records; drafts shown
                               above the email they answer. Sub-components in _components/
  inbox/page.tsx               Inbound email queue triage
  new-entry/page.tsx           Add correspondence (forced filing + draft autosave)
  search/page.tsx              Full-text search results (Ctrl+K overlay is the usual way in)
  settings/page.tsx            User settings + Tools + membership types
  briefing, todos, attention   RETIRED (Stage 7): redirect to /today; /todos?view=contracts|outreach redirect
                               to the matching /businesses board
  import/gmail, import/outlook Bulk email import wizards
  onboarding/                  4-step flow
  install-bookmarklet/page.tsx Bookmarklet installer (public)
  admin/import/page.tsx        Old Mastersheet CSV import UI (the Mastersheet is retired, Stage 9)

app/api/
  inbound-email/route.ts       Forward Email webhook → verify → spam filter → block check → match → AI format → auto-file or queue
  import/[provider]/scan       OAuth email scan (headers only, returns scanId)
  import/[provider]/execute    Chunked import (150/req, auto-loops client-side)
  chat/route.ts                Daily Briefing AI endpoint (uses org business_description + industry)

lib/ai/
  models.ts                Centralised AI model constants (PREMIUM=Sonnet, ECONOMY=Haiku)
  formatter.ts             Anthropic structured outputs + regex fast-path
  relationship-memory.ts   Post-insight Haiku call to distil 3-sentence relationship memory
  thread-detection.ts      Email chain heuristics
  types.ts                 AI response contracts

lib/
  inbound/utils.ts             isPersonalDomain, stripQuotedContent, plainEmailBody (readable body with no AI)
  email-import/execute-chunk.ts  Shared Gmail+Outlook chunked import logic
  toast.ts                     Toast emitter (CustomEvent — call toast.success/error/info())
  supabase/service-role.ts     createServiceRoleClient() for cron/session-less contexts

components/
  CommandSearch.tsx        Cmd+K global overlay (sessionStorage cache 5min TTL, keyboard nav)
  Navigation.tsx           Two rows: logo, Search (Ctrl+K), + New entry, user menu; then the tabs Today (overdue badge),
                           Club Card, Advertising, Newsletter, Listings, Outreach, Businesses, Inbox, Correspondence,
                           Resources, Data health (badge = its checks to fix)
  ChatPanel.tsx            Daily Briefing AI panel (inline=true or slide-out overlay)
  Toast.tsx                Toast container (singleton in layout.tsx)
  BusinessSelector.tsx     Search dropdown + Add New
  ContactSelector.tsx      Scoped to business, shows details
  AddBusinessModal.tsx     Inline add, auto-select
  AddContactModal.tsx      Inline add, auto-select
  EditBusinessButton.tsx   Edit modal + delete
  EditContactButton.tsx    Edit contact modal
  ExportToGoogleDocsButton.tsx  Export button
  import/ReviewWizard.tsx  Editable business/contact review before bulk import execute

lib/marketing/ + app/(public)/ + app/for/[industry]/  Marketing engine (see Feature Status #13)
```

### Key Patterns

- **Server actions**: always auth check + org_id check first → `revalidatePath` after mutations
- **Supabase client**: `createClient()` from `@/lib/supabase/server` (server actions/routes); `createServiceRoleClient()` for cron or session-less contexts
- **Design tokens**: NEVER raw hex. Use token classes: `bg-brand-navy`, `text-brand-dark`, `bg-brand-olive`, `bg-brand-paper`, `hover:bg-brand-navy-hover`. CSS vars for inline styles: `var(--link-blue)`, `var(--header-bg)`, `var(--main-bg)`
- **Duplicate detection**: `content_hash` (SHA256) — groups by hash, excludes dismissed pairs from `duplicate_dismissals`
- **Thread split**: AI splits → ContactMatchPreviewModal (user reviews contacts) → createFormattedCorrespondence; use `isThreadSplitResponse()` type guard
- **contact_id nullable**: Note type entries have no contact — guard before accessing contact fields
- **Toast**: `import { toast } from '@/lib/toast'` then `toast.success('message')` — works anywhere client-side

### Today and Needs attention (UI overhaul, Oct 2026)

The old `/actions` page and the Briefing, To-dos and Needs attention pages are gone. **Read `docs/ui-overhaul-plan.md`** (Definitions, "New layout (Stage 7)", "Who reads what") before changing any of this.

- **`v_business_attention`** (SQL view): one top reason per business, worked out live: 1 Money owed (QuickBooks, past due, no chase in 7 days), 2 Renewal (ending within 45 days or ended up to 60 days ago, not agreed, paid or declined), 3 Waiting on you (email from a commercial business within 30 days, nothing sent since; Unreviewed businesses count only when the email is tagged lead, reply_needed or meeting, since 1 Dec 2026), 4 Your to-dos (hand-written tasks), then `club_card_lapsed` and `club_card` (website page problems). Nothing to tick: each clears when the thing is done. Per-business snooze: `businesses.attention_snoozed_until`. `cc_today()` is the one clock (London date). (`get_attention_count()` still exists but no longer feeds the badge.)
- **Today** (`app/today`, `lib/today.ts`, `lib/today-source.ts`, `app/actions/today.ts`) groups that list; the badge is the overdue rule over the same items, and the desk email uses the same source.
- **Last in touch** is `v_businesses.last_contacted_at`: emails, calls, meetings and notes, but not drafts, QuickBooks invoice notes or QuickBooks emails (`ai_metadata.source = 'quickbooks_notice'`, shown on the business page as "QuickBooks").
- **Task engine** (`refresh_system_tasks()`, pg_cron 02:10; rules in `task_rules`, signals in `v_task_signals`) still runs, because the morning desk email and the Claude routines read `tasks`. Its reply, renewal and invoice tasks are hidden in the app; hand-written to-dos show. Ticks write back to the source (trigger `tasks_write_back_to_source`) and never reopen.

### Database Tables

- **businesses** - name, category, status (`Active` / `Former` / `Prospect` / `Unreviewed` (auto-created from email) / `Not a business` (hidden, kept for its emails) / `Closed` (set by hand) / no status (Internal and Community types); worked out by `cc_business_status()` and read from `v_businesses`, never from this column), merged_into (set by `merge_businesses()`), attention_snoozed_until, membership_type, business_type (TEXT, per-org taxonomy), address, email, phone, notes, contract fields, last_contacted_at, relationship_memory (AI-distilled 3-sentence summary), relationship_memory_updated_at
- **contacts** - business_id, name, emails (jsonb array), phones[], role, notes, is_active, is_primary (main contact), name_is_placeholder
- **correspondence** - business_id, contact_id (nullable — Notes have no contact), cc_contact_ids (UUID[]), bcc_contact_ids (UUID[]), linked_business_ids (UUID[] — shared entry visible on multiple businesses), raw_text_original, formatted_text_original, formatted_text_current, entry_date, subject, type, direction, formatting_status, action_needed, due_at, reply_dismissed_at, edited_at, content_hash
- **contracts** - the deal: business_id, membership_type (club_card / advertiser / ...), contract_start/end, amount, is_current, is_ongoing (no end date: contract_end stays the placeholder 2030-01-01, enforced by a trigger; shown as "Ongoing"), invoice_paid. Source of truth for deals; triggers copy the current one onto businesses (copies being retired in Stage 11)
- **tasks / task_rules / system_task_runs** - task engine (see above); hand-written tasks have source='manual'
- **qbo_customers / qbo_invoices / qbo_links** - QuickBooks data and business links (money owed)
- **business_articles** - news articles about a business (chiswickcalendar.co.uk and others; status confirmed/rejected)
- **routine_drafts / routine_heartbeat / draft_requests** - Claude routines (daily_desk, member_care, outreach) write drafts and a daily heartbeat; desk_email logs one too
- **cc_phase0_backup** - before-images of every bulk data change in the overhaul (table_name, row_id, before_row jsonb, reason); undo scripts in supabase/data-fixes/ and supabase/migrations/rollback/
- **org_business_types.is_commercial** - false = Internal/Community, kept out of commercial views
- **duplicate_dismissals** - business_id, entry_id_1, entry_id_2, dismissed_by, dismissed_at
- **organizations** - id, name, business_description, industry (used in Daily Briefing system prompt)
- **org_membership_types** - id, org_id, label, value, sort_order, is_active (per-org configurable membership types)
- **org_business_types** - id, org_id, label, value, sort_order, is_active (per-org configurable business types — mirrors membership_types pattern)
- **user_profiles** - id, organization_id, display_name, role (member/admin), google/microsoft OAuth tokens, inbound_email_token
- **import_queue** - id, org_id, correspondence_id, status (pending/processing/done/failed), retry_count, error
- **inbound_queue** - queued inbound emails awaiting manual filing
- **domain_mappings** - org_id, domain, business_id (auto-filing for inbound email, populated on first manual file)
- **insight_history** - id, org_id, business_id (nullable), insight_type, content, generated_at (archive of all generated insights, populated on each generation)
- **business_files** - id, business_id, organization_id, user_id, filename, storage_path, file_type, file_size_bytes, parsed_text, created_at (Supabase Storage bucket: `business-files`)
- **news_leads** - written by external news-scraper Routine: title, source_name, source_url, snippet, relevance_reason, story_type, status (new/reviewing/writing/published/killed), found_at. App reads + updates status only (kanban on /briefing)
- **prospect_leads** - written by external prospecting Routine: business_name, source_name, source_url, address, business_category, snippet, matched_business_id (FK businesses), match_type (new_business/existing_no_deal/existing_expired/existing_dormant), opportunity_notes, status (new/reviewing/outreach_planned/contacted/converted/rejected), found_at
- **scraper_logs** - Routine run debugging: scraper_type (news/prospecting), sources_checked[], leads_created, errors jsonb, run_at, duration_seconds
- **resources** - Resource Hub: organization_id, title, description, category (ad_report/template/sales_sheet/rate_card/media_pack/spreadsheet/other), file_url (external links), storage_path (uploads, bucket `resources`), file_type, is_uploaded, linked_business_id, tags[], is_pinned
- **marketing_prospects/leads/referrals/email_sequence_*/social_content/blog_posts/review_requests/chatbot_conversations** - marketing engine tables
- **RLS:** All authenticated users can read/write (v1 policy)

## Design Rules

- Very subtle rounded corners (2-4px) - barely perceptible softness for trustworthiness
- Subtle shadows allowed (use CSS variables: `--shadow-sm`, `--shadow-md`, `--shadow-lg`)
- British date format (DD/MM/YYYY) via `formatDateGB()`
- All buttons have text labels (no icon-only)
- Warm palette — token classes only, never raw hex:
  - `bg-brand-dark` / `text-brand-dark` = #1E293B (slate header)
  - `bg-brand-navy` / `hover:bg-brand-navy-hover` = #2C4A6E (primary buttons/links)
  - `bg-brand-olive` = #7C9A5E (accents, secondary actions)
  - `bg-brand-paper` = #FAFAF8 (page background)
  - `bg-brand-warm` = #F8F7F4 (card backgrounds)
  - CSS vars for inline styles: `var(--link-blue)`, `var(--header-bg)`, `var(--main-bg)`
- Fonts: Cormorant Garamond (serif) for h1/h2 headings, Open Sans (sans) for body text
- Gentle transitions (0.2s ease-out on interactive elements)
- Very soft borders: rgba(0,0,0,0.06) - confident, not cramped

## Environment Variables

Required in `.env.local`:
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `ANTHROPIC_API_KEY`
- `NEXT_PUBLIC_APP_URL`

Optional (for production email):
- `RESEND_API_KEY` - Resend API key for sending emails (invitations, daily briefing)
- `RESEND_FROM_EMAIL` - Sender email address (default: noreply@correspondenceclerk.com)

Feature flags (all false by default):
- `FEATURE_BILLING_ENABLED` - Enable Stripe billing integration
- `FEATURE_PUBLIC_SIGNUP` - Allow public signups without invitation
- `FEATURE_LANDING_PAGE` - Show marketing landing page for unauthenticated users
- `FEATURE_CUSTOM_DOMAINS` - Enable custom domain support (Enterprise)
- `FEATURE_API_ACCESS` - Enable API access (Enterprise)
- `FEATURE_SSO` - Enable SSO integration (Enterprise)
- `FEATURE_BRANDING` - Enable custom branding (Enterprise)

Stripe (required when FEATURE_BILLING_ENABLED=true):
- `STRIPE_SECRET_KEY` - Stripe secret API key
- `STRIPE_WEBHOOK_SECRET` - Stripe webhook signing secret
- `STRIPE_PRO_PRICE_ID_MONTHLY` - Stripe price ID for Pro monthly
- `STRIPE_PRO_PRICE_ID_YEARLY` - Stripe price ID for Pro yearly
- `STRIPE_ENTERPRISE_PRICE_ID_MONTHLY` - Stripe price ID for Enterprise monthly
- `STRIPE_ENTERPRISE_PRICE_ID_YEARLY` - Stripe price ID for Enterprise yearly
- `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` - Stripe publishable key (client-side)

Marketing automation (optional):
- `COMPANIES_HOUSE_API_KEY` - UK Companies House API key (free)
- `GOOGLE_PLACES_API_KEY` - Google Places API key
- `SMARTLEAD_API_KEY` - Smartlead cold email API key
- `LINKEDIN_ACCESS_TOKEN` - LinkedIn Marketing API access token
- `TWITTER_BEARER_TOKEN` - Twitter API v2 bearer token
- `CRON_SECRET` - Secret for authenticating Vercel cron jobs (set in production; required by /api/cron/desk-email)
- `AI_ENABLED` - set to `false` to stop all app AI calls (production: false since 16 Sep 2026)
- `DESK_EMAIL_TO` - desk email recipient (default tom@thechiswickcalendar.co.uk)

## Screenshot Workflow

User takes screenshot (Win+Shift+S) -> double-clicks "Save Screenshot for Claude.bat" on Desktop -> pastes file path here. Saves to `C:\Users\Bridg\AppData\Local\Temp\claude-screenshots\`.

## Feature Status

All features complete and deployed (unless noted):

1. Foundation + Auth (Supabase email/password, user roles member/admin)
2. Dashboard + Business pages (search, filters, sort, flexible date range, DB pagination)
3. New Entry flow (forced filing, date required/time optional, direction for emails, draft autosave)
4. AI Formatter (Anthropic structured outputs, Haiku model, 4K token budget, regex fast-path for short emails, graceful fallback)
5. Manual Editing (correction layer, preserves originals, "Corrected" badge)
6. Full-text Search (business name prioritization, tsvector + GIN)
7. Mastersheet Import (CSV, duplicate merging, idempotent)
8. Google Docs Export (MCP integration, print-ready)
9. Outlook + Gmail Bookmarklets (email import via postMessage API)
10. CC + BCC Contacts (tracked for search)
11. Duplicate Detection (content_hash, warning banner, delete or dismiss)
12. SaaS Foundation (feature flags, Stripe billing, landing page, pricing page, terms/privacy)
13. Automated Marketing Engine (prospect discovery, cold email, social autopilot, programmatic SEO, blog, free tools, AI chatbot, referral system, review automation)
14. Bulk Email Import Wizard (Gmail + Outlook OAuth, chunked execute, ReviewWizard)
15. Daily Briefing (AI chat panel — inline page + slide-out overlay, org business context)
16. Configurable Membership Types (per-org settings UI)
17. Onboarding flow (4-step: org → describe business → first business+contact → first entry)
18. ~~Actions page~~ (replaced by Today, Oct 2026) (top priorities hero, needs-reply, flagged/reminders in Actions Due, renewals, keyboard nav, rationale panel, commitment alerts)
19. Inbound Email Forwarding + BCC Capture — **live** (Forward Email $3/month, migrated from Postmark. Flat payload format — see project_forward_email_migration.md)
20. Daily Briefing Email — **retired 16 Sep 2026**. Replaced by the desk email: `/api/cron/desk-email` (Vercel cron 07:00 UTC) runs `run_morning_pipeline()` and sends `v_morning_desk` via Resend with no AI. See `docs/automation-changes-2026-09-16.md`.
21. API Cost Reduction — **live** (model tiering: Haiku for 9/11 call sites, Sonnet for Chat + strategic Insights only. Centralised in `lib/ai/models.ts`. Cache TTLs doubled. Prompt caching added to 6 endpoints. Regex bypass for trivial emails.)
22. Actionable Insight Buttons — contextual actions on 7 insight types (Log call, Copy draft, View Actions, etc.)
23. File Uploads — **live** (Supabase Storage, 10MB/file, 50MB/org cap, upload/download/delete on business pages.)
24. UX Audit — **live** (P28: modal save mechanics, consistency pass, toast dismiss, onboarding steps, empty states, design token sweep across 25+ files)
25. Insight History — **live** (P33: `insight_history` table, "View history" in expanded InsightCard, timeline of past snapshots, click to view previous versions)
26. Relationship Memory — **live** (P34: Haiku distils 3-sentence summary per business after each insight, stored in `businesses.relationship_memory`. Reduces correspondence context 50→30 entries. Fire-and-forget.)
27. Correspondence Linking + Business Types — **live** (duplicate to another business creates independent copy; link creates shared single record visible on both; `business_type` per-org taxonomy on businesses; dashboard filter; migrations 20260514_001+002)
28. ~~Actions Page~~ — replaced by Today (Oct 2026) (unified smart list → top priorities hero + 3 collapsible sections. Needs Reply direction-aware, no 7-day cap. Done permanent via `reply_dismissed_at`. One-click flag sets due_at +7d. Commitment alerts from insight_history. Rationale slide-out panel. AI auto-flags high-confidence inbound emails. Insights "Add to Actions" push. Keyboard nav D/S/L/Enter.)

## Recent Changes

- **18 Nov 2026: Companies House matching retired.** Wrong matches had been confirmed. Data health no longer lists or looks up companies; checks `company_to_match` and `company_not_trading`, the weekly crons (vercel.json), the system_alarm line and the dossier keys `company` / `company_to_confirm` are gone. Tables and code (`app/actions/companies-house.ts`, `lib/prospecting/companies-house*.ts`, the two cron routes, `CompanyHousePanel`) are kept unwired. Migration `20261118_001` (+ rollback).

- **5 Nov 2026: Full audit and fixes** (report: side-session notes `final-audit-findings.md`; plan Log 5 Nov). Sent-mail review functions locked to signed-in members, the service role and direct database sessions (anon could call them); QuickBooks emails no longer count as last in touch; the sent-mail sweep refreshes stored truth; Businesses "All active" reads `v_businesses`; Data health check `contract_not_current`; rate card PDF and app icons restored; signed-out visitors to app pages go to /login (`APP_PAGES` in `lib/supabase/middleware.ts`). Migrations `20261105_001`, `_002`; data script `supabase/data-fixes/20261105_audit_data_fixes.sql` (+ undo).

- **2 Nov 2026: Stage 10 finish.** Every status/last-in-touch reader uses `v_businesses`; `refreshTruth()` (lib/refresh-truth.ts) runs after a business is created, an email is filed or linked, a contract changes or an invoice is voided, and `refresh_business_truth()` clears last-in-touch when no emails remain. End membership (Club Card tab) and Mark void's "Was this their membership?" end a contract with Undo (`app/actions/end-contract.ts`). Data health check `void_invoice_contract`. Task rules reply_needed, renewal_due, renewal_lapsed, invoice_overdue, invoice_due_soon and unrecorded_renewal are off. Old business list, Daily Briefing page, Insights panel and Mastersheet import page are gone (redirects in next.config.ts).

- **Oct 21-22, 2026: UI overhaul (`docs/ui-overhaul-plan.md` is the full record).** Paid Edge Function calls stopped (old Outreach Engine Vercel project paused). Task ticks stick and never reopen. Email from unknown senders creates `Unreviewed` businesses; services, bulk and personal-provider senders never do. 75 junk records marked `Not a business`, 17 duplicates merged (`merge_businesses()`), main contact (`is_primary`) and Internal/Community types added. `v_business_attention` gives one reason per business. New layout: Today (home), Businesses (Mastersheet-style table with saved views and boards), Inbox; Briefing, To-dos and Needs attention retired with redirects. Business page has an at-a-glance header and one merged history. Mastersheet retired: Tom's chosen data brought across, `cc-live-export` switched off, sheet archived (link in the user menu). In progress: Club Card view (6b); next: one source of truth and Insights (11), drafting templates (8), finish (10).

- **Sep 21, 2026:** Inbound email creates what is missing. A BCC'd or forwarded email to or from an unknown person now creates the contact, and where the business is unknown too it creates the business (from the company domain, or from the person's name on a personal address), remembers the domain and opens a task to check the record. Personal-address senders with no match are still left alone. QuickBooks invoices for a new term become contracts (`record_qbo_terms`), and the contracts trigger mirrors the current contract onto the business row.

- **Sep 18, 2026:** Wiring audit (full list in `docs/automation-changes-2026-09-16.md`). Inbound email bodies are written without AI (`plainEmailBody` / `plain_email_body`). /briefing shows the routines' drafts from `routine_drafts`. A draft stamps its task (`signal_meta.draft_*`), and "Ask for a draft" writes `draft_requests` for the member care routine. Prospect leads and the outreach stage mirror each other. The renewals board has a Lapsed list. Insights is hidden while AI is off. The legacy task generators and `/api/delegate-draft` are gone.

- **Sep 16, 2026:** Automation simplification (full log in `docs/automation-changes-2026-09-16.md`). App AI is switched off with `AI_ENABLED=false`: inbound email is stored unformatted unless the regex fast path handles it. The desk email is built in the app with no AI, and the AI daily-briefing cron was removed. Cron routes need `CRON_SECRET`. The rate-limit cleanup uses the service role. The Claude routines (daily desk v2, outreach) do only judgement work; deterministic work runs in `run_morning_pipeline()` and pg_cron. The rate card is served at `/chiswick-calendar-rate-card.pdf` and from the `public-assets` storage bucket.

- **Jul 8, 2026:** Scraper tables + Resource Hub + /briefing dashboard + Delegate to Claude — (1) `news_leads`, `prospect_leads`, `scraper_logs` tables for external Claude Code Routines (RLS authenticated, status/found_at/source indexes); Routines write via service role, app reads + updates status. (2) `/resources` Resource Hub: `resources` table (org-scoped RLS), private `resources` storage bucket, card grid with category chips, tag/title search, pin, drag-drop upload or external link modal. (3) `/briefing` is the new default landing (logo, mobile Home, post-login redirect): tasks due, News Leads kanban, Prospect Leads kanban (match-type badges, link to matched business), Recent Drafts, resources strip; drag-and-drop or dropdown status moves. (4) Delegate to Claude: ✨ Draft button on business-linked task cards (`TaskRow`, briefing `TasksSection`) → POST `/api/delegate-draft` → Sonnet drafts outreach email from business record + full history + task + contacts → saved as correspondence `type='Draft'`, `direction='outbound'` (new enum value + widened direction check — 'outbound' deliberately ≠ 'sent' so drafts never clear Needs Reply), `ai_metadata.source='delegate_draft'` with draft/sent status. Migrations `20260707_001–004`. Nav gains To-dos + Resources links. NOTE: Anthropic API key had zero credit at build time — delegate button verified to the API call, insert path verified via simulated row.

- **May 14, 2026:** Strip quoted thread content — `lib/ai/formatter.ts` now applies `stripQuotedContent` to every AI-returned `formatted_text` (single entries and each thread-split entry) before saving, so `formatted_text_current` contains only the new message, not the quoted chain. Thread-split AI prompt updated with rule 8 to not include quoted/replied content. 293 existing DB entries retroactively cleaned via SQL (`left(formatted_text_current, strpos(..., '\n---') - 1)`). `raw_text_original` and `formatted_text_original` untouched.

- **May 14, 2026:** Correspondence linking/duplication + Business Type tag — Feature 1a: `duplicateCorrespondence()` creates independent copy on target business (`DuplicateCorrespondenceModal`, "Copy to business" in More ▾ menu). Feature 1b: `linkCorrespondenceToBusiness`/`unlinkCorrespondenceFromBusiness` for shared single-record linking across businesses (`LinkCorrespondenceModal`, Link/Unlink buttons, "↗ Linked entry" badge); `getCorrespondenceByBusiness` uses `.or()` to surface linked entries. Feature 2: `business_type TEXT` on businesses; `org_business_types` per-org taxonomy (mirrors membership_types); filter row on dashboard; type selector in Edit Business modal; Business Types management section in Organisation settings. Migrations: `20260514_001_add_correspondence_linked_businesses.sql`, `20260514_002_add_business_type.sql`.

- **Apr 27, 2026:** Actions dedup quality fixes — SQL v3 of `get_outstanding_actions` adds `other_items_count` and removes the stale-overdue filter (overdue items now stay until explicitly Done). ItemRow renders "+ N more items →" link when a business has hidden siblings. `getOutstandingActionsCount()` now calls the RPC directly so the nav badge matches the page exactly. Migration: `20260427_003_get_outstanding_actions_v3.sql`.

- **Apr 24, 2026:** UX Audit Phase 10 complete (P10.1–P10.4) — P10.1: Actions ItemRow richer layout (business name semibold, contact·role line, italic subject, timestamp chip, border-l-[3px], py-3.5). P10.2: 150ms CSS timings + optimistic Done/Snooze. P10.3: Commitment alerts — `insight_history` rows (type=`what_did_we_agree`, last 14 days) surface as COMMITMENT cards in Actions feed (urgencyScore 7.5, localStorage dismissal via `dismissed_insights` key). P10.4: Rationale slide-out panel — click any item or press Enter to open 380px right panel with plain-English "why it's here" text (rule-based per badge type), source link, lazy relationship_memory fetch cached in component state; Escape closes; opening Log/Draft closes panel. New files: `RationalePanel.tsx`, `rationaleContext.ts`.

- **Apr 22, 2026:** UX Audit Phase 9 — P9.1: Gone Quiet section removed (observation, not an action); Reminders merged into Actions Due feed; `topPriority = unifiedList.slice(0,5)` exposed from `useUnifiedList`; `QuietRow.tsx` deleted; `actionsSubtitle` includes reminder count. P9.2: Top Priorities hero block added above sections — numbered 1–N `ItemRow` instances with new `priorityNumber?: string` prop. P9.3: All 3 sections default-collapsed; `CollapsibleSection` subtitle renders regardless of open state. P9.4: Insights `InsightsPanel` grid replaced with vertical tools-menu list sorted by freshness within each section (`sortByFreshness()` helper); staleness dot + age + Generate/Regenerate on each row; expanded card behaviour unchanged. P9.5: Insights sidebar removed from dashboard entirely — no more `insightsSidebarOpen` state, `insights_sidebar_expanded` localStorage key, or mobile Insights button.

- **Apr 16, 2026:** Three bug fixes — (1) Email contamination: `fileInboundEmail` was reading the outer `From` header to learn contact emails; switched to `item.from_email` (webhook-resolved original sender) so the user's own address never gets saved to a contact. Cleaned `info@thechiswickcalendar.co.uk` from 6 affected contacts via SQL. (2) Invoice routing: `notification.intuit.com` had been learned as a domain mapping to Killik — QuickBooks invoice notifications were all auto-filing there. Deleted the mapping; added Intuit, QuickBooks, Mailchimp, SendGrid etc. to `PERSONAL_DOMAINS` in `lib/inbound/utils.ts` so notification-service domains can never be learned again. Also deleted rogue `thechiswickcalendar.co.uk → Chiswick Cheese Market` mapping. (3) Filter & Sort popover: `ToggleGroup` changed from `flex` → `inline-flex` so the border shrink-wraps buttons instead of stretching full width.
- **Apr 16, 2026:** UX Audit Phases 6–8 — P6.1: Insight cards now show a content snippet (opening line of last generated insight) on the collapsed card instead of the static description. Staleness dot added: green (generated today), amber (2–7 days), grey (7+ days). `CacheStatus` extended with `contentSnippet` field; `getInsightCacheStatus` fetches and strips markdown from cache content. P7.1: Gmail and Outlook OAuth connect pages now include a numbered 3-step 'What happens next' explainer (headers-only scan → user review → filing). P8.1: Decorative stepper removed from New Entry page — the '1 Business → 2 Contact → 3 Correspondence' indicator implied a wizard flow that didn't exist.
- **Apr 16, 2026:** UX Audit Phase 5 — P5.1: Blocked Senders list collapsed by default behind "Manage ▼" toggle with count in header. P5.2: Settings page restructured from 3-tab (User Profile / Organisation / Billing) into 6-tab navigation: Profile / Email / Organisation / Tools / Billing / Account. Content reorganised — email forwarding + blocked senders → Email tab; bookmarklet + obligation scan + data export → Tools tab; delete account isolated → Account tab. Org and Billing remain as separate pages; other tabs are client-side with `?tab=` URL param support for cross-page linking. P5.3: Delete Account now isolated in its own Account tab with existing type-to-confirm pattern — satisfies audit requirement.
- **Apr 15, 2026:** UX Audit Phase 3+4 — P3.2: Needs Reply snippets clamp to 2 lines (click to expand); first 10 items shown with "Show N more" button in CollapsibleSection (new `initialLimit` prop); dividers bumped to divide-gray-200. P4.1: All 10 filter controls collapsed behind single "Filter & Sort" popover (active-state summary in button label, closes on outside click, highlights when active filters set; `exportProps` removed from FilterBar). P4.2: Export button changed from filled green (`bg-green-600`) to ghost/outline (`border border-gray-300`). P4.3: "Today" floating button moved `left-6` → `right-6`.
- **Apr 15, 2026:** UX Audit Phase 2+3 partial — P2.1+P2.2: Onboarding checklist suppressed when businesses > 5 or = 0; auto-dismisses when all 3 steps complete; welcome card and checklist are now mutually exclusive. P2.3: Insights sidebar on dashboard defaults to collapsed (narrow toggle strip); preference persisted in localStorage as `insights_sidebar_expanded`. P3.1: Actions badge now counts only flagged items due today or earlier (not future-snoozed, not reminders); red when overdue, amber when flagged-but-current; capped at 20+. `getNavData()` updated — new `overdueCount` field added to `NavData`.
- **Apr 15, 2026:** UX Audit Phase 0+1 — P0.1: Actions page degrades gracefully on auth errors (try/catch on all 5 parallel fetches, empty arrays on failure — no more raw "Unauthorized" in UI). P1.1: Nav user/org display truncated with max-w-[160px] truncate; Help moved to `?` icon at far right. P1.2: Search nav item now dispatches Ctrl+K event to open CommandSearch overlay instead of navigating to /search. P1.3: Mobile nav overhauled — logo shortens to "Clerk" on xs; hamburger replaced with slide-out right drawer (backdrop overlay, badges, close button); fixed bottom bar on mobile (Home / New Entry / Actions / Inbox / More); layout.tsx pb-16 md:pb-0 so content never hides behind bottom bar.
- **Apr 09, 2026:** Session 8 — Inbound email fixes: (1) JSONB contact email matching broken everywhere — postgrest-js `.contains([array])` generates `cs.{val}` (text array syntax) which silently returns 0 rows against JSONB columns; fixed all 5 query sites to use `.filter('emails', 'cs', JSON.stringify([val]))` — now generates correct `cs.["val"]` format. This means personal-domain senders (Gmail etc.) now auto-file correctly if their email is in contacts. (2) AI formatter was overriding SMTP header date with guessed dates from email body content — fixed to always use header date as authoritative `entry_date`. (3) `fileInboundEmail` now saves sender email to contact's emails[] for future auto-filing. (4) `getAutoFiledRecent()` broadened to include inbox-filed items (source `inbound_email`/`bcc_capture`). Domain mapping auto-filing always worked; contact email matching never did until now.
- **Apr 09, 2026:** Sessions 6-7 — New Entry page decomposition: `app/new-entry/page.tsx` reduced 1722→732 lines. Extracted 4 hooks into `_hooks/`: `useThreadDetection`, `useContactExtraction`, `useDraftAutosave`, `useEmailImport` (handles postMessage bookmarklet, token-based retrieval, and URL param import — all paths unified). Extracted 5 components into `_components/`: `EmailSelectionDialog`, `AIPreviewPanel`, `FilingSection`, `EntryDetailsSection`, `TextInputSection`. Bonus: onboarding step label fixed "4 of 5" → "4 of 4". Also fixed `next/font/google` Turbopack build noise by switching to standard Google Fonts `<link>` in `layout.tsx`.
- **Apr 09, 2026:** Session 5 — Business page decomposition continued: extracted `useCorrespondence` hook from `BusinessDetailClient.tsx` (1012→828 lines) — data fetching, filter/sort state, localStorage prefs, pagination, section splitting, and chrono index all in reusable hook. Aria attributes added across `CorrespondenceEditForm` (htmlFor+id on all inputs/selects, aria-label on textarea), `CorrespondenceFilterBar` (aria-pressed on all toggle buttons, role=group, htmlFor on date inputs), `DuplicatesWarningBanner` (aria-label on checkboxes). Inline style cleanup in `BusinessFiles` (border token classes replace rgba inline styles, Tailwind rotate classes replace transform inline style).
- **Apr 09, 2026:** Session 4 — Business page server component conversion: `page.tsx` is now an async server component (40 lines) that fetches business/contacts/duplicates/threads/membershipTypes server-side. `BusinessDetailClient.tsx` extracted for all interactive state. `CorrespondenceSummary` + `ActionSuggestions` no longer auto-fire — show "Generate"/"Detect" button instead (saves 2 Anthropic calls per page visit). "Back to Actions" breadcrumb when navigating from Actions page (`?from=actions`). `EditBusinessDetailsButton` no longer calls `window.location.reload()`. Empty state now has "Add First Entry" link.
- **Apr 08, 2026:** P36 — Actions page v2: 5 collapsible sections (Needs Reply + Actions Due expanded; Renewals / Gone Quiet / Reminders collapsed). "Needs Reply" now direction-aware — any sent correspondence to a business after receiving their email clears it (no 7-day cap). `reply_dismissed_at` column makes Done permanent. Snooze persists via due_at check. likelyNeedsReply() strips signatures before word count. Gone Quiet uses compact rows. Header shows urgent counts only. Migration: `20260408_001_add_reply_dismissed.sql`.
- **Apr 07, 2026:** P35 — Actions page redesign: unified smart list (single sorted feed). Replies always first. Added contract expiry signals (30-day window, null-safe). AI high-confidence action suggestions now applied when inbound emails are auto-filed. One-click flag on business page entries sets follow_up + due_at +7 days. Enhanced quick log panel (type/date/time + mark-done checkbox). Insights "Add to Actions" push button for 5 business insight types. Keyboard shortcut R→L.
- **Apr 07, 2026:** P34 — Relationship memory: after each business-specific insight generation, Haiku distils a 3-sentence relationship summary (`businesses.relationship_memory`). Injected into all business insight prompts as context. Correspondence limit reduced from 50→30 when memory exists. Fire-and-forget (doesn't block response). Migration: `20260407_002_add_relationship_memory.sql`. New: `lib/ai/relationship-memory.ts`.
- **Apr 07, 2026:** P33 — Insight history: new `insight_history` table archives every generated insight. "View history" button in expanded InsightCard shows timeline of past snapshots with content preview. Click any entry to view that version's content, "Back to current" to return. Migration: `20260407_001_add_insight_history.sql`.
- **Apr 05, 2026:** P28 — Full UX audit: replaced `window.location.reload()` with `router.refresh()` in edit modals, success toasts on all modals, standardised modal styling (errors, buttons, autofocus, close buttons), toast dismiss button, onboarding step numbering fix (5→4), filtered empty state on business page, duplicate detection explainer, Ctrl+K hint in nav, design token sweep (60+ raw blue-600 → brand-navy across 25+ files).
- **Apr 04, 2026:** P32 + P19 — Actionable insight buttons (7 types with contextual actions in expanded cards). File uploads on business pages (Supabase Storage, server actions, BusinessFiles component, 50MB org cap). API cost reduction — 9/11 AI call sites switched to claude-haiku-4-5 (3x cheaper). Centralised model constants in `lib/ai/models.ts`. Token budgets reduced (formatter 8K→4K, chat 16K→8K). Insight cache TTLs doubled (org 48h, biz 12h). Prompt caching added to 6 endpoints. Regex bypass skips AI for short structured emails.
- **Feb–Apr 01, 2026:** Initial build — all features 1–21 in Feature Status above. See git log for detail.

## Known Issues

- Several sessions may work in this folder at once during the overhaul: commit only your own files by name, never `git add -A`, and re-read `docs/ui-overhaul-plan.md` before editing it.
- Git has no identity set on this machine: commit with `git -c user.name="Tom Apperley" -c user.email="tomapperley8@gmail.com"`; never commit `supabase/.temp/cli-latest`.
- ~76 lint problems remain — two categories intentionally skipped: (1) `react-hooks/set-state-in-effect` false positives (async-fetch patterns, mount-time localStorage filter); (2) docx library `any` types in a single file. `CorrespondenceFilterBar` nested-component real bug was fixed May 2026.
- Middleware deprecation warning in Vercel build: Next.js 16 prefers `proxy.ts` over `middleware.ts`. Not yet an error, deferred.

## Reference Docs

Detailed docs live in `docs/` (architecture, PRD, user flow, glossary, deployment guides, migration guides, deployment reports). Only consult when needed for deep dives.
