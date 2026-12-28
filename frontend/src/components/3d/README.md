# City visualization

The current overview uses a hand-authored inline SVG isometric city illustration with a restrained animated route stroke. It is illustrative only: its landmarks and markers are not live rider coordinates and do not represent a real city map.

There are currently no GLB/GLTF city models under `public/models/` and no production texture set under `public/textures/`. A future WebGL/Three.js implementation must remain optional, be lazy-loaded, cap device pixel ratio, pause when off-screen, respect reduced-motion preferences and retain an accessible static fallback. Do not claim that a full 3D scene exists until an actual WebGL implementation and browser verification are complete.
