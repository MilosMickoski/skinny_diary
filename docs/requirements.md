# Calorie Tracker — First Release Requirements

**Status:** Draft requirements for implementation  
**Date:** 2026-12-14

## 1. Product scope

Calorie Tracker is a simple, local-first calorie and protein tracker for iPhone users. It is an installable Progressive Web App (PWA), opened in Safari and optionally added to the iPhone Home Screen.

The first release supports one user on one device. It stores goals and the active daily log in browser storage, such as IndexedDB. It has no user account, application-owned backend, proprietary database, cloud storage, or synchronisation service.

### Out of scope

- User accounts, sign-in, or multiple profiles
- Cloud backup, synchronisation, or a custom application backend
- App Store submission or a native iOS application
- HealthKit or Apple Health integration
- Push notifications, reminders, or background alerts
- Detailed micronutrients beyond calories and protein
- Recipes, meal plans, or recipe-level aggregation
- Social sharing
- Advanced analytics, reports, or historical charts (a compact previously-used-food index is in scope)
- Subscription or payment features

## 2. Main screen and daily log

The main screen represents the current calendar day according to the device's local timezone.

It contains, in this order:

1. A summary showing only calories consumed/goal and protein consumed/goal.
2. Four meal categories: Breakfast, Lunch, Dinner, and Snack.

Each category shows its food entries and a simple subtotal for calories and protein. The first release does not show additional nutrients on the main screen.

### Acceptance criteria

- On opening the PWA, the main screen loads the locally stored goals and the active log for the device's current local date.
- All four categories are available for adding food.
- A category displays its entries and a calorie/protein subtotal.
- Adding, editing, or removing an entry updates the category subtotal and top summary immediately.
- An empty category has a clear affordance to add food.

## 3. Food entry

An entry must contain, at minimum:

- Food name
- Source identifier, when available (USDA FDC ID or Open Food Facts barcode)
- Quantity
- Serving amount and serving unit or an equivalent basis for calculation
- Calories for the entered quantity
- Protein for the entered quantity
- Meal category

The stored entry must preserve the nutrition values used at the time it was added, so a later source-data change does not silently change today's log. Values may be rounded for display, but calculations must use consistent numeric values.

### Search/add flow

1. The user chooses Add food. The dedicated Add food screen defaults to Breakfast and lets the user choose Breakfast, Lunch, Dinner, or Snack.
2. The user searches by food name against USDA FoodData Central. A request is sent only after Enter or an explicit search action.
3. The app displays result names with basic quantity/calorie information. Previously tracked foods appear first and carry a `USED BEFORE` tag.
4. The user selects a result to open a dedicated food-edit screen.
5. The user edits quantity in grams. Calories and protein update immediately from the source values.
6. The user confirms Add. The entry appears in the selected category and contributes to the summary.
7. The user can remove the entry from the category.

If a result does not provide usable calorie or protein data, it must not be added without an explicit, in-scope product decision for manual nutrition entry.

### Acceptance criteria

- A user can search USDA foods, select a result, set a quantity, and add it to the selected category.
- The Add food screen defaults to Breakfast and allows changing the destination meal.
- Search does not send requests while the user types.
- A user can open a result, edit quantity in grams, and see calories/protein update immediately.
- A user can remove an entry.
- Search failure, no results, unavailable nutrition data, and rate-limit responses show an understandable recovery message without losing the current log.

### Previously tracked foods

The app maintains a local index of foods previously added to a log. Matching previously tracked foods appear in a `Recent` section and filter locally on each search-field keystroke; this local filtering must not send USDA requests. The index stores only the food identity and nutrition basis needed to reopen the edit screen; it is not a reporting or historical-chart feature.

### Acceptance criteria

- Adding a food records it in the local previously-used index.
- A later matching search places the previously used food before new results and marks it `USED BEFORE`.
- Selecting a previously used food opens the same gram-based edit screen as a new result.

## 4. Barcode flow

The dedicated Add food screen provides two equivalent ways to supply a packaged-product barcode:

- Scan a barcode using a browser-supported camera flow, subject to iPhone Safari permissions and device support.
- Enter a barcode manually.

The app looks up the barcode using Open Food Facts. When a product is found, the app automatically opens the dedicated food-edit screen. The user reviews the product name, enters quantity in grams, sees live calories/protein, and adds it to the chosen meal category. If scanning is unavailable or denied, manual barcode entry remains available on the scanner screen.

