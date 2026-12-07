import { SiteHeader } from '@/components/toolkit/SiteHeader';
import { AdapterExamples } from '@/features/docs/AdapterExamples';
import { SurfaceLabelExample } from '@/features/docs/SurfaceLabelExample';
import Link from 'next/link';
import { exampleMetadata } from '@/features/examples/catalog';
export const metadata = exampleMetadata('/examples/adapters');
export default function AdapterPage() { return <main className="adapter-page"><SiteHeader /><div><span className="docs-eyebrow">FRAMEWORK PARITY</span><h1>One scene. Your framework.</h1><p>Switch between actual React, Vue, and plain JavaScript implementations. Each mounts its own shared Three.js renderer and uses the same scene definition.</p><AdapterExamples /><section className="docs-section" aria-label="Surface label preview"><h2>Surface labels in each adapter</h2><p>A storefront sign set through the native React and Vue Asset props and through scene store updates in plain JavaScript. Each adapter renders the same label and releases its textures on unmount.</p><SurfaceLabelExample adapterSwitch /></section><Link href="/docs/api/react">Read the adapter API →</Link></div></main>; }
