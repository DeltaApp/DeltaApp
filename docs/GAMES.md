# Games

Small games to pass the time, at `/games` (account menu, *Games*); they need no account. A game can be moved
into a small window over the chat, or into a picture-in-picture window where the browser has one (Chrome and Edge on a computer).
One game runs at a time, and it is the same running game wherever it is shown. When another tab goes on with it, this one stops it and
says so, as two of them would overwrite each other's save.

- `src/lib/games/<id>/Game.svelte` is a game. It gets one prop, `api`, and `src/lib/games/types.ts` says what it can count on.
  `registry.ts` lists the games and names their best scores. Each game is a chunk of its own that loads when it is opened.
- Saves and best scores stay in `localStorage` (`games:…`), also after signing out, until *Delete my game data* on that page.
  Everything read from there is checked field by field.
- Signed in to a server that has leaderboards (`/leaderboards`), the page shows them. They are off until the person switches them on; only
  then are scores sent, and switching them off deletes them on the server (`leaderboard.ts`). The best scores the device already has
  go there with a button of their own, as somebody else may have reached them.
- The colours are fixed in `games.scss`: neither the theme nor a person's own colours change them.
