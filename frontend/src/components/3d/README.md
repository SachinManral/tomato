# Procedural WebGL city visualization

The overview, dispatch and tracking pages use a procedural WebGL 1 city scene implemented in `CityScene.tsx` without a Three.js dependency.

The scene contains low-poly buildings, a road grid, windows, trees, a restaurant landmark, an illustrative route and a moving rider marker. These are visual elements only: they are not live GPS coordinates, customer tracking or a geographic map.

Runtime safeguards:
- WebGL scene is a client-only component.
- Device pixel ratio is capped at 1.5.
- Static vertex buffers are uploaded once and reused.
- Animation pauses when the scene leaves the viewport or the browser tab is hidden.
- Camera and route motion stop for `prefers-reduced-motion`.
- CSS city fallback is shown when WebGL is unavailable or the context is lost.
- WebGL buffers and program are released on unmount.

Any future live tracking must use an authenticated server tracking route and server-provided coordinates. Never represent the illustrative route or rider marker as live operational data.
