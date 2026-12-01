---
name: Fiscus
colors:
  background: '#eef2ef'
  surface: '#fffefa'
  surface-container: '#e9eeea'
  on-surface: '#202a25'
  on-surface-variant: '#506159'
  outline-variant: '#d7e0da'
  primary: '#235746'
  on-primary: '#ffffff'
  primary-container: '#dcebe3'
  error: '#ae3f3d'
  income: '#216b51'
typography:
  headline-md:
    fontFamily: 'System UI'
    fontSize: 22px
    fontWeight: '650'
  body-md:
    fontFamily: 'System UI'
    fontSize: 14px
    lineHeight: 1.5
  label-md:
    fontFamily: 'System UI'
    fontSize: 12px
    fontWeight: '600'
rounded:
  DEFAULT: 14px
  controls: 9px
  panels: 20px
spacing:
  unit: 4px
  compact: 8px
  normal: 16px
  generous: 24px
---

# Fiscus design system

## 1. Visual theme and atmosphere

A quiet personal ledger with soft paper surfaces, deep green ink, and dense information arranged on clear baselines. Prioritize the current period, the balance, and the next action on each screen. Use the green balance surface once per view to establish hierarchy.

## 2. Color palette and roles

The pale canvas separates work areas. Paper surfaces hold forms, chat and statement rows. Muted green-grey labels carry secondary detail. The dark green accent identifies primary actions and selected controls. Red and green communicate expenses and income alongside sign, text and position.

## 3. Typography rules

Use the platform sans-serif stack with native CJK fallback. Give headings compact tracking and allow full bilingual labels to wrap. Use equal-width digits for amounts and dates with right-aligned currency in transaction rows.

## 4. Component styles

- Use compact rectangular controls with a visible focus outline and roomy touch targets. Selected tabs use a pale green fill.
- Frame the desktop conversation and ledger as two asymmetric work areas. Preserve the shape and alignment of chat bubbles, with status text inside the existing composer and reply patterns.
- Place net balance first in visual hierarchy. Group the expense, income and daily expense figures below it. Connect trend chart labels to their existing bars.
- Use thin separators and sticky dates in the transaction list. Show grouped expenses with the same icons, avatars and amount alignment as ordinary rows.
- Keep a single scroll area in category dialogs with the heading and close control visible. Use the same paper surface and corner scale for manual entry and subscription forms.

## 5. Layout principles

Use a 4 px spacing unit. Desktop uses an asymmetric grid bounded at 1440 px. Mobile retains the single-view layout and safe-area-aware bottom navigation. Keep icon buttons at a comfortable touch size, with compact inline controls where space is constrained. Preserve keyboard navigation and reduced-motion support.

## 6. Stitch generation notes

Generate a mobile and desktop personal ledger with the existing Conversation, Activity and Insights navigation. In Activity, place the net balance above incoming and outgoing totals, followed by date-grouped transactions. In Insights, provide one period selector, an asymmetric balance summary, the ranked category list and a trend chart. Use transaction data placeholders in prototypes. Preserve all available actions and their existing labels.
