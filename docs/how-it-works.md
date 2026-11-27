# How the prototype works

A working Smart Order for Dr. Mona Pharmacy, styled as a page inside Pulse (Inventory › Smart Order). It runs on the supplied data pack.

## Demo path (about 2 minutes)

1. **Basket** (as Karim, assistant). 25 lines sorted by how soon each runs out. Open Otrivin's row to show the 12-week chart and why it switched to recent weeks.
2. **+ Add** (one button on the basket). It opens one dialog: search the catalogue (English, Arabic or active ingredient; products not yet in the basket come first, most urgent at the top) and add with a quantity, or **Upload a photo of a list**. For the photo, take one or use today's sample page. Each line is matched to a catalogue product and shown next to its handwriting, grouped into *Needs you*, *Matched* and *Can't be ordered here*. Lines it can't match get a product picker (best matches first) and a quantity box; "Add a line it missed" covers anything the reader skipped. Add to basket: a summary says what the page changed (on the sample: 5 already in the basket, 1 held for a customer, 2 not needed, 2 to follow up, 1 skipped; total unchanged).
3. **Supplier plan**. Compare Recommended vs Lowest price on paper vs Fewest deliveries vs Without Delta, each with its cash on delivery. Click **Compare offers** on Panadol Extra to see every offer and the whole-basket effect of moving it. (Basket rows link here too.)
4. **Before Karim sends**, Dr. Mona (switch in the avatar menu) doesn't see Karim's workspace. She sees a status card: Karim is preparing tonight's order, the progress steps, lines ready and the running total, plus **Can't wait** (only the 2 or 3 most urgent items: stock running out within 2 days, customer holds). As owner she can **Take over**: she gets the full basket and plan and can approve herself, Karim's screen shows that she took over and becomes view only, and she can **Hand back** before placing.
5. **Send to Dr. Mona**, then switch to Dr. Mona in the avatar menu, or open her own link on a second device: under `serve.py` the order is shared (`?order=<uuid>` in the address, conflict-safe saves; avatar menu → **Copy link for Dr. Mona**; `HOST=0.0.0.0` makes it reachable from phones on the same Wi-Fi). On a plain static host the order stays in one browser and the menu says so. She gets a short review, built for her phone: the total, suppliers, delivery days, cash on delivery and coverage, then **Needs your eye**, listing only what needs her judgment (Karim's quantity changes, a customer hold, substitutes, lines from the paper list, the Delta share, anything not covered). Two actions: **Approve & place 5 orders**, or **Edit** to open the full basket and plan (her own changes show as "You changed…"), then approve. The orders page shows what was placed and what is still to buy.

## What "best plan" means here

1. Cover every confirmed pack we can.
2. Then minimise: prices after discounts and bonuses + delivery fees + expected cost of late or cancelled deliveries + EGP 40 per extra delivery (staff time).
3. Meet every supplier minimum without adding products nobody asked for.

Expected cost of late or cancelled deliveries, per line and supplier:

- Lost sales while the shelf is empty before the delivery arrives (from today's usable stock, inbound orders and the supplier's *actual* lead time and delivery days). If the supplier cancels (its 90-day cancellation rate), the gap grows by the rebuy delay.
- Lost sales are costed at 35% of list price.
- When a line is cancelled it is rebought at the best other price, so a cheap supplier's discount is only partly realised.

Result on the default basket with the notebook page added (default choices, Sunday): the recommended plan is EGP 11,696.95 across 5 suppliers, last delivery Wed 25 Nov, with 37% of value at Delta and EGP 6,456 paid in cash on delivery. The lowest price on paper is EGP 95.17 cheaper but puts 60% with Delta and carries EGP 291 of expected late/cancel cost, against EGP 109. Without Delta costs EGP 191.97 more (EGP 11,888.92), cuts expected late/cancel cost to EGP 46 and cash on delivery to EGP 2,180 (the rest on 30- and 45-day credit). Delta's share depends on the lost-sale guess: 57% at 20% of list price, 30% at 60%; the Delta card says so.

Payment terms are shown, not priced: valuing credit would need an interest-rate guess, so the plan shows cash on delivery and lets Dr. Mona choose.

## Assumptions (marked "Guess" in the app, editable in Assumptions)

| Assumption | Default | Why |
|---|---|---|
| Today's weekday | Sunday | The brief and the notebook header say Saturday, but 22 Nov 2026 is a Sunday. The data agrees with the calendar: every sales week starts on a Sunday, and Nile Med's open orders are due Tue 24, a Nile Med delivery day. Saturday is one switch away in Assumptions (plan EGP 11,719.32 on Saturday). |
| Forecast | 12-week average; last 4 weeks when they differ by more than 20% and the product sells at least 3 packs a week | Cold and flu items rose 15-45%. Switches: Panadol Cold & Flu, Otrivin, Mucosolvan, Cataflam, Kapron (up) and Glucophage (down, flagged). Omega 3 (1.6 to 2.5 a week) is below the volume floor, so it stays on the 12-week average. |
| Order quantity | Up to 7 days of demand, minus usable stock and inbound | Weekly rhythm; she orders most evenings and can top up. |
| Usable stock | Must sell 14 days before expiry, first-expiry-first | Flags 10 Omega 3 packs that may expire unsold (22 on hand at 1.6 a week, expiry 31 Jan 2027). |
| Lost sale cost | 35% of list price | Margin plus the customer who may not come back. |
| Rebuy delay after a cancellation | 2 days | |
| Cost of an extra delivery | EGP 40 | Receiving, checking and filing. |
| Default payment | Longest credit offered, else first option | Keeps cash in the pharmacy. Changeable per supplier. |

## How the data issues are handled

| Issue | In the product |
|---|---|
| Delta cheapest but 31% cancelled, 2.6 days vs 1 promised | Priced into the plan; shown on Delta's card with the promised vs expected date. |
| Saturday vs Sunday | Default Sunday, with the evidence in the banner tooltip and Assumptions; Saturday is one switch away. |
| Cold and flu demand rising | 4-week switch rule, "Demand up" chips, sparkline in row detail. |
| Solpadeine: no sales, stock or offers; codeine | Not orderable; kept on the follow-up list with a controlled-drug note. |
| Zithromax: customer tomorrow, only 2 packs offered anywhere | Default: hold the 2 on hand for the customer, buy the 2 P2P packs, show 8 packs short. |
| Omega 3: overstocked, 20+4 bonus trap, no quantity in notebook | Default "Don't order"; explains weeks of cover and expiring packs. If forced to 20, the engine buys 20 without chasing the bonus. |
| Vitacid C crossed out but ~3 days left | Notebook line ignored, sales-based suggestion stays, and the reason is shown. |
| Crestor vs Rosuvast (same molecule) | Basket shows "Substitute available" on any line with a cheaper same-ingredient, same-strength, same-form product. **Swap…** moves some or all packs, converts by tablet count (28 vs 30 a pack) and re-plans. Never automatic: only for patients whose doctor allows it. |
| P031 duplicates P001 | Treated as one product; Sinai's P031 offer competes for Panadol Extra, labelled "listed as P031". |
| Illegible line on the paper list | Shown as unreadable with its crop; follow-up by default, or pick a product. |
| Augmentin 1 g: notebook 3, 3 on hand, 10 arriving | "Covered: 3 on hand + 10 arriving Tue 24 Nov" by default, can order anyway. |
| Panadol Cold & Flu: 30 packs expire 31 Dec | "Expire" chip; they still sell in time at the current rate. |
| Lantus is a fridge item | Fridge chips on the basket and plan lines. |

## Verification

- `python3 tests/verify_plans.py` recomputes every line of all four plans (Recommended, Lowest price on paper, Fewest deliveries, Without Delta), one forced alternative and one substitute swap (2 Crestor to 2 Rosuvast, by tablet count) from the raw CSVs with Python Decimal (discount, bonus, availability, minimum, fee, coverage). It does not import the app's engine. Result: 0 failures.
- `node tests/optimality_check.js` solves the same problem as an exact integer program with HiGHS (`npm install` first). The recommended plan matches the exact optimum; the price-only plan is within EGP 1.56.
- `node tests/recognize_check.js` checks the matcher: all 11 lines of the sample page map to the right product, quantity and kind, plus 12 messy variants (Arabic and English spellings, missing dashes, an unknown word). 0 failures.
- `node tests/reader_check.js [photo]` reads the real notebook photo with the free on-device reader and scores it line by line against the hand-checked reading (product, quantity and kind). Result: 10/11 (Ventolin's quantity missed); fails below 10.
- Browser checks: notebook re-read does not double lines; a repeat approve tap does not duplicate orders; no horizontal scroll at 375 px.

## Look and feel

`app/pulse.css` and `app/pulse.js` load after the main files and give the page the quieter Pulse look: a one-line status strip, compact KPI tiles, dense tables, a short "Basis" column with the full reasoning behind an (i) tooltip and in the expanded row, plan stats on one line, and "How the plan is chosen" folded away. Buttons respond on press and motion respects reduced-motion settings.

## What is simulated

- Handwriting recognition (`app/recognize.js`): any photo can be uploaded and is sent to the server's reader at `/api/read`. Locally, `serve.py` reads it free and offline with Apple's on-device text recognition (Vision framework, Arabic + English) through `reader/read_list.swift`. The reader also flags crossed-out lines (a long horizontal stroke through the line box) and returns each line's position, so the review screen shows the exact handwriting next to each match. The hosted site has the same endpoint, which stays off until a server-side key is configured; no API key is ever stored in the browser. Where no reader answers, the upload dialog says so and offers the previously uploaded page and search. Either way every line is matched to a product by name (Arabic and English spellings, fuzzy) and confirmed before it joins the basket. When the reader swaps a count and a strength ("نكسيوم ٢ — ٤٠"), the matcher swaps them back if the number after the dash is the matched product's strength.
  Free readers tested on the real notebook photo (product + quantity + kind right, out of 11 lines): Apple on-device 10/11 (only miss: Ventolin's "— 2" is lost in the mixed Arabic/English line, so it lands in *Needs you* without a quantity; the smudged line is skipped, not flagged); PaddleOCR PP-OCRv5 Arabic 3/11 (8 of 10 product names, quantities mostly lost); PaddleOCR-VL 3/11; Tesseract.js 1/11 (no product line read; dropped from the app). TrOCR and other English-only handwriting models don't read Arabic. Apple's reader held at 9-10/11 on a rotated JPEG, a 2x upscale and a 600 px downscale. Caveat: the notebook is clean, evenly written ink; real phone photos of rushed handwriting will score lower, which is why every line is still reviewed. In the Pulse mobile app the same reader is built into iOS (free, on-device); Android's ML Kit has no Arabic, so Android would need a server reader or a vision model.
  The "Previously uploaded" sample page keeps its hand-checked reading. Uploading the supplied PNG itself goes through the live reader; only if no reader is available (not served by `serve.py`, and no server reader configured) does it fall back to the checked reading. 
- Supplier responses after approval ("Accepted") are simulated.
- The Pulse top bar is a shell: only Smart Order works.