### Acceptance criteria

- A valid manually entered barcode can be looked up through Open Food Facts.
- A supported iPhone can scan a barcode after the user grants camera permission.
- A successfully decoded barcode automatically opens the product's gram-based edit screen.
- A missing product, missing calorie/protein values, invalid barcode, denied camera permission, network failure, and API rate-limit response are handled with a clear message and a manual-entry/search fallback where applicable.
- The product's barcode/source identity and the nutrition values used for the entry are stored locally with the entry.

## 5. Summary

The top-of-screen summary shows only:

- Calories consumed and daily calorie goal
- Protein consumed and daily protein goal

Consumed totals are the sum of the current day's entries across all four categories. The summary must update immediately after add, edit, or remove operations and after a goal change.

### Acceptance criteria

- Calories consumed equals the sum of all current-day entry calories.
- Protein consumed equals the sum of all current-day entry protein values.
- The two goal values shown are the current locally stored goals.
- No additional nutrient or analytics cards are required for release one.

## 6. Settings

Provide a Settings tab with controls for:

- Daily calorie goal
- Daily protein goal
- Optional personal USDA FoodData Central API key

Goals and the optional USDA key are stored locally and remain available after the PWA is closed and reopened. Inputs must reject or clearly correct invalid values such as blank, negative, or non-numeric goals.

The USDA key must not be bundled as an application credential or sent to an application-owned server. The UI must explain that local browser storage does not make the key impossible to inspect: the key is necessarily available to the browser at runtime and is sent directly to USDA when the app makes USDA API requests.

### Acceptance criteria

- A user can view and change both goals without an account.
- Saving a goal persists it locally.
- Reopening the PWA restores the saved goals.
- The main-screen summary reflects changed goals immediately after saving.
- A user can enter, save, replace, and remove an optional USDA API key locally.
- The app does not display the saved key in plain text by default, sync it, log it, or send it to an app-owned service.
- Settings clearly state that the key is only sent to USDA for USDA requests and is not a browser-proof secret.

## 7. Local-date reset and timezone behavior

The app must use the device's current local calendar date, not a server clock. Because a browser cannot be assumed to run at midnight, the app must evaluate the date whenever it is opened, resumed, or brought back to the foreground, as well as when the active screen initializes.

The active log stores the local date for which it was created. If that stored date is earlier than the device's current local date, the app must start an empty log for the current date. To prevent accidental loss during rollover, the previous active log may be retained in a single local recovery slot until the next rollover; this slot is not presented as a full day-by-day history feature. The separate previously-used-food index is retained for search convenience.

Timezone changes are handled conservatively:

- The current device-local date is authoritative on each check.
- If the local date has not changed, keep the active log unchanged.
- If the local date differs, treat it as a new day and do not merge entries across dates.
- The app must not attempt to infer travel, daylight-saving transitions, or the user's intended food date.

If a device clock is moved backwards to an earlier date, the app must not delete the current active log. It should retain the current active log and expose the behavior as an unresolved UX decision for implementation/testing; the first release must at minimum avoid destructive replacement based only on a backward clock change.

### Acceptance criteria

- Opening the PWA after midnight creates/displays a new empty log for the new local date.
- Resuming or reopening after suspension performs the same date check.
- The check does not require network access or a server timestamp.
- A timezone change that changes the local date starts a separate empty current-day log without merging dates.
- A backward clock change does not silently destroy the active log.

## 8. External food sources

### 8.1 USDA FoodData Central

USDA FoodData Central is the required source for staple and general food search. The app uses its Food Search and Food Details API capabilities. The API requires a `data.gov` API key on each request. Any key shipped in a client-only PWA is public and must be treated as exposable; it must not be treated as a secret.

The current USDA API guide documents a default limit of 1,000 requests per hour per IP address; exceeding it may temporarily block the key for one hour and responses expose rate-limit headers. The documented `DEMO_KEY` has much lower limits (30 requests/hour and 50 requests/day per IP) and is unsuitable as a production assumption.

USDA FoodData Central data are public-domain/CC0 1.0. The app must provide visible attribution, for example: “Food data: U.S. Department of Agriculture, Agricultural Research Service, FoodData Central,” with a link to the FoodData Central site where practical.

