# Campfire

Open [dist/index.html](dist/index.html) in a WebGL 2 browser. The production build is a single, self-contained file. It runs offline and uses no audio, network assets, or video playback.

## Add wood

Hover over the fire or tap it to reveal a stack of five logs near the lower right. Drag the top log into the fire and release it. Once placed, the log can tilt, slide and drop under gravity. It cannot be picked up again. Misses and cancelled drags cost nothing.

Each successful addition uses one log. When the last section of an original log breaks down into charcoal, the stack regains one log up to a maximum of five. This includes the starting wood. When the tray goes cold, add a fresh log to rekindle it. Reload to restore the initial arrangement.

## Develop

Use Node.js 22 and npm. Run `npm ci` followed by `npm run dev`. Run `npm run build` to type-check the source and regenerate the portable HTML file. Use `npm run preview` to serve the built page locally.

## Verify

Install the test browsers with `npx playwright install chromium firefox webkit`, then run `npm test`. Playwright starts Vite on loopback port 5182. To use an existing development server instead, set `CAMPFIRE_URL` to its origin.

The suite covers pickup and release, isolated dragging, missed drops, gravity-driven settling, drag prevention after placement, touch cancellation, resizing, a full load of five, airflow restriction and recovery, independent charcoal motion, stock replenishment, burnout and relighting. Burn tests advance the simulation clock in eighth-second steps. A controlled single-patch test checks the order of splitting, localized material loss, surface erosion, and preservation of cold wood. Chromium handles the multi-touch sequence. Firefox uses mouse input at mobile viewport sizes. The test hook at `/?check` is available only in development.

## Rendering and placement

Three.js renders the wood, tray, coals, and sparks into a color and depth target. A volume shader integrates flame emission up to the nearest solid surface. The composition pass adds bloom before the spare stack is drawn in a separate foreground pass. Rendering resolution and ray samples adjust with frame rate.

The held log stays outside Rapier. On release, a downward sweep finds space above the pile. If the stack is already tall, the sweep also checks for lower gaps nearby. The new log joins the same gravity simulation as the original wood. First contact triggers the sparks and heating.

Rapier advances at 60 steps per second. Each connected length of wood has a dynamic body with short collision shapes along its length. Four times per second, each section samples how much of its four sides remains, then updates its dimensions, density and center of mass as needed. When support changes, sleeping logs wake and settle again. A frictionless boundary keeps log centers inside the tray while the ends can overhang the rim.

## Combustion model

The fire uses a three-dimensional field of rising gas sampled 24 times per second. Flame sheets vary in width and depth as they twist. Surges stretch individual tongues upward, narrow sections pinch off and detached tips cool as they rise. The renderer follows the rising gas between updates while keeping the roots anchored to the wood. The surface model samples this field eight times per second, conducts heat faster along the grain, and tracks heat, charring, and material loss separately for each patch.

Radiation and conduction warm the wood. Each patch tracks recent flame contact just outside its own face. Only sustained contact can char the bark, open cracks or erode the surface. When contact stops, the glow fades and existing scorch marks remain. As the pile settles, small flames at the coal bed follow the underside of the wood. A deep notch can break through from one side while the opposite side still has its original grain. Detached chunks inherit the burn pattern of the four outer faces.

The renderer blends neighboring scorch values along the grain and across shared edges. A grain pattern anchored to the wood varies the transition from brown fibers to black charcoal and glowing fissures. The visual blend leaves the underlying heat and material loss measurements unchanged.

Hot patches release flammable gases and can start secondary flames. As the available fuel declines, those flames recede, leaving glowing fissures. Irregular sections of the mesh pull apart along the fibers first, then split across them. An unlit load limits airflow until the new wood ignites. The gas field, spark rate and light output track the remaining fuel and ignition of the individual logs.

Each cross section tracks damage around its circumference. When the weakest section burns through, that short section drops away as glowing charcoal. A middle break leaves two independent lengths of wood. An end break leaves one. Each remnant inherits the existing grain, temperature, charring, eroded shape and motion. It can fall, continue burning and break again after a short settling interval. Its share of the original fuel scales with its length.

Charcoal pieces settle independently and cool at different rates. Cold pieces become shallow ash deposits. The simulation removes their rigid bodies and keeps the most recent 120 ash deposits.

This is a real-time visual simulation with accelerated burn rates. The gas field, temperatures and material loss are approximations. After the last log fractures, the flames fade, followed by the ember glow.
