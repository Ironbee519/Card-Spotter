# Card Spotter

Point your phone camera at one face-up playing card. The page reads the rank and suit — Ace of Spades, 10 of Hearts, and the rest of a normal 52-card deck — and shows that name on the screen. It does not keep score, follow a game, or count cards.

The reading happens on the phone. The picture is not uploaded.

## Open it

The app is a web page, so it works on an iPhone and on Android without the App Store or the Play Store.

1. Open the page in the phone’s browser. The address has to start with `https://` (or be `localhost` on the same computer). Browsers will not turn the camera on for a plain `http://` address.
2. Allow the camera when asked. You should see the live camera. Hold one face-up card in view, corner index showing (the little rank and suit in the corner).
3. When the read is steady, the page names the card, for example **Queen of Diamonds**. If it is not sure, it says so and does not guess.

To keep it on the home screen:

- **iPhone:** open it in Safari, tap Share, then **Add to Home Screen**.
- **Android:** open it in Chrome, tap the menu, then **Install app** or **Add to Home screen**.

The first open downloads the recognizer (about 4 MB). After you add it to the home screen, it can work without a connection.

There is also **Try a sample** and **Use a photo**, for a desk with no camera or for a picture you already took.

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
- Several cards at once may be named, but one card in view is the case this is built for.

## What was checked

Checked on this computer, not on a real iPhone or Android camera:

- All 52 cards of a public-domain English-pattern deck, straight, tilted, and sideways, on a dark or wood-colored table: every card named correctly.
- The same deck filling the frame, as when you hold the phone close: all 52.
- Dim light: 50 of 52 named, 2 left blank, none named wrong.
- A light gray table: 22 of 52 named, the rest left blank, none named wrong.
- A blank table, visual noise, and a tiny card did not produce a reading.
- In the browser, a stand-in camera showing the ace of spades was named **Ace of Spades**, and the three sample photos were named correctly. The page did not report any script errors.
- A real phone camera was not available here, so lighting, focus, and the exact iPhone or Android camera screen are still for you to try.

The card artwork used for templates, tests, and the sample photos is the public-domain English pattern deck by Dmitry Fomin (CC0, Wikimedia Commons).
