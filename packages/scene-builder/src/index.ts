/**
 * @opsorama/scene-builder: the Opsorama scene builder, a visual editor for scene definitions, as an application. Mount it
 * with `mountSceneBuilder(element)`; its built page (`dist/app`) is what `opsorama edit` from @opsorama/cli serves.
 * It uses React internally; hosts embed it with any framework or none. See docs/SCENE_EDITOR.md.
 */
export { mountSceneBuilder, type SceneBuilderHandle, type SceneBuilderOptions } from './mount';
export { bridgeToken } from './bridge-client';
