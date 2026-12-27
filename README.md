# wasm-moult (experimental)

A WebAssembly program's memory can grow but never shrink. After one big job, the page keeps that memory until reload.

wasm-moult moves the running program into a new, small memory and keeps its state. If any JavaScript still holds a view of the old memory, it goes back to the old one, so no write is lost.

**Try it:** open `index.html` (a Lua program: 149 MB down to 2 MB).

## Use

```js
const { install } = require('wasm-moult');   // or <script src="lib.js"> and Moult.install()
const moult = install();                     // BEFORE the wasm is loaded
// ... load your wasm package as usual ...
const r = await moult.shed();                // { moved, reason, returned, pause, ... }
moult.auto();                                // or: do it by itself when idle
```

Some packages need their own allocator passed in, for example sql.js:
`moult.shed({ malloc: SQL._malloc, free: SQL._free })`

## Measured (Node, process memory in MB after a job)

| Program | Do nothing | wasm-moult | Run the job in a worker |
|---|---|---|---|
| SQLite (sql.js) | 197 | 145 | 158 |
| Lua (wasmoon) | 105 | 62 | 67 |
| Python (Pyodide) | 259 | 235 | 254 |
| Loro | 143 | 130 | 180 |

The demo (149 to 2 MB) is a best case. Real jobs gain less.

## Limits

- Experimental. Do not use it on data you cannot afford to lose.
- If your job does not need the live state, a worker you can throw away is simpler.
- It does not work with quickjs-emscripten, which always holds a view. It says no and changes nothing.
- If many small objects stay alive across the heap, only about 30% comes back.
- No threads (shared memory).
- It relies on the engine collecting garbage on demand. That is engine behaviour, not a guarantee of any standard.

## Tested

`cd npm && npm ci && cd .. && node test.js`

One extra Python check runs only if you add the Pyodide `numpy` and `msgpack` wheels in a `wheels/` folder.

Browser checks (all passed): Chromium 159, Firefox 153 ESR, WebKitGTK 2.52 (WebKit, the engine Safari uses), and the demo with emulated Pixel 7, Galaxy S9+ and iPhone 14 screens (all on Chromium).

**Not tested yet:** Apple's own Safari on a Mac or iPhone, real phones, real users.

## Licence

Apache-2.0. See `NOTICE` for the code inside the demo.
