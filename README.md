# SHOW

The chit-passing game for 3 to 20 friends, part of [SquadPlay](https://squadplay.in). Plain HTML and JavaScript with Firebase Realtime Database.

**Rules:** everyone holds 4 chits. Players take turns to pass one to the next player, with no time limit (the host can skip someone). With 4 of the same, call SHOW (as many points as there are players). Everyone else then taps, each earning one less than the tap before; the last one, or anyone who runs out of time, gets 0. Highest total after 3, 5 or 10 rounds (the host picks) wins.

- `npm run dev`: play locally without Firebase. Open http://localhost:5174 in one new tab per player.
- `npm test`: check the rules.
- Rules are in `public/game.js`, the screen and rooms in `public/app.js`.
- Database rules are deployed by hand: `firebase deploy --only database`.
