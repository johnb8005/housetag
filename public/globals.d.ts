// Things the browser code uses that TypeScript's DOM types don't know about.

/** MediaPipe Pose, loaded as a global by /mp/pose.js. */
declare class Pose {
  constructor(config: { locateFile: (file: string) => string });
  setOptions(options: Record<string, unknown>): void;
  onResults(
    callback: (results: {
      poseLandmarks?: { x: number; y: number; z: number; visibility?: number }[];
    }) => void,
  ): void;
  initialize(): Promise<void>;
  send(input: { image: HTMLVideoElement | HTMLCanvasElement }): Promise<void>;
  reset(): void;
  close?(): void;
}

interface Window {
  webkitAudioContext?: typeof AudioContext;
  /** Handles for automated checks and the screenshot script. */
  __tag: Record<string, any>;
}
