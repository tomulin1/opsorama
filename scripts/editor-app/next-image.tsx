/** Stand-in for next/image in the editor page that opsorama edit serves: a plain image element. */
import type { ImgHTMLAttributes } from 'react';

/** next/image props the plain image ignores. */
type NextOnly = { unoptimized?: boolean; priority?: boolean };

export default function Image(props: ImgHTMLAttributes<HTMLImageElement> & NextOnly) {
  const image: ImgHTMLAttributes<HTMLImageElement> & NextOnly = { ...props };
  delete image.unoptimized; delete image.priority;
  // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
  return <img {...image} />;
}
