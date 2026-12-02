# Cave — Cellar Inventory

A wine cellar inventory that runs entirely in your browser. Your cellar is kept in a single `.cave` file on your own computer; nothing is uploaded anywhere and no internet connection is needed.

## Getting started

1. Download or clone this folder.
2. Open `index.html` in a browser (double-click it). No server or install is needed.
3. Click **Open…** and choose `demo.cave` to look around, or **New** to start your own cellar.

Chrome and Edge can save changes straight back to the file you opened. Firefox and Safari can't, so **Save** downloads a fresh copy instead.

## Adding wines

### Method 1: Ask an AI assistant (recommended)

Every `.cave` file the app saves begins with plain-language instructions (the `_readme` field) explaining each field and how to add a wine correctly. That means an AI assistant such as Claude can fill in an entry for you, including the background research: critic scores, drinking windows, grape varieties and reference links.

1. If you don't have a cellar yet, click **New**, then **Save** to create an empty `.cave` file.
2. Upload the `.cave` file to your preferred AI assistant and ask it to add your wine, for example: *"Add two bottles of Château Musar 2017, cellared today."*
3. Save the updated file it gives you back, then open it in Cave.

Tips:

- Give the winery, vintage and (if there is one) the cuvée name, so it can find the right wine.
- Ask it to tell you about anything it couldn't verify. The instructions in the file tell it to leave unknown values blank rather than guess, but it's worth spot-checking a few scores and links.
- Keep a copy of your file before replacing it, in case something goes wrong.

### Method 2: Use the app

Click **+ Add Wine** to open the entry form, fill in what you know, and click **Save changes**. Only the winery and number of bottles are required. Then click **Save** in the toolbar to write the changes to your file.

- **Grapes:** start typing a grape name to get suggestions. Picking a known grape fills in its Wikipedia link for you.
- **Tags:** type a tag and press Enter or a comma. Tags you've used before are suggested.
- **Tasting notes:** add as many as you like, each with its own critic, score (on a 100- or 20-point scale), drinking window and link.

To change a wine later, expand it and click **Edit**.

## About demo.cave

`demo.cave` is **for illustration only**. It holds three real wines so you can try the app, but its contents have not been checked:

- Scores came from quick web searches and were not checked against the original reviews.
- Some drinking windows and most tasting-note summaries were made up for the demo.
- The drunk bottle's rating and notes are invented.

Please don't rely on it for buying or cellaring decisions.

## The .cave format

A `.cave` file is plain JSON. Each saved file starts with a `_readme` field describing every field, so you can ask an AI assistant (e.g. Claude) to add wines to your file for you. Back up your file before letting anything edit it.

## Files

| File | Purpose |
|---|---|
| `index.html` | The page itself |
| `app.js` | All app logic |
| `style.css` | Layout and styling |
| `favicon.svg` | Browser tab icon |
| `demo.cave` | Illustrative sample cellar |
| `flags/` | Country flags |
| `fonts/` | Selawik font files |

## Credits

- Country flags from [flag-icons](https://github.com/lipis/flag-icons) by Panayiotis Lipiridis, MIT License (`flags/LICENSE`).
- [Selawik](https://github.com/microsoft/Selawik) font by Microsoft, SIL Open Font License 1.1 (`fonts/Selawik-LICENSE.txt`).
