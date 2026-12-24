# CrewCut Multi-Repo Ecosystem Context

**Date:** 2026-11-11  
**Purpose:** Single factual map of all 5 sibling CrewCut repositories so agents and developers working in `Crewcut-plugin` never guess URLs, backend behavior, pricing, or design rules.

---

## 1. Repository Inventory

| Repo | Path | Role & Domain | Stack | Design Direction |
|---|---|---|---|---|
| **Main Web App** | `C:\Users\jigne\Projects\Crewcut` | Core workspace library, TUS uploads, review links, billing, API keys (`https://app.crewcut.in`) | React 18, Vite 6, Tailwind, shadcn/ui, Supabase (Auth/DB/Edge), Bunny Stream, Razorpay, Resend, PostHog | **Measured Edit Shelf** monochrome grayscale (`#111113` canvas, `#1B1B1E` surface, `#F4F4F5` actions, `Inter` + `JetBrains Mono`) |
| **Landing Page** | `C:\Users\jigne\Projects\crewcut-landing` | Closed-beta waitlist & marketing (`crewcut.in`) | Next.js, Tailwind, local fonts (`Inter`, `JetBrains Mono`, `Instrument Serif`), Brevo waitlist | Editorial hero (`#0b0910` / `#080B14`) with `#00E5CC` teal playhead/marker accents & `Instrument Serif` display |
| **User Docs** | `C:\Users\jigne\Projects\Crewcut-docs` | Public knowledge base (`docs.crewcut.in`) | Astro + Starlight + Pagefind search, Vercel | Monochrome dark (`#09090b` canvas, `#121215` surface, `#27272a` borders, `#ffffff` accent, `Inter` + `JetBrains Mono`) |
| **Admin Console** | `C:\Users\jigne\Projects\crewcut-admin` | Internal founder/ops console (users, quota overrides, coupons, Bunny sync) | React, Vite, Tailwind, Supabase | **Operate Glassmorphic** (`#0d0e12` canvas, `#15171e` glass cards, `#b18cf8` neon-purple accents) |
| **Legal Site** | `C:\Users\jigne\Projects\crewcut-legal` | Terms, Privacy, DPA, Beta Terms, Refunds, Contact (`legal.crewcut.in` / support `support@legal.crewcut.in`) | Static HTML, CSS, JS | Mirrors Main App **Measured Edit Shelf** (`#111113`, `#1B1B1E`, `#F4F4F5`, `Inter`) |

---

## 2. Shared Infrastructure (`Crewcut` Backend)

- **Supabase Project**: `mumbai-1` (`ap-south-1`), URL `https://sobbjbnalljbqifzcqcf.supabase.co`.
- **Auth & API Keys**:
  - Web users authenticate via Google OAuth or Email Magic Link (Supabase Auth).
  - NLE Plugin authenticates via workspace-scoped `cc_live_...` keys bound to `(user, workspace)`, stored as SHA-256 hashes in `public.api_keys` and managed at `https://app.crewcut.in/workspace#integrations` (personal Account settings live at `/account`). Available on Starter, Plus, and Studio workspaces with role checks: Owner & Admin manage all workspace media and delete comments; Member can upload, view, share, comment, and delete only own uploads.
- **Bunny Stream Multi-Tier Video Libraries** (`Crewcut/supabase/functions/_shared/bunny.ts`):
  - `free`: Library `799212` (`ccpzfree1.crewcut.in`)
  - `starter`: Library `799213` (`ccpzstarter1.crewcut.in`)
  - `plus`: Library `799214` (`ccpzplus1.crewcut.in`)
  - `studio`: Library `799215` (`ccpzstudio1.crewcut.in`)
  - Standard encoding is used across all tiers.
  - Bunny webhook endpoint: `https://sobbjbnalljbqifzcqcf.supabase.co/functions/v1/bunny-webhook`.
- **Payments & Accounting**: Razorpay INR checkout (with 2.36% gateway fee computed in `src/lib/plans.ts`), GST currently exempt/disabled under ₹20L threshold (`gstEnabled: false` in invoice config), sequential `CC/{FY}/{SEQ}` PDF invoices stored in private `invoices` bucket.
- **Transactional Email**: Resend (`notifications@notifications.crewcut.in`, `feedback@...`, `uploads@...`).
- **Bot Defense & Analytics**: Cloudflare Turnstile + honeypot on public review commenting; PostHog proxied via `/ingest`.

---

## 3. Existing NLE Hooks in `Crewcut`

