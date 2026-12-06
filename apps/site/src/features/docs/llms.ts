import { docs, type DocArticle, type DocSection } from './content';
import { catalogObjects, objectKit } from './objects';
import { SITE_ORIGIN } from '../seo/site';

const articleUrl = (article: DocArticle) => `${SITE_ORIGIN}/docs${article.slug ? `/${article.slug}` : ''}`;

const INTRO = [
  '# Opsorama',
  '',
  '> Open-source toolkit for declarative, data-driven 3D scenes in web applications, designed to be built and used with AI coding agents. Its flagship use, fully supported today, is animated operational dashboards inside existing admin interfaces; a management game example, the Cut-off shift game, shows the same building blocks in a game, and dedicated game support, interactive explainers and spatial visualizations are planned after the first release. Native React and Vue adapters and plain JavaScript support. The host application keeps its data, rules and commands; Opsorama draws the scene.',
  '',
  'Packages: `@opsorama/core` (framework-free scene model), `@opsorama/three` (Three.js renderer, ships no models; `@opsorama/three/gltf` turns your glTF/GLB files into asset factories), `@opsorama/objects` (167 procedural models in 22 kits on subpaths such as `@opsorama/objects/vehicles`, plus `catalogAssets` and `catalog.json`), `@opsorama/react`, `@opsorama/vue`, `@opsorama/ui` (optional panels), `@opsorama/cli` (the `opsorama` command: check scene files, render scenes to PNG, search the catalog, print these docs, install the agent skill).',
  'Key rule: the renderer needs an explicit `assets` registry, for example `createAssetRegistry(workItemsKit, furnitureKit)`. Pre-release: packages are on npm as 0.x versions and the API can change before 1.0.',
  `Verify a scene without a browser: \`validateScene(definition, { validateAsset: assetValidator(assets) })\` from \`@opsorama/core\` returns every problem with a JSON Pointer path, a rule ID and a fix. JSON Schema: \`@opsorama/core/scene-definition.schema.json\`, also at ${SITE_ORIGIN}/schema/scene-definition.schema.json. From the command line: \`npx opsorama check scene.json\` runs the same check against the whole catalog, and \`npx opsorama render scene.json -o scene.png\` renders the scene to an image in headless Chromium (needs \`playwright-core\`), so you can look at what you built. \`npx opsorama catalog search <words>\` and \`npx opsorama catalog show <asset>\` find models with their kit import, options and anchors; \`npx opsorama docs <topic>\` prints any page below for the installed version; \`npx opsorama skill\` installs the agent skill.`,
];

/** The llms.txt index: one line per documentation page and the object catalog, with absolute links. */
export function llmsIndex(): string {
  const byCategory = new Map<string, DocArticle[]>();
  for (const article of docs) byCategory.set(article.category, [...(byCategory.get(article.category) ?? []), article]);
  const sections = [...byCategory].map(([category, articles]) => [`## ${category.charAt(0) + category.slice(1).toLowerCase()}`, '', ...articles.map(article => `- [${article.title}](${articleUrl(article)}): ${article.description}`)].join('\n'));
  return [...INTRO, '', ...sections.flatMap(section => [section, '']),
    '## Objects', '', `- [Object browser](${SITE_ORIGIN}/docs/objects): every catalog object with its kit, options and usage snippets.`, `- [Full text](${SITE_ORIGIN}/llms-full.txt): all documentation pages and the object list in one file.`, '',
    '## Optional', '', '- [Source and starters](https://github.com/tomulin1/opsorama): repository with the packages, standalone starters in `examples/` and the agent skill in `skills/opsorama`.', ''].join('\n');
}

function sectionText(section: DocSection): string {
  const parts = [`### ${section.title}`];
  for (const paragraph of section.paragraphs ?? []) parts.push(paragraph);
  if (section.list?.length) parts.push(section.list.map(item => `- ${item}`).join('\n'));
  if (section.rows?.length) {
    const headers = section.headers ?? section.rows[0].map((_, index) => `Column ${index + 1}`);
    parts.push([`| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`, ...section.rows.map(row => `| ${row.map(cell => cell.replace(/\|/g, '\\|')).join(' | ')} |`)].join('\n'));
  }
  if (section.code) parts.push(`\`\`\`${section.language ?? 'ts'}\n${section.code}\n\`\`\``);
  return parts.join('\n\n');
}

/** One documentation page as Markdown: title, source URL, description and every section. `opsorama docs` prints these too. */
export function articleMarkdown(article: DocArticle): string {
  return [`## ${article.title}`, `Source: ${articleUrl(article)}`, article.description, ...article.sections.map(sectionText)].join('\n\n');
}

/** llms-full.txt: every documentation page as Markdown, followed by the object list with kits. */
export function llmsFull(): string {
  const articles = docs.map(articleMarkdown);
  const objects = catalogObjects.map(item => `- \`${item.asset ?? item.primitive ?? item.slug}\` — ${item.name} (${item.asset ? `kit \`${objectKit(item.asset)}\`, import from \`@opsorama/objects/${objectKit(item.asset)}\`` : 'scene primitive'}): ${item.description}`);
  return [...INTRO, '', ...articles.flatMap(article => [article, '']), '## Object catalog', '', ...objects, ''].join('\n');
}
