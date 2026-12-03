# Member mockup UI review

Reviewed 28 November 2026. Scope is the standalone HTML prototype and its nine screens, not the connected tenant or member applications.

The direction remains a compact cooperative banking interface. Navy establishes balance hierarchy, blue marks actions and selection, and white records sit on a pale background. IBM Plex Sans provides firm, readable numerals. ENERGY 1 / RHYTHM 3 / MOTION 1. Repeated balance typography and account identity provide the visual motif; records, forms, conversations and event tickets retain distinct compositions.

## Changes and verification

| Screen | Corrections | Browser evidence |
| --- | --- | --- |
| Beranda | Removed emoji, floating assistant and unsupported savings advice. Added real balance masking and semantic action buttons. | Hide/show masks and restores all three amounts. Setor, Tarik and Angsuran open relevant preview details. Simulasi opens savings. |
| Simpanan | Replaced fixed projections with a working target calculator. Added transaction references and detail dialogs. | Rp 15 million target with Rp 500,000 monthly contributions takes 26 months from Rp 2.45 million. Rp 3 million takes two months. Zero contributions show validation. Transaction detail opens and closes. |
| Pinjaman | Distinguished outstanding principal from original principal. Added a flat-interest calculator and payment breakdown. | Rp 7.5 million over 12 months at the illustrative 10% annual flat rate yields Rp 687,500 per month. Zero tenure shows validation. Payment opens the principal/interest breakdown. |
| Asisten | Removed security and server-calculation claims. Fixed covered Send button, input clearing and busy state. | Typed question sends and clears. Reply appears with the sample installment. Enter activates a suggested question. Loading text appears. Source link opens savings. Send remains above navigation in portrait and landscape. |
| Kegiatan | Replaced fake QR with an explicitly illustrative ticket. Added category filtering, calendar export and confirmed local cancellation. | Workshop filters correctly. RAT shows an empty state. Calendar downloads an ICS file. Cancellation changes the sample ticket only after confirmation. |
| Pengurus | Reconciled borrower counts, ratio and aging buckets. Labelled chart values and sample data. | Four chart values visible. Aging shows all four ranges. Reminder opens a draft without sending. Report opens the matching summary. |
| Komunitas | Removed decorative imagery and false verification marks. Added working category filters and local reaction state. | Like increments and changes pressed state. UMKM filters. Umum shows an empty state. Comments, sharing, reporting and help explain their preview scope. |
| Notifikasi | Fixed mark-all-read on already-read notifications. Added category filters. | Mark-all removes unread indicators and disables itself. Transactions filter correctly. No JavaScript error. |
| Profil | Preserved account identity and grouped relevant destinations. | Security and help open explanatory dialogs. Management example and notification routes open. |

## Delivery gate

- Hard Gate: PASS within the HTML prototype scope. Native buttons, named inputs and landmarks; known routes and visible demo labels; no fabricated security promises or functioning-QR claims. Empty categories, calculator errors and assistant loading have visible states. No horizontal page overflow across all nine screens at 320px. Keyboard Enter and dialog Escape checked.
- Purpose Gate: PASS. Navy balances establish hierarchy; blue actions and selected navigation guide use. Decorative emoji, repeated arrows, floating assistant and fake QR were removed. No new external runtime dependency was added.
- Liveliness: PASS. The existing palette and firm typography remain. Balance panels, transaction records, forms, chart and ticket have content-specific hierarchy; the interface uses no decorative motion.
- Craft: PASS for the recorded scenarios. Browser checks at 375px portrait, all routes at 320px, and assistant at 812×375 landscape. No console errors in the observed session. Calculator self-checks cover normal values, reached targets, rounding up months and invalid numeric inputs. HTML checks cover language, field labels, named buttons and placeholder links.

Measured text/background contrast pairs: navy/white 16.36:1, slate/pale background 7.07:1, blue/white 6.24:1, blue/pale cyan 5.49:1, red/white 6.50:1, brown/pale amber 6.61:1. This palette check does not replace a complete accessibility audit.

Run the arithmetic checks with `node docs/member-app/tests/calculators.cjs`.

## Limits

This is a design prototype with fictional data. Payment, account security, messaging and real QR check-in are not connected. Example changes reset on reload. Real iOS/Android browsers, screen readers and backend authorization were not tested. The external Google Font falls back to the system sans-serif if unavailable.
