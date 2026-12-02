# Card Spotter

Point your phone camera at one face-up playing card. The page reads the rank and suit — Ace of Spades, 10 of Hearts, and the rest of a normal 52-card deck — and shows that name on the screen. It does not keep score or follow a game.

The Combos tab is for Texas Hold’em. Open it and point the camera at the table. It looks for every face-up card in the picture at once, draws a box on each one, and fills your two hole cards and the board (flop, then turn, then river) without a tap per card. The count updates as each street appears. You can still tap a rank and a suit if a card will not read. On the flop and the turn it runs out every remaining card and shows your equity. On the river it counts all 990 opponent hands: how many beat you, tie, or lose.

The reading happens on the phone. The picture is not uploaded.

## Open it on your phone

[https://presents-successful-makeup-freedom.trycloudflare.com](https://presents-successful-makeup-freedom.trycloudflare.com)

That address is public https, so an iPhone or Android browser is allowed to use the camera. It is not an App Store or Play Store install.

1. Open the link in Safari (iPhone) or Chrome (Android).
2. Wait through “Getting ready.” The first load downloads the recognizer, about 4 MB, so a slow connection takes a little while.
3. Tap **Allow** when the browser asks for the camera. If you tapped Don’t Allow earlier: on iPhone, Settings → Safari → Camera → Allow, or the AA menu in the address bar. On Android, tap the lock icon in the address bar, then Permissions → Camera → Allow, and reload.
4. On **Spotter**, hold one face-up card in the frame, with the corner rank and suit visible. When the read is steady, the page names the card. If it is not sure, it says so and does not guess.
5. On **Combos**, lay the board in a row and your two cards nearer the bottom of the picture, with a gap between them. Boxes appear on each card. A dashed box is still settling; a solid box is locked in, and that card is filled into the hand. The two cards nearest the bottom become your hole cards when a gap separates them from the row. A single row, with no gap, all goes on the board, left to right. Tap a box to move that card to your hand, to the board, or off the hand. **Clear all** starts over. The same rank and suit cannot be entered twice.

To put it on the home screen: on iPhone, Share → **Add to Home Screen**. On Android, the Chrome menu → **Install app** or **Add to Home screen**.

**Try a sample** and **Use a photo** work even if the camera is blocked.

This https address is a temporary tunnel from the computer that is serving the built app. Cloudflare does not promise it will stay up. If the link stops loading, the tunnel has stopped. A lasting address needs the step in the next section. You can also start a new tunnel yourself with the commands under “Run it yourself.”

## A lasting address

The build is set up for GitHub Pages at [https://ironbee519.github.io/card-spotter/](https://ironbee519.github.io/card-spotter/). That site is not live yet. This machine can read the GitHub account Ironbee519, and it cannot create a repository, push to GitHub, or turn Pages on.

The static site uses the path `/card-spotter/` for the page, the script, the service worker (`scope: /card-spotter/`), the manifest, the combos worker, and `templates.json`. `.github/workflows/pages.yml` runs `npm ci` and `npm run build`, then deploys `dist`.

To finish hosting:

1. Create a public repository named `card-spotter` under Ironbee519.
2. Push this `main` branch to it.
3. In the repository settings, set Pages to deploy from GitHub Actions (the workflow above does the deploy on each push to `main`).

## Run it yourself

```bash
npm install
npm run dev
```

Then open [http://localhost:43123](http://localhost:43123) on that computer. The camera works there because `localhost` counts as a secure page.

A phone on the same Wi‑Fi cannot use the camera through `http://192.168…`. Put the page on https first. One way, after `npm run dev` is running:

```bash
npx cloudflared tunnel --url http://127.0.0.1:43123
```

Open the `https://….trycloudflare.com` address on the phone. That tunnel stays up only while the command is running.

To build the installable copy: `npm run build`, then `npm run preview`.

## How to hold the card

One card, face up, from a standard French deck: A, 2–10, J, Q, K of hearts, diamonds, clubs, and spades, with the rank and a small suit pip in the corner. Ordinary Bicycle-style cards are the ones this is built for. Keep the whole card in frame if you can. Decent light, not much glare, and hold still for a moment.

## Limits

It would rather say nothing than name the wrong card.

- A blurry, glaring, or half-hidden card stays unnamed.
- A white or very light table is harder than a dark one. In tests on a light gray table, a lot of cards were missed on purpose rather than misread.
- Dim light is usually all right; a couple of cards in the dim test were left unnamed.
- Decks with no corner index, very unusual lettering, or only pips will not read reliably. Four-color decks (green diamonds, blue clubs) may still work when the suit shape is clear, but they were not the main test.
- Card backs are ignored.
- On Combos, cards that overlap, or that sit on a very light table, are often left blank. In the overlap test, 5 of 7 cards were left blank and none were named wrong.
- Filming a screen is harder than a screenshot. Face-down card backs are ignored. A blurry on-screen card is left blank rather than named wrong.
- A card is filled in only after the same rank and suit is read three times in a row. One shaky frame is dropped.

## What was checked

Checked on this computer, not on a real iPhone or Android camera:

- All 52 cards of a public-domain English-pattern deck, straight, tilted, and sideways, on a dark or wood-colored table: every card named correctly.
- The same deck filling the frame, as when you hold the phone close: all 52.
- Dim light: 50 of 52 named, 2 left blank, none named wrong.
- A light gray table: 22 of 52 named, the rest left blank, none named wrong.
- A blank table, visual noise, and a tiny card did not produce a reading.
- In the browser, a stand-in camera showing the ace of spades was named **Ace of Spades**, and the three sample photos were named correctly. The page did not report any script errors.
- The production build was opened through the public https address above. With no camera attached it said the camera was missing, and **Try a sample** named the ace of spades.
- Combo maths: a royal flush on the board ties all 990 hands; the nut royal is never beaten; quad nines with an ace kicker is never beaten; a 9-out flush draw is a flush (or straight flush) 35.0% of the time by the river and 19.6% on the turn. Category counts add up. A separate brute-force scorer matched the evaluator on random 5-, 6-, and 7-card hands.
- On the public page, A♠ K♠ on Q♠ J♠ 2♥, then 4♦, then 9♠, showed flop, turn, and river. The river hand was “Flush, ace high,” and 1 of 990 hands beat it (8♠ 10♠, a straight flush).
- Multi-card scenes (board plus two hole cards, including tilt, a gray table, a wood table, and cards that overlap): 37 cards read correctly, 8 left blank, 0 named wrong, out of 45. A wide flop scene and a wide river scene were read in full (5 of 5, and 7 of 7).
- In a phone-sized browser, a stand-in camera of that flop filled A♠ K♠ and Q♠ J♠ 2♥, with a box on each card. The river scene filled those plus 4♦ and 9♠, and the page reported that 1 of 990 hands beat you.
- A real phone camera was not available here, so lighting, focus, and the exact iPhone or Android permission sheet are still for you to try.

The card artwork used for templates, tests, and the sample photos is the public-domain English pattern deck by Dmitry Fomin (CC0, Wikimedia Commons).
