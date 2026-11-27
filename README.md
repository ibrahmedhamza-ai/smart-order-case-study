# Smart Order

**Restock tonight in one approval.** A working prototype for the Aumet Senior PM case study, by Ibrahim Ahmed.

Smart Order helps an independent pharmacy owner in Cairo (Dr. Mona Pharmacy, Nasr City) restock in one tap. It suggests tonight's basket from Pulse sales and stock, adds the handwritten shortage notebook from a photo, finds the best way to buy it across 5 distributors and 2 nearby pharmacies, and places one order per supplier when the owner approves.

Everything runs on the supplied case data pack (`data/`). "Today" is 22 November 2026.

## Try it

| Way | How |
|---|---|
| **Live link** | https://smart-order-notebook.tac4bass.chatgpt.site/ (nothing to install) |
| **2 minute walkthrough** | [`demo/smart-order-demo.mp4`](demo/smart-order-demo.mp4), with captions in `demo/smart-order-demo.srt` |
| **Run it on your machine** | See below. Needs only Python 3. |

### Run it locally

```bash
git clone https://github.com/ibrahmedhamza-ai/smart-order-case-study.git
cd smart-order-case-study
python3 serve.py
```

Open http://localhost:8765. There is no install or build step.

You can also open `app/index.html` straight in a browser. Everything works there except sharing one order between two devices and reading new photos.

To try the two phone handover on your own network, run `HOST=0.0.0.0 python3 serve.py` and open the address of this computer from a phone. In the app, the avatar menu has **Copy link for Dr. Mona**.

## What to look at (about 2 minutes)

You start as **Karim**, the assistant who prepares the order. Switch to **Dr. Mona**, the owner, from the avatar menu at the top right.

1. **Basket.** 25 products, the one that runs out soonest first, each with a reason. Open Otrivin: 1.4 days left, demand up 29%, so the forecast follows the last 4 weeks.
2. **+ Add.** Search the catalogue in English or Arabic, or use the photo of today's notebook page ("Previously uploaded"). Each line sits next to its handwriting and is confirmed before it joins the basket.
3. **Supplier plan.** Four plans side by side. The recommended plan is **EGP 11,696.95** across 5 suppliers. The lowest price on paper is EGP 95.17 less but puts 60% of the basket with Delta, which cancels 31% of lines. Click **Compare offers** on any line to see what moving it does to the whole basket.
4. **Send to Dr. Mona.** While Karim works she sees a status card and can **Take over**. After he sends, her phone shows the total, suppliers, delivery days, cash on delivery and only what needs her eye.
5. **Approve & place.** 5 orders are placed, one per supplier. A repeat tap creates no duplicates, and the 8 Zithromax packs nobody can supply stay on the "Still to buy" list for tomorrow.

**Start over** (top right) resets the draft.

## What "best plan" means

Cover every pack it can first. Then pick the lowest expected cost: price after discounts and real bonuses, delivery fees, the expected cost of late or cancelled lines (lost sales at 35% of list price, plus rebuying elsewhere), and EGP 40 of staff time per delivery. Supplier minimums are met only with products the pharmacy asked for, and it never buys extra just to earn a bonus.

The assumptions behind this (for example that 22 Nov 2026 is a Sunday, not the Saturday the brief says) are marked "Guess" in the app and can be changed under **Assumptions**. The plans recompute live.

## How the numbers are checked

```bash
npm install      # once, installs the HiGHS solver used by the last check
npm run check
```

| Check | What it proves | Result |
|---|---|---|
| `tests/verify_plans.py` | Recomputes every line of all four plans, one forced alternative and one substitute swap from the raw CSVs, in Python, without using the app's engine | 0 failures |
| `tests/recognize_check.js` | The 11 lines of the notebook page and 12 messy spellings match the right product, quantity and kind | 0 failures |
| `tests/optimality_check.js` | Solves the same problem as an exact integer programme (HiGHS) | Recommended plan matches the optimum exactly |
| `tests/reader_check.js` | Reads the real notebook photo with Apple's free text recognition and scores it line by line | 10 of 11 lines (macOS only) |

## What's in this repo

```
app/        The prototype: plain HTML, CSS and JavaScript, no framework
  engine.js     forecast, suggested quantities and the supplier plan
  app.js        screens for Karim and Dr. Mona
  recognize.js  matches notebook lines to catalogue products
  data.js       the data pack as JavaScript (built from data/ by build-data.mjs)
data/       The case data pack, as supplied (fictional data)
tests/      The checks above
reader/     Apple Vision text reader used by serve.py on macOS
demo/       The 2 minute recording and its captions
docs/       How the prototype works: demo detail, assumptions, how each data issue is handled
serve.py    Small local server: serves app/, shares an order between two devices, reads photos on macOS
```

If you change a CSV in `data/`, run `node build-data.mjs` to rebuild `app/data.js`.

## What is simulated

* Reading new notebook photos works locally on macOS (Apple's text recognition, free and offline). The live link and other systems use the checked reading of the supplied page. Every line is confirmed by a person either way.
* Supplier replies after approval ("Accepted") are simulated.
* The Pulse top bar is a shell. Only Smart Order works.

More detail, including how each awkward case in the data is handled (Zithromax, Omega 3, Vitacid C, the duplicate Panadol Extra, Crestor vs Rosuvast), is in [`docs/how-it-works.md`](docs/how-it-works.md).

All data is fictional and was supplied by Aumet for this case study.
