# Troubleshooting

## Blank canvas

- Await `system.ready`, and show its rejection.
- Call `update` before every draw.
- Put the camera outside the planet: `system.radius * 3.5` away, looking at the planet, with the far plane beyond it.
- Check the console for WebGL2 or worker errors.

## Worker did not load

- Serve over HTTP, not `file:`.
- In the Network panel, the worker request must return JavaScript. An HTML fallback page is a failed load.
- If your bundler does not emit the workers, use [worker factories](workers.md#worker-factories).

## Two copies of three.js

Run `npm ls three`. Planetory and your code must import the same copy. In Vite, `resolve.dedupe: ['three']` fixes a linked or workspace package.

## Colours look wrong

- Set `renderer.toneMapping = THREE.ACESFilmicToneMapping` and keep the default sRGB output.
- World colours are sRGB hex. Do not convert them.
- Do not tone map twice in a postprocessing chain.

## Slow first picture

The first planet generates terrain, starts workers and compiles shaders. Lower quality does not shorten generation. Keep the old planet visible while a new one prepares, and do not rebuild on every slider event.

## An edit did nothing

Check `system.canApplyLive(next)` before `apply(next)`. A new seed or kind needs a new system. See [live changes](editing.md).
