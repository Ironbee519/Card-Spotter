import { loadLibrary } from "./library.ts";
import { loadOpenCv, recognizeImage } from "./recognize.ts";
import type { ImageRGBA, Recognition } from "./types.ts";

export type Engine = {
  recognize: (image: ImageRGBA) => Recognition;
};

export async function createEngine(): Promise<Engine> {
  const [cv, library] = await Promise.all([loadOpenCv(), loadLibrary()]);
  return {
    recognize(image) {
      return recognizeImage(cv, library, image);
    },
  };
}
