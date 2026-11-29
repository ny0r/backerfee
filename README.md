# Backer Fee Assistant

A responsive, browser-only calculator for discounted backer fees and customer-ready notes.

## Features

- Live fee calculation while typing — no Calculate button required in Single mode
- Automatic customer-note generation from the current calculation
- Editable single-mode note; batch note is read-only
- US dollar formatting
- Discount presets (10%, 15%, 20%, 25%, 30%) plus one saved custom preset
- Input validation with accessible error states and 0–100% discount clamping
- Single/Batch workflow with dynamic batch rows and simultaneous calculation
- Copy All Notes using the same existing customer-note format
- Reset with an Undo snackbar
- Reset and Escape-key support
- Exact-format clipboard copying
- Minted Financial Adjustment card with an editable Amount, editable tax rate (default 7.75% estimate) rounded to cents, Subtotal, and Total Adjustment
- Include Tax can be switched off; tax, subtotal, and total recalculate live as Amount or Shipping Adjustment changes
- Locally persisted Shipping Adjustment and copyable Minted Amount and Total Adjustment
- Animated result count-up with reduced-motion fallback
- Active preset state with `aria-pressed`
- Copy success feedback
- Light/dark theme with saved preference and animated icon
- Friendlier empty states
- Local persistence using `localStorage`
- Runs locally in the browser; no server or database is required
- Reduced-motion support
- Safe DOM-based history rendering
- Pure calculation utilities with automated Node tests and script syntax checks

## Formula

- Discount Amount = Original Price × (Discount ÷ 100)
- Final Backer Fee = Original Price − Discount Amount
- Amount normally follows the Final Backer Fee, but can be edited directly; confirm actual tax and total in Minted before copying the customer note
- Tax = Amount × Tax rate (editable, default 7.75% estimate), rounded to the nearest cent
- Subtotal = Amount + Tax
- Total Adjustment = Subtotal + Shipping Adjustment

## Test

```bash
npm test
```

## Deploy

The site is published via GitHub Pages at https://ny0r.github.io/backerfee/. Pushes to `main` automatically run the `.github/workflows/pages.yml` workflow, which tests and deploys the static site. GitHub Pages must use **GitHub Actions** as its build and deployment source.

The site can also be deployed on Vercel from the repository root. No build step, server, or database is required. `vercel.json` sets security headers (including a Content Security Policy) and long-lived caching for the self-hosted fonts.

## Offline and install

The app is an installable web app. A small service worker (`sw.js`) caches the app files so the calculator opens offline. It loads from the network first, so a new deploy is picked up right away; bump `CACHE` in `sw.js` when you add or rename files in its `SHELL` list. Poppins is self-hosted in `fonts/` (Latin subset, SIL Open Font License).

## V3 productivity tools

Open Productivity tools & settings below the calculator. Paste a price and discount (e.g. `100, 20%`) or one named card per line (e.g. `Holiday, 49.99, 15%`). Multi-row imports append to Batch. Existing single and batch drafts are retained locally, and the last selected mode is restored. URL parameters take priority over the single draft.

Alt+P opens Smart Paste; Alt+Q cycles through confirmed single-mode Amount, Tax, Total and Note; Ctrl/Cmd+Enter copies the active mode's note subject to its existing confirmation guard. Compact layout, mascot visibility, multiple discounts, single-mode templates and up to 100 manually saved confirmed single calculations are stored locally. Templates require {fee} and {taxStatement}; {discount} is optional. History supports search, restore, removal and CSV export. Recheck restored values against the actual order. Never store customer information in templates or history.

## V3.1 stability upgrades

Use Tools to jump to productivity settings. Arrow Left/Right, Home and End switch calculation tabs; Escape closes the tools panel when focus is inside it. Export preferences as JSON and restore them using the file picker. Backups contain display preferences, saved presets, note templates and rate preferences, not history or order drafts. Active calculations are not replaced on restore; tax rate changes are skipped when calculations are active.

CI checks the current package version against the visible notifier and service-worker cache version. The browser suite includes Chromium, Firefox and WebKit, offline reloads, keyboard and backup checks. Lighthouse and axe accessibility reports are uploaded as CI artifacts; automated results are not a substitute for manual accessibility conformance testing.
