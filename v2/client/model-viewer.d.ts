// JSX typing for the <model-viewer> web component (@google/model-viewer).
import type React from 'react';

type ModelViewerAttributes = React.HTMLAttributes<HTMLElement> & {
  src?: string;
  poster?: string;
  alt?: string;
  class?: string;
  loading?: 'auto' | 'lazy' | 'eager';
  'auto-rotate'?: string;
  'auto-rotate-delay'?: string;
  'rotation-per-second'?: string;
  'camera-controls'?: string;
  'disable-zoom'?: string;
  'disable-pan'?: string;
  'interaction-prompt'?: string;
  'shadow-intensity'?: string;
  exposure?: string;
  'environment-image'?: string;
  'camera-orbit'?: string;
};

declare module 'react' {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      'model-viewer': ModelViewerAttributes;
    }
  }
}
