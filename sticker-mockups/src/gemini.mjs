// Generative engine: asks Gemini to place the sticker on the same stock scene.
// Follows the project's Gemini tutorial: labelled images, one image per call, save what was sent.
//
// Auth (either):
//   GEMINI_API_KEY=...                                  -> Google AI Studio key (quick test)
//   GOOGLE_CLOUD_PROJECT=... [GOOGLE_CLOUD_LOCATION=global] after `gcloud auth application-default login`
import fs from "node:fs/promises";
import path from "node:path";
import { GoogleGenAI } from "@google/genai";

// Model IDs change; check the pricing / model page before relying on this default.
export const MODEL = process.env.GEMINI_IMAGE_MODEL ?? "gemini-nano-banana-2.1";
export const IMAGE_SIZE = process.env.GEMINI_IMAGE_SIZE ?? "1K";

export function geminiConfigured() {
  return !!(process.env.GEMINI_API_KEY || process.env.GOOGLE_CLOUD_PROJECT);
}

function client() {
  if (process.env.GEMINI_API_KEY) return new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  return new GoogleGenAI({
    enterprise: true,
    project: process.env.GOOGLE_CLOUD_PROJECT,
    location: process.env.GOOGLE_CLOUD_LOCATION ?? "global",
  });
}

export function buildPrompt(scene, opts) {
  const size = `${opts.widthCm.toFixed(1)} cm x ${opts.heightCm.toFixed(1)} cm`;
  return [
    `Generate a photo: Image 1 with exactly one change, the sticker from Image 2 applied to it.`,
    `Place the sticker ${scene.geminiHint}.`,
    `Real-world size of the sticker: ${size} (${scene.referenceObject}); keep that proportion to the object.`,
    `Follow the surface's perspective, curvature and lighting. Add a very subtle contact shadow and no other changes.`,
    `Keep the sticker's artwork, colours, shape${opts.border ? " and its white border" : ""} exactly as in Image 2: do not redraw, restyle, recolour, crop or add text.`,
    `Keep everything else in Image 1 unchanged (same framing, background, object, lighting).`,
  ].join(" ");
}

/** Returns {png: Buffer, meta}. Throws if no image came back (usually a safety filter). */
export async function geminiMockup(scene, sceneFilePath, sticker, opts) {
  const ai = client();
  const prompt = buildPrompt(scene, opts);
  const [scenePng, label] = [await fs.readFile(sceneFilePath), path.basename(sceneFilePath)];
  const parts = [
    { text: `Image 1: ${label}. The scene photo, to be used as the unchanged base.` },
    { inlineData: { data: scenePng.toString("base64"), mimeType: "image/png" } },
    { text: "Image 2: sticker.png. The sticker to apply, exactly as it is (transparent background outside its cut line)." },
    { inlineData: { data: sticker.png.toString("base64"), mimeType: "image/png" } },
    { text: prompt },
  ];
  const res = await ai.models.generateContent({
    model: MODEL,
    contents: [{ role: "user", parts }],
    config: {
      systemInstruction: "The base photo comes only from Image 1. The sticker artwork comes only from Image 2. Do not invent other stickers or text.",
      responseModalities: ["IMAGE"],
      imageConfig: { imageSize: IMAGE_SIZE }, // outputMimeType is Google Cloud only, so it is omitted here
    },
  });
  const cand = res.candidates?.[0];
  const img = cand?.content?.parts?.find((p) => p.inlineData)?.inlineData;
  if (!img) throw new Error(`No image returned (finishReason=${cand?.finishReason})`);
  return {
    png: Buffer.from(img.data, "base64"),
    meta: { model: MODEL, imageSize: IMAGE_SIZE, prompt, scene: scene.id, opts, usage: res.usageMetadata ?? null },
  };
}
