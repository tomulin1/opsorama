import { SceneBuilderMount } from '@/features/editor/SceneBuilderMount';
import { SiteHeader } from '@/components/toolkit/SiteHeader';
import { pageMetadata } from '@/features/seo/site';

export const metadata = pageMetadata({
  title: 'Scene editor · Opsorama',
  description: 'Build or fine-tune an Opsorama scene visually: add catalog models, drag them with grid snapping, edit their options, fix validation problems and save the scene JSON.',
  path: '/editor',
});

/** The scene builder from @opsorama/scene-builder under the website header; the builder is the same application that opsorama edit serves. */
export default function EditorPage() { return <main className="hud-page"><SiteHeader active="editor" /><SceneBuilderMount /></main>; }
