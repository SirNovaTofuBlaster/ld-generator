# LD Generator

Builds game loader links. Pick an operator, choose production, staging or both, paste a list of game IDs, and each ID is put into the operator's loader template at `{GAME_ID}`. Nothing else in the URL is touched: the generated link is the stored template with only that placeholder filled in.

## Rules

| Rule | Behaviour |
| --- | --- |
| Hyperlink length limit | 255 characters (Excel `HYPERLINK`) |
| Long URLs | Kept in full; exported as URL text instead of a `HYPERLINK` formula |
| Blank cells | Need a game ID and an operator template; invalid IDs stay blank |
| Game ID placeholder | `{GAME_ID}` is the only value replaced; URL-safe IDs only (`A-Z a-z 0-9 _ - . ~`), capitalisation kept |

## Where the data lives

Operators are kept in `operators.json` in a separate **private** repo (`ld-generator-data`). This site is just the tool, so no loader URLs are published with it.

To connect, open **Settings** on the site and enter:

- Data repo: `SirNovaTofuBlaster/ld-generator-data`
- File path: `operators.json`
- A fine-grained GitHub token with access to only that repo and **Contents: Read and write**

The token is stored in that browser's local storage only. Each add, edit or remove is saved as a commit in the data repo.

## Running locally

It is plain HTML, CSS and JavaScript with no build step. Open `index.html` or serve the folder, e.g. `python3 -m http.server`.