The implementation must verify that the chosen USDA API endpoint and production deployment permit browser-origin requests (CORS), and must provide a usable error state if a browser request is rejected. A proxy/backend may not be added without separately approving a change to the locked client-only architecture.

USDA results may display a verified-source tick labelled “USDA” or equivalent. This badge means that the nutrition record was returned by USDA FoodData Central; it is a provenance indicator, not a guarantee that every value is error-free or an independent endorsement of the selected serving. Open Food Facts results must not receive this USDA badge. Where available, the USDA data type and nutrient derivation metadata may be retained for future detail views.

Reference: [USDA FoodData Central API Guide](https://fdc.nal.usda.gov/api-guide/).

### 8.2 Open Food Facts

Open Food Facts is the required source for packaged-product barcode lookup. The app uses the documented product-by-barcode API and may support search only if needed for the barcode flow; it must not implement search-as-you-type behavior that would exceed the service's limits.

The current Open Food Facts API documentation states limits of 15 read product queries per minute per IP and 10 search queries per minute per IP. It warns that excessive traffic can result in denial or an IP ban. The app must limit requests, avoid search-as-you-type, and show a retry/fallback message for rate-limit or service errors. Requests must include a descriptive custom `User-Agent` identifying the app and version, subject to browser restrictions on setting headers.

Open Food Facts data reuse is subject to the Open Database License (ODbL), with attribution and share-alike obligations; individual database contents have their own Database Contents License. Product images have a Creative Commons Attribution-ShareAlike license. Release one does not need to display product images, which reduces image-licensing scope. The app must provide visible Open Food Facts attribution and link to its licensing/terms information.

The implementation must verify browser CORS support for the selected Open Food Facts endpoint and confirm whether the required custom `User-Agent` can be supplied from browser JavaScript. If either is incompatible with direct browser access, this is a release blocker under the client-only architecture and must be resolved by an approved architecture decision or a source/API change.

Reference: [Open Food Facts API documentation](https://openfoodfacts.github.io/documentation/docs/Product-Opener/api/), [API license guidance](https://openfoodfacts.github.io/documentation/docs/Product-Opener/api/tutorials/license-be-on-the-legal-side/).

## 9. Local-only and privacy behavior

- User goals, food logs, and the optional USDA API key are stored on the device in browser storage.
- No account, sign-in, proprietary backend, cloud database, or cloud sync is required.
- The USDA key is not bundled in the application; when configured, it is sent directly from the browser to USDA as part of USDA API requests.
- Food searches and barcode lookups necessarily send the search term or barcode to the selected external food API; this must be explained in the app's attribution/privacy copy without implying that the app uploads the local log.
- The app must not transmit the full daily log to either external source.
- If browser storage is unavailable or cannot be written, the app must warn the user before presenting the app as safely persistent.

## 10. Unresolved risks and decisions

1. **Browser API access:** Confirm CORS behavior for both providers from the production PWA origin and whether a browser can meet each provider's request-identification requirements.
2. **USDA API key exposure:** A user-supplied key avoids sharing an app-owned key, but cannot be made secret from the browser runtime. Confirm that this risk is acceptable for the private single-user project and provide a remove/rotate action.
3. **Barcode scanning:** Confirm the selected browser scanning approach works on supported iPhone Safari versions and define the minimum supported iOS/Safari version.
4. **Nutrition basis:** Decide how to represent foods whose source provides multiple serving bases, missing serving sizes, or incomplete protein data. Manual nutrition entry is not included unless separately approved.
5. **Backward clock changes:** Decide whether to offer a recovery action for a retained active log when the device date moves backwards; destructive replacement is prohibited by this document.
6. **Offline behavior:** Local logs should remain viewable/editable when storage is available, but new external searches/lookups require network access. The exact offline UX and service-worker caching policy remain to be specified.
7. **Data retention/recovery:** Confirm the implementation of the single rollover recovery slot and its overwrite policy at the next date transition.

## 11. Release gate

Release one is ready only when the main log, four categories, USDA search/add flow, Open Food Facts barcode flow, summary, Settings, local persistence, and reopen/resume date reset behavior meet the acceptance criteria above, and the browser CORS/API-key/licensing constraints have been verified for the deployed PWA origin.
