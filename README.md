# SHOW

The chit-passing game for 3 to 10 friends, part of [SquadPlay](https://squadplay.in). Plain HTML and JavaScript with Firebase Realtime Database.

**Rules:** everyone holds 4 chits and passes one to the next player at the same time. With 4 of the same, call SHOW (10 points). Everyone else then taps for 9, 8, 7 and so on; the last one, or anyone who runs out of time, gets 0. Highest total after 10 rounds wins.

- `npm run dev`: play locally without Firebase. Open http://localhost:5174 in one new tab per player.
- `npm test`: check the rules.
- Rules are in `public/game.js`, the screen and rooms in `public/app.js`.
- Database rules are deployed by hand: `firebase deploy --only database`.
