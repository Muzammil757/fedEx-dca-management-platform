# RecoverIQ design spec: "Private Bank" (v0.8.0)

Approved on 23 Dec 2026. The reference screens are in `docs/design/screens/` (Login, Dashboard, Cases, Case detail, Allocation dialog). Match them closely; where a page has no reference screen, apply the same system.

## Principles
- Light theme only: cream and deep green. No dark mode.
- Calm, premium, data-dense. Colour carries meaning; everything else is neutral.
- Gold is an accent, used sparingly: the logo, the active-tab underline, the active nav dot, the engine's recommendation. Main buttons are deep green.
- No gradients, no glassmorphism, no emoji, no decorative sparklines or invented badges.

## Colour tokens
| Token | Hex | Use |
|---|---|---|
| `sidebar` | #0F2A22 | Sidebar and login left panel |
| `sidebar-active` | #1B3D32 | Active nav item background |
| `sidebar-text` | #9DB5AA | Nav text; active item text #F4EFE3 |
| `canvas` | #F6F2E9 | Page background |
| `header` | #FBF8F1 | Top bar |
| `panel` | #FFFDF8 | Cards, tables, dialogs, inputs |
| `border` | #E6DFCF | Card borders; row dividers #EFE9DC; input borders #D8CFBB |
| `ink` | #14261F | Primary text |
| `muted` | #6E6A5E | Secondary text and labels |
| `gold` | #B08A3E | Accent fills and lines; gold TEXT on light backgrounds uses #7E5F22 (contrast) |
| `primary` | #0F2A22 bg, #F4EFE3 text | Main buttons |
| `id` | #1F4D3E | Case numbers (monospace) |

Status pairs (background / text):
| Meaning | Background | Text | Dot / bar |
|---|---|---|---|
| Critical, breached, danger | #F5E4DF | #7A2819 | #9A3324 |
| High, at risk, warning | #F6EBD3 | #6E4E10 | #8A6418 / #B08A3E |
| Medium, on track, success | #E6F0EA | #1F5A3D | #1F6B47 |
| Low, neutral | #EEEBE3 | #55524A | #9DB5AA |
| Engine recommendation | #F8F0DD, border #E5D3A8 | #5C4416 | #B08A3E |
| Alert strip (breaches) | #F8EAE5, border #E8C9BF | #6F2416 | #9A3324 |

## Type
- Headings, page titles and big figures: **Source Serif 4**, weight 400 (via `next/font/google`).
- UI, tables, labels: **IBM Plex Sans** 400/500/600.
- Case numbers: monospace.
- Sizes: page title 34px; section title 20px serif; KPI figures 34px serif; body 14–15px; labels 12–13px. Numbers use tabular figures.
- Labels like "WEDNESDAY, 23 DECEMBER" and table headers: 12px, uppercase, letter-spacing 0.04–0.08em, muted.

## Shape and spacing
- Radius: cards 12px, buttons and inputs 8px, pills 999px, status tags 6px.
- Borders 1px; no heavy shadows (dialogs only: a soft deep-green shadow).
- Page padding 28px/32px; gaps 14–22px; buttons and inputs 42–48px tall; touch targets ≥ 44px on mobile.

## Components
- **Sidebar**: deep green, logo at top (rising-arc icon in a 28px gold-outlined square + "RecoverIQ" in serif), nav items 40px tall, active item = #1B3D32 background + gold dot. Role-based items stay as today.
- **Header**: #FBF8F1 bar with bottom border, search field, notification bell (badge #9A3324), avatar + name + human role label (Enterprise Admin / DCA Manager / DCA Agent).
- **KPI tile**: panel card, muted label, serif figure, one-line note (green only for a real positive change).
- **Metric strip**: one card split into cells with dividers, serif 22px values.
- **Tables**: panel card, uppercase muted headers, row dividers #EFE9DC, numbers right-aligned, nowrap on IDs, amounts and pills; selected row #FBF6EA; wide tables scroll horizontally inside the card.
- **Priority pill**: label + score ("Critical 93") in the status pair colours.
- **SLA status**: coloured dot + text.
- **Workflow status**: outlined tag (#E0D8C6 border).
- **Progress bars**: 5–6px, track #EFE9DC; recovery bar green ≥70%, gold 45–69%, brick below.
- **Buttons**: primary (deep green), secondary (panel + #D8CFBB border), danger-outline (brick text, #E8C9BF border), ghost (no border).
- **Tabs**: segmented control on #EAE3D3 for filters; underline tabs (gold 2px) inside cards.
- **Dialogs**: panel, 14px radius, overlay #59615C-ish dim, title in serif.
- **Empty / loading / error states**: every list and chart. Loading = skeleton blocks in #EFE9DC; empty = short sentence + optional action; error = brick alert with Retry.

## Login page
Split screen. Left (deep green): rising-arc logo + "RecoverIQ", headline "Every overdue account, with a clear owner." (serif 48px), gold 48px rule, the line "One platform for enterprises and their collection agencies: data-driven allocation, enforced service levels and a complete audit trail.", footer "ALLOCATE · ENFORCE · AUDIT"; a huge faint serif "R" (gold, ~8% opacity) in the lower right. Right (cream): "Sign in" (serif), "Choose how you work with RecoverIQ", segmented role tabs (Admin / DCA manager / DCA agent), email and password with icons, "Forgot password?" link, role-mismatch message as a brick alert, primary button "Sign in as <role>", and "Secured with role-based access and a full audit trail". No demo numbers, no passwords on the page. On mobile the left panel shrinks above the form.

## Formatting (already in the app, keep using it)
₹ with lakh notation (₹5.8L, ₹1,60,000), percentages to one decimal, dates like "21 Dec 2026".
