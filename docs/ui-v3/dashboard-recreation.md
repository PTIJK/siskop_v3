# Recreate the SISKOP Beranda dashboard

Beranda is the landing page for staff running a cooperative. A staff member should be able to answer two questions on arrival. What needs a decision today? How are savings, loans, membership, and repayments doing? Keep that reading order when the layout collapses to a phone.

## Compose the page

Use the existing workspace shell. On desktop, the white sidebar is 248 px expanded or 72 px as an icon rail. A sticky 60 px top bar holds search, unit selection when available, quick actions, notifications, and the account menu. Below 901 px the sidebar becomes a drawer. Give the main content a maximum width of 1500 px, 22 px top padding, and horizontal padding of 1 rem, increasing to 1.5 rem at 901 px.

Use this arrangement at viewport widths of 1181 px and above. Read each row from left to right.

| Row | Left | Right |
| --- | --- | --- |
| Header | **Beranda**, then “Yang perlu diputuskan hari ini, lalu ringkasan keadaan koperasi.” | Identity verification badge when verified |
| Daily overview, 5∶7 split | **Perlu perhatian hari ini**, with the highest-risk task first | Four metric cards in a 2×2 grid, then the 12-month **Pencairan dan angsuran** trend across both columns |
| Market operations, when available | Three equal cards across the row for today's deposits, unverified batches, and arrears | |
| Loan review, equal halves | Loan collectibility (KOL) distribution | **Rekomendasi**, a short list of observations with severity icons |
| Financial health | Three equal cards across the row for own capital, nonperforming loans (NPL), and loan-to-deposit ratio (LDR) | |
| Compliance | Loan concentration (BMPP), two thirds of the row | Public audit threshold, one third |
| Historical detail, equal halves | **Modal sendiri**, line chart | **Arus bersih simpanan**, bar chart with a zero baseline |
| Final row | **Anggota baru per bulan**, bar chart with whole-number ticks | |

Keep 1.25 rem between major sections, 1 rem between panels, and 0.75 rem between metric cards. Below 1181 px, stack the daily overview, loan review, and historical charts in reading order. The metric grid keeps two columns down to 520 px. The market row switches to three columns at 640 px, health and compliance at 768 px. Below their respective breakpoints, use one column.

## Match the visual style

Use Manrope with a system sans-serif fallback. The root font size is 106.25% (17 px at the usual browser setting). Keep the canvas pale, with flat bordered cards and dark navy text. The counts, balances, and action labels should draw the eye before the icons.

| Element | Specification |
| --- | --- |
| Page title | 28 px, weight 800, line height 1.15, letter spacing −0.02 em. Description 15 px in muted text. |
| Standard panel | 1 px border, 16 px corner radius, 18 px padding. Default panel title 17 px, weight 800. |
| Attention panel | 20 px outer radius, 18 px padding. Each task has its own 14 px rounded border, tinted count tile, severity word, short explanation, and outlined action. |
| Metric card | Left-align a muted 14.5 px semibold label, then a 26 px extra-bold tabular value. Add 13.5 px context beneath it when available. Place an 18 px Lucide icon in a pale circular tile at the upper right. |
| Charts | Thin horizontal dashed grid lines, 11 px axis labels, compact axis values, full amounts in tooltips. Draw disbursements as a solid line and repayments as a dashed line. Label both at the right edge and provide the table toggle. |

Use these CSS values for the default themes. The application exposes them as semantic variables so the whole page switches together.

| Role | Light | Dark |
| --- | --- | --- |
| Canvas | hsl(220 43% 97%) | hsl(226 42% 8%) |
| Card | white | hsl(226 36% 11%) |
| Main text | hsl(226 76% 18%) | hsl(214 32% 95%) |
| Supporting text | hsl(215 19% 35%) | hsl(214 20% 72%) |
| Border | hsl(216 24% 86%) | hsl(226 24% 21%) |
| Focus ring | hsl(216 100% 43%) | hsl(196 92% 58%) |
| Chart lines, first / second | hsl(226 76% 18%) / hsl(196 92% 52%) | hsl(196 92% 58%) / hsl(213 100% 64%) |

## Make each number and action meaningful

- Place **Total simpanan** and **Pinjaman aktif** on the first metric row, then **Jumlah anggota** and **Angsuran bulan ini**. Show the equity and withdrawable portions beneath savings, a month-over-month member delta when it changes, and last month's amount beneath repayments. Use Indonesian number formatting and compact rupiah values. Expose the full monetary amount in the accessible label and tooltip.
- Make the whole metric card keyboard-operable. Savings opens savings, membership opens members, and both lending metrics open loans. Keep a visible focus ring. Unit selection updates the summary, growth, capital, and loan-quality data.
- Show the first four attention items and put the remainder behind “Lihat … hal lainnya”. Pair color with “Mendesak”, “Perlu ditinjau”, or “Info”. Give each task a specific action leading to its relevant workflow.
- Use three distinct attention states. Show skeleton rows while loading, “Ringkasan belum bisa dimuat.” with a **Coba lagi** button on failure, and “Tidak ada yang perlu ditindaklanjuti hari ini.” when the queue is empty.
- Render KOL as a horizontal segmented bar with a text breakdown below. Show an explanatory empty state when there are no active loans. Show the market cards only when market data is available. Respect role and subscription checks when building the queue.

## Check the recreation

At 390 px, read the page top to bottom and activate a task without horizontal scrolling. At 1024 px, expect a desktop sidebar, stacked overview, and two-column metric grid. At 1440 px, expect the attention queue beside the metrics and trend. Switch themes, tab through the actions, and switch the trend to its table. Confirm the month and exact amount agree between the tooltip and table.

## Reference files

- [Dashboard composition and data](../../apps/frontend/src/pages/dashboard/DashboardPage.tsx)
- [Workspace shell](../../apps/frontend/src/components/layout/AppLayout.tsx) and [theme tokens](../../apps/frontend/src/index.css)
- [Metric card](../../apps/frontend/src/components/shared/StatCard.tsx), [attention queue](../../apps/frontend/src/pages/dashboard/AttentionPanel.tsx), and [trend chart](../../apps/frontend/src/pages/dashboard/TrendChart.tsx)
