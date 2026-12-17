---
description: "Fix common Planetory problems: a blank canvas, two copies of three.js, workers that fail to load, wrong colours and edits that do nothing."
---

# Troubleshooting

## Blank canvas

- Await `system.ready` and report its rejection.
- Call `update` before every draw.
- Put the camera outside the planet: `system.radius * 3.5` from its centre is a good starting distance.
- WebGL2 is required.

## Worker did not load

- Serve over HTTP, not `file:`.
- In the Network panel, the worker request must return JavaScript. An HTML fallback page is a failed load.
- If your bundler does not emit the workers, use a [worker factory](workers.md#worker-factory).

## Two copies of three.js

Planetory and your code must import the same copy. Check with `npm ls three`.

## Colours look wrong

- World colours are sRGB hex. Do not convert them.
- Colours are authored for ACES filmic tone mapping. The planet applies it itself when your renderer has no tone mapping. If you set another curve, the planet follows it and looks different.

## Slow first picture

The first planet generates terrain, starts workers and compiles shaders. Lower quality does not shorten generation. Keep the old planet visible while a new one prepares, and do not rebuild on every slider event.

## An edit did nothing

Check `system.canApply(next)` before `apply(next)`. A new seed or kind needs a new system. See [live changes](editing.md).

## Still stuck

- [Open an issue](https://github.com/oscar-green/planetory/issues/new?template=bug.yml). In the lab, **Report a problem** in the Share menu fills in the world, your browser and your graphics card.
- Or write to [contact@ogre.se](mailto:contact@ogre.se).
