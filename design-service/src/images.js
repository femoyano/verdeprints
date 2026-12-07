/**
 * Upload checks and image loading (F01, F02, F03).
 * The file type is read from the file's content, never from its name.
 */
import sharp from "sharp";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { findCut, workingSize } from "../shared/imageops.js";

/** Detects PNG, JPEG or WebP from the first bytes. Returns the MIME type or null. */
export function sniffImageType(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) return "image/png";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

export const ACCEPTED_TEXT = "PNG, JPG or WebP";

/**
 * Turns an upload into the "master" image used for printing: orientation from
 * the camera applied (like the browser does), converted to sRGB, saved as PNG
 * with any transparency kept. Throws an Error with a customer-readable message.
 */
export async function makeMaster(buf, { maxPixels }) {
  let img;
  try {
    img = sharp(buf, { limitInputPixels: maxPixels, failOn: "error" }).rotate().toColourspace("srgb");
    const { data, info } = await img.png({ compressionLevel: 6 }).toBuffer({ resolveWithObject: true });
    return { png: data, width: info.width, height: info.height };
  } catch (e) {
    if (/pixel limit/i.test(String(e && e.message))) throw new Error("This image has too many pixels. Please upload a smaller version.");
    throw new Error(`This file could not be read as an image. Please upload a ${ACCEPTED_TEXT} file.`);
  }
}

/** Loads the master image and finds its die-cut outline at the same working size the browser uses. */
export async function loadArtwork(masterPng) {
  const image = await loadImage(masterPng);
  const [ww, wh] = workingSize(image.width, image.height);
  const wc = createCanvas(ww, wh);
  const x = wc.getContext("2d");
  x.imageSmoothingQuality = "high";
  x.drawImage(image, 0, 0, ww, wh);
  const cut = findCut(x.getImageData(0, 0, ww, wh));
  return { image, width: image.width, height: image.height, cut };
}
