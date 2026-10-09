const VISION_ENDPOINT = 'https://vision.googleapis.com/v1/images:annotate';

export class HandwritingError extends Error {
  constructor(message: string, readonly status = 502) {
    super(message);
    this.name = 'HandwritingError';
  }
}

export interface HandwritingRecognizer {
  recognize(base64Image: string): Promise<string>;
}

interface VisionResponse {
  responses?: Array<{
    fullTextAnnotation?: { text?: string };
    textAnnotations?: Array<{ description?: string }>;
    error?: { message?: string };
  }>;
  error?: { message?: string };
}

/** Reads handwriting through Google Cloud Vision's DOCUMENT_TEXT_DETECTION feature. */
export function createVisionRecognizer(
  apiKey: string,
  languageHints: string[],
  fetchImpl: typeof fetch = fetch,
): HandwritingRecognizer {
  return {
    async recognize(base64Image) {
      const res = await fetchImpl(`${VISION_ENDPOINT}?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requests: [
            {
              image: { content: base64Image },
              features: [{ type: 'DOCUMENT_TEXT_DETECTION' }],
              ...(languageHints.length > 0 && { imageContext: { languageHints } }),
            },
          ],
        }),
        signal: AbortSignal.timeout(15_000),
      });

      const body = (await res.json().catch(() => ({}))) as VisionResponse;
      if (!res.ok) {
        throw new HandwritingError(body.error?.message ?? `Vision API responded with ${res.status}`);
      }

      const result = body.responses?.[0];
      if (result?.error) {
        throw new HandwritingError(result.error.message ?? 'Vision API could not read the image');
      }

      const text = result?.fullTextAnnotation?.text ?? result?.textAnnotations?.[0]?.description ?? '';
      return normalizeRecognizedText(text);
    },
  };
}

/** Handwriting usually wraps mid-sentence; join lines back into flowing prose. */
export function normalizeRecognizedText(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.replace(/\s*\n\s*/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}
