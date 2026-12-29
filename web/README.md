# Page

The page on **<https://suryaxyz-art.github.io/blast-radius/>**. It has no server of its own: your browser talks to Stellar's public servers and to GitHub.

```bash
npm install
npm run web    # from the main folder, then open http://localhost:5178
```

| Part of the page | Files |
|---|---|
| Everything starts here | [index.html](index.html), [main.ts](src/main.ts) |
| Crash test | [lab.ts](src/lab.ts) runs it, [stage.ts](src/stage.ts) draws it, [words.ts](src/words.ts) says what happened |
| Film | [film.ts](src/film.ts), and the film with its subtitles in [public/film](public/film) |
| Approval lock | [lock-room.ts](src/lock-room.ts) for practice, [real-lock-room.ts](src/real-lock-room.ts) for a contract of your own |
| GitHub guard | [guard-room.ts](src/guard-room.ts) for a real project, [practice-room.ts](src/practice-room.ts) for the small shop |
| The board on the desk | [serial-board.ts](src/serial-board.ts) talks to it over USB, [desk.ts](src/desk.ts) shares it between the parts of the page |

A real board needs Chrome or Edge. Everything else works in any modern browser.

```bash
npx vitest run web      # offline
npm run build:web       # makes web/dist, which GitHub puts online after every change of the main branch
```
