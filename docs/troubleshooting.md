# Troubleshooting

## Blank canvas

Check WebGL2 support, canvas dimensions and the browser console. Position the camera outside the planet using `system.radius`, aim it at the origin and use a far plane beyond the planet. Await `system.ready`; handle rejection visibly. Call `update` before `render`. Confirm your loop still runs after resize or navigation. Start from the [smallest example](getting-started.md).

## Worker did not load

Look in Network for worker requests, their status, MIME type and any CSP error. An HTML fallback returned for a JavaScript worker is not a successful load. Use HTTP(S), not `file:`. For Vite, exclude Planetory from prebundling and restart the server. For other bundlers, emit each worker and supply factories, including nested helpers. A deployment must retain worker assets used by open pages. See [workers](workers.md).

## Two copies of three.js

Run `npm ls three`. Use one version compatible with the package peer range, and Vite's `resolve.dedupe: ['three']`. A linked package or workspace can otherwise resolve a second copy. Do not bundle one private copy into Planetory and another into the host. A duplicate-instance warning deserves investigation even if a simple page draws.

## Colours look washed out or too dark

World colours are sRGB hex. The examples use `SRGBColorSpace` output and `ACESFilmicToneMapping`. Linear RGB helpers are for numeric renderer inputs, not for rewriting saved hex values. Avoid applying colour conversion or tone mapping twice in your postprocessing chain. The ordinary shared-scene render and Planetory compositor take different presentation paths; compare with the matching example.

## Slow first picture

Preparation includes CPU terrain, worker startup, atmosphere tables, GPU uploads and shader compilation. Low quality still builds the canonical field. Keep the old image while replacing a planet, avoid rebuilding on every slider event, and measure cold and warm runs separately. Cache storage is optional; a blocked cache must not become an application dependency. Browser frame intervals are not GPU-only measurements.

## An edit changes metadata but not terrain

Use the [editing comparison](editing.md). `canApply` alone does not detect preparation changes in this release. A new seed needs a new system. Check the `live` flags before calling `apply`.
