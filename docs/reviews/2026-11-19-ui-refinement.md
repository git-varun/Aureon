# UI refinement — 19 November 2026

Purpose: make the existing personal research workspace easier to navigate and read without replacing its AI, portfolio or provider flows.

Design skill: `/Users/rishav/.claude/plugins/marketplaces/claude-plugins-official/plugins/frontend-design/skills/frontend-design/SKILL.md`.

## Direction

Retain the established dark palette and gold accent. Use graphite canvas (#0e131a), raised surfaces (#171e27), clear borders (#344050), high contrast text (#f4f5f7), secondary text (#b0b7c3) and gold (#d4b888). Retain Satoshi headings, Inter interface text and monospace financial values. Avoid new dependencies, decorative graphics and invented portfolio values.

Layout: navigation rail | search and page actions | page heading | task-specific content. Mobile: compact header and full-width search, stacked content, existing bottom navigation. Use fewer nested surfaces and keep details available through progressive disclosure.

## Changes

- Sidebar collapses to a labelled icon rail; preference survives reload. Navigation remains accessible with tooltips and current-page state.
- Watchlists use a bounded list navigator and a responsive detail panel rather than a negative-margin, fixed-height scrolling workspace. Empty state offers a direct creation action. Creation and edit dialogs reuse the shared focus trap, Escape and focus-restoration behavior.
- Decisions use a consistent heading and horizontally scrollable accessible tabs with Arrow/Home/End navigation. Each view explains its purpose; generation remains available in Recommendations and Signals, with Briefings and all history views retained. Removed the repeated feed counter row; filters have accessible labels.
- Dashboard setup offers import, transaction entry, supported source guidance and AI research. Existing valuation charts, progress and research activity adapt to mobile widths.
- Market coverage is compact, with source dates and service status retained behind one disclosure.
- Top-bar controls wrap on narrow screens. Settings uses a full-width mobile section selector instead of squeezing forms beside a fixed navigation panel.
- Scoped styles preserve the existing application identity, visible focus and reduced-motion preferences.

## Verification

Production frontend build and changed-file ESLint checks passed. All 59 browser regression tests passed (2.2 minutes), including the new sidebar, dialog and tab interactions. Added interaction coverage for persistent sidebar state, watchlist dialog validation/focus restoration, Decisions keyboard navigation, dashboard mobile setup/chart controls, market disclosures and mobile Settings forms.

Visually reviewed the running application at desktop size and 390 × 844. Corrected clipped top-bar controls and the narrow mobile Settings form during review. Screenshots: `/Users/rishav/Documents/ChatGPT/Aureon/review-evidence/design-refinement/`, including `watchlists-desktop.png`, `watchlists-mobile.png`, `decisions-mobile.png` and `decisions-collapsed-sidebar.png`.

The native portfolio remains the new imports-pending portfolio. Financial calculations, connector credentials, stored source records and missing historical data are outside this presentation change. No real AI generation or statement import was triggered for visual testing.