The main app already includes initial NLE plugin support across:
1. [`supabase/migrations/20261104193000_api_keys_and_plugin_auth.sql`](file:///C:/Users/jigne/Projects/Crewcut/supabase/migrations/20261104193000_api_keys_and_plugin_auth.sql) — `public.api_keys` table and RLS.
2. [`supabase/migrations/20261111000000_redesigned_pricing_quotas_and_nle_gating.sql`](file:///C:/Users/jigne/Projects/Crewcut/supabase/migrations/20261111000000_redesigned_pricing_quotas_and_nle_gating.sql) — Updated plan quotas (5 / 25 / 75 / 150 GB) + initial NLE gating on `api_keys` INSERT (superseded for Starter by `20261114003000`).
3. [`supabase/migrations/20261114003000_allow_starter_plan_plugin_api_keys.sql`](file:///C:/Users/jigne/Projects/Crewcut/supabase/migrations/20261114003000_allow_starter_plan_plugin_api_keys.sql) — Allows `starter`, `plus`, and `studio` profiles to create API keys for the Adobe plugins.
4. [`supabase/functions/nle-plugin/index.ts`](file:///C:/Users/jigne/Projects/Crewcut/supabase/functions/nle-plugin/index.ts) — `get-context`, `get-or-create-review-link`, `mark-uploaded`, `get-comments` / `sync-markers` (allows `starter`, `plus`, `studio`).
5. [`supabase/functions/upload-sign/index.ts`](file:///C:/Users/jigne/Projects/Crewcut/supabase/functions/upload-sign/index.ts) — Accepts `x-crewcut-api-key` / `Bearer cc_live_...`, enforces paid-plan (`starter` / `plus` / `studio`) gate & owner quota, creates Bunny video + `videos` row + pre-created 9-char `review_links` token.
6. [`src/lib/api/apiKeys.ts`](file:///C:/Users/jigne/Projects/Crewcut/src/lib/api/apiKeys.ts), [`src/components/account/CreateApiKeyModal.tsx`](file:///C:/Users/jigne/Projects/Crewcut/src/components/account/CreateApiKeyModal.tsx), [`src/components/account/AccountView.tsx`](file:///C:/Users/jigne/Projects/Crewcut/src/components/account/AccountView.tsx), [`src/lib/plans.ts`](file:///C:/Users/jigne/Projects/Crewcut/src/lib/plans.ts), [`src/components/pricing/PricingView.tsx`](file:///C:/Users/jigne/Projects/Crewcut/src/components/pricing/PricingView.tsx), [`src/components/billing/BillingView.tsx`](file:///C:/Users/jigne/Projects/Crewcut/src/components/billing/BillingView.tsx), [`src/components/pricing/UpgradeModal.tsx`](file:///C:/Users/jigne/Projects/Crewcut/src/components/pricing/UpgradeModal.tsx).

---

## 4. Known Cross-Repo Drift (Do Not Copy Stale Values)

1. **Storage Quotas & Pricing Copy**:
   - **Authoritative current code**: `Crewcut/src/lib/plans.ts` — pricing per **workspace** with **unlimited users & projects**: **Free ₹0 (5 GB, 10 GB silent delivery cap, no Adobe plugin), Starter ₹199/mo (`₹1,999/yr`, 25 GB / 50 GB silent delivery cap, Adobe plugin), Plus ₹499/mo (`₹4,999/yr`, 75 GB / 150 GB silent delivery cap, Adobe plugin), Studio ₹999/mo (`₹9,999/yr`, 150 GB / 300 GB silent delivery cap, Adobe plugin)**.
   - **Stale docs** in `Crewcut/docs/PRD.md`, `Crewcut/docs/Brain.md`, `Crewcut-docs`, and `crewcut-admin/docs/PRD.md` should be checked against the current `5 / 25 / 75 / 150 GB` workspace numbers. Always follow `plans.ts` & current Team Workspaces migrations.
2. **Domain Migration (`beta.crewcut.in` -> `app.crewcut.in`)**:
   - `app.crewcut.in` is now the default `APP_ORIGIN` in `Crewcut` Edge Functions (`upload-sign`, `nle-plugin`). The plugin stores base URLs as configurable settings, migrates legacy `https://beta.crewcut.in` links to `https://app.crewcut.in`, and prefers `reviewUrl` returned from the API.
3. **Closed-Beta Copy in `crewcut-legal` vs Public App**:
   - `crewcut-legal` and `crewcut-landing` describe closed-beta waitlist/15 GB complimentary beta rules; the plugin itself should only reflect live authenticated workspace quota returned by `nle-plugin`.
4. **Docs Update Opportunity Later**:
   - Once the plugin ships, `Crewcut-docs` (`docs.crewcut.in`) will need a dedicated **Adobe Premiere Pro & After Effects Plugin** guide (installation, API key linking, export presets, marker sync). Not needed before plugin code exists.
