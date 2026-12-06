---
"@opsorama/three": patch
"@opsorama/cli": patch
---

The renderer now places node labels itself: a zero-specificity rule in the label layer positions each `.kit-node-label` absolutely at the layer's top-left corner and keeps it clickable, so labels sit over their nodes without host CSS. Their look stays with the host, and a host rule for `.kit-node-label` still overrides the placement. The renderer also uses `PCFShadowMap` instead of `PCFSoftShadowMap`, which Three.js 0.187 removed, so the console no longer warns on every mount.
