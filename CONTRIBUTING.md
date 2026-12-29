# Contributing

Everybody is welcome, also with small things such as a clearer sentence.

1. Get the code and check that everything works on your computer. You need [Node.js](https://nodejs.org) 22.20 or newer.

   ```bash
   git clone https://github.com/SuryaXyz-art/blast-radius.git
   cd blast-radius
   npm install
   npm run check
   ```
2. Make your change on a branch of its own, with a test for new behaviour. The [project map](README.md#project-map) shows where things are.
3. Run `npm run check` again. If you changed a contract, run `cargo test` in `contracts/` too.
4. Open a pull request, and say in simple words what changes and why.

**Then the button decides.** This repository guards itself: the check `owner-button` stays yellow until its owner has read your change and pressed the button on the desk. After every new commit it needs a new press, so it saves time to send a finished change.

**Did you find a security problem?** The contracts hold only play money, so a public [issue](https://github.com/SuryaXyz-art/blast-radius/issues) is fine. But the guard protects real projects. If you found a way past it, say only that in the issue, without the trick, and the owner will tell you where to send the rest.
