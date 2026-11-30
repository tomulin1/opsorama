import { SceneEditor } from '@/features/editor/SceneEditor';
import { SiteHeader } from '@/components/toolkit/SiteHeader';
import { pageMetadata } from '@/features/seo/site';
import './editor.css';

export const metadata = pageMetadata({
  title: 'Scene editor · Opsorama',
  description: 'Build or fine-tune an Opsorama scene visually: add catalog models, drag them with grid snapping, edit their options, fix validation problems and save the scene JSON.',
  path: '/editor',
});

export default function EditorPage() { return <SceneEditor header={<SiteHeader active="editor" />} />; }
