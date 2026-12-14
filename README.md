# Skinny Diary

Small local-first calorie and protein tracker foundation.

## Run locally

```bash
npm install
npm run dev
```

Open the local URL in a browser. The current foundation uses mock food data and browser `localStorage`, so it can be tested without API keys, a backend, or a production build.

## Included in this foundation

- Daily summary for calories and protein
- Breakfast, Lunch, Dinner, and Snack sections
- Local add/remove behavior using demo food
- Settings for calorie and protein goals
- Local persistence across refreshes
- Responsive mobile-first styling
- Optional local USDA API-key setting with an explicit key-test action
- Dedicated add-food screen with meal selection and submit-only USDA search
- Previously used foods shown first with a `USED BEFORE` label
- Gram-only food editing with live calorie/protein recalculation
- Camera barcode scanning that opens the product edit screen after lookup

IndexedDB persistence and PWA packaging are intentionally left as the next implementation steps. The current USDA/Open Food Facts integrations use direct browser requests and have no application-owned proxy.
