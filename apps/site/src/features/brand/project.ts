/** Public attribution and contact details shared by the website links and metadata. */
export const projectIdentity = {
  authorName: 'Tomas Jirsa',
  contactEmail: 'contact@opsorama.dev',
  repositoryUrl: 'https://github.com/tomulin1/opsorama',
} as const;

/**
 * The version of the published @opsorama/* packages, read from packages/core/package.json by next.config.ts
 * and inlined at build time. Every published package shares this version.
 */
export const toolkitVersion = process.env.OPSORAMA_TOOLKIT_VERSION ?? '0.0.0';

/** The header label: "PRE-RELEASE · v0.x.y" while the major version is 0, then "v1.2.3". */
export function toolkitVersionLabel(version: string = toolkitVersion): string {
  return version.startsWith('0.') ? `PRE-RELEASE · v${version}` : `v${version}`;
}
