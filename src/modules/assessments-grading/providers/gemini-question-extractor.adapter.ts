import {
  IAiQuestionExtractorProvider,
  IExtractionOptions,
  IExtractedQuestionItem
} from './ai-question-extractor.provider';
import { AppError } from '../../../common/utils/app-error.util';
import { ErrorCode, ERROR_CODES } from '../../../common/constants/error-codes.constant';
import {
  buildGeminiExtractionRequestBody,
  parseAndSanitizeGeminiQuestions
} from './gemini-extraction-prompt-and-parser';

function resolveValidApiKey(key?: string): string {
  const trimmed = (key || '').trim();
  if (!trimmed || trimmed.startsWith('your_') || trimmed.includes('example') || trimmed.length < 20) {
    return '';
  }
  return trimmed;
}

export class GeminiQuestionExtractorAdapter implements IAiQuestionExtractorProvider {
  readonly providerId = 'gemini';
  private readonly apiKey: string;
  private readonly model: string;
  private readonly fallbackModel: string;
  private static readonly PER_MODEL_TIMEOUT_MS = 10000;

  constructor(apiKey?: string, model?: string, fallbackModel?: string) {
    this.apiKey = resolveValidApiKey(apiKey) || resolveValidApiKey(process.env.GEMINI_API_KEY);
    this.model = this.normalizeModelName(
      model || process.env.GEMINI_MODEL || process.env.GEMINI_EXTRACTION_MODEL || 'gemini-3.5-flash-lite'
    );
    this.fallbackModel = this.normalizeModelName(
      fallbackModel || process.env.GEMINI_FALLBACK_MODEL || 'gemini-3-flash-preview'
    );
  }

  /**
   * Normalizes model aliases to valid Gemini API model identifiers.
   * e.g., maps 'gemini-3.1-pro' to 'gemini-3.1-pro-preview', and legacy models to current versions.
   */
  private normalizeModelName(rawModel: string): string {
    const trimmed = (rawModel || '').trim();
    if (!trimmed) return 'gemini-3.5-flash-lite';
    if (trimmed === 'gemini-3.1-pro') return 'gemini-3.1-pro-preview';
    if (trimmed === 'gemini-2.5-pro') return 'gemini-3.1-pro-preview';
    if (trimmed === 'gemini-2.5-flash') return 'gemini-3.5-flash-lite';
    if (trimmed === 'gemini-2.5-flash-lite') return 'gemini-3.5-flash-lite';
    if (trimmed === 'gemini-3-flash') return 'gemini-3.5-flash-lite';
    if (trimmed === 'gemini-3.5-flash') return 'gemini-3.5-flash-lite';
    return trimmed;
  }

  async extractQuestions(options: IExtractionOptions): Promise<IExtractedQuestionItem[]> {
    const customKeyProvided = Boolean(options.apiKey && options.apiKey.trim());
    const effectiveApiKey = (options.apiKey ? options.apiKey.trim() : '') || this.apiKey;
    if (!effectiveApiKey) {
      throw new AppError(
        'GEMINI_API_KEY is not configured on the server. Please add GEMINI_API_KEY to your environment variables or provide it in the extraction request.',
        400,
        ERROR_CODES.BAD_REQUEST_400
      );
    }

    // Strip data URL prefix if present (e.g., data:image/webp;base64,...)
    const cleanBase64 = options.imageBase64.includes(';base64,')
      ? options.imageBase64.split(';base64,')[1]
      : options.imageBase64.trim();

    if (!cleanBase64) {
      throw new AppError(
        'Invalid or empty base64 image data.',
        400,
        ERROR_CODES.BAD_REQUEST_400
      );
    }

    const requestBody = buildGeminiExtractionRequestBody(options, cleanBase64);

    const rawCandidate = await this.executeGeminiWithFallback(
      requestBody,
      effectiveApiKey,
      customKeyProvided
    );

    if (!rawCandidate) {
      return [];
    }

    return this.parseAndSanitizeGeminiOutput(rawCandidate, options.mode);
  }

  /**
   * Executes the Gemini generateContent call, automatically falling back across models
   * if the primary model hits quota (HTTP 429), model deprecation (HTTP 404), or server load (HTTP 503/500).
   */
  private async executeGeminiWithFallback(
    requestBody: any,
    apiKey: string,
    isCustomKey: boolean
  ): Promise<string | null> {
    const candidateModels: string[] = Array.from(
      new Set([
        'gemini-3.5-flash-lite',
        'gemini-3-flash-preview',
        this.model,
        this.fallbackModel,
        'gemini-3.5-flash',
        'gemini-flash-lite-latest',
        'gemini-flash-latest',
        'gemini-3.8-flash'
      ])
    ).filter((m): m is string => Boolean(m));

    let lastError: Error | null = null;

    for (let i = 0; i < candidateModels.length; i++) {
      const modelName = candidateModels[i]!;
      const isLast = i === candidateModels.length - 1;

      try {
        const result = await this.callGeminiModel(modelName, requestBody, !isLast, apiKey);
        if (result !== null) {
          return result;
        }
      } catch (err: any) {
        lastError = err;

        // If the error is an Authentication error (401/403 or 400 invalid API key),
        // do not waste time cycling through other models with the same broken key.
        const isAuthOrBadKey =
          err instanceof AppError &&
          (err.statusCode === 400 || err.statusCode === 401 || err.statusCode === 403) &&
          /api[ _-]?key|unauthorized|forbidden|invalid argument/i.test(err.message);

        if (isAuthOrBadKey) {
          if (isCustomKey) {
            throw new AppError(
              `The provided custom Gemini API key is invalid or unauthorized: ${err.message}. Please check your key or clear it to use the platform default.`,
              400,
              ERROR_CODES.BAD_REQUEST_400
            );
          }
          throw err;
        }

        if (isLast) {
          throw err;
        }
        console.warn(
          `[GeminiQuestionExtractorAdapter] Model "${modelName}" failed: ${err.message}. Cascading to next candidate...`
        );
      }
    }

    if (lastError) {
      throw lastError;
    }

    return null;
  }

  private buildModelRequestBody(requestBody: any, modelName: string, includeThinkingLow: boolean): any {
    const isGeminiFlashOr3 = /gemini-3|flash/i.test(modelName);
    if (!includeThinkingLow || !isGeminiFlashOr3) {
      return requestBody;
    }
    return {
      ...requestBody,
      generationConfig: {
        ...(requestBody.generationConfig || {}),
        thinkingConfig: { thinkingLevel: 'LOW' }
      }
    };
  }

  private async callGeminiModel(
    modelName: string,
    requestBody: any,
    allowFallback: boolean,
    apiKey: string,
    includeThinkingLow = true
  ): Promise<string | null> {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      modelName
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const effectiveBody = this.buildModelRequestBody(requestBody, modelName, includeThinkingLow);
    const controller = new AbortController();
    const timeoutHandle = setTimeout(() => controller.abort(), GeminiQuestionExtractorAdapter.PER_MODEL_TIMEOUT_MS);

    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify(effectiveBody),
        signal: controller.signal
      });
    } catch (networkError: any) {
      const isTimeout = networkError?.name === 'AbortError' || /abort/i.test(String(networkError?.message || ''));
      if (allowFallback) {
        console.warn(
          `[GeminiQuestionExtractorAdapter] ${isTimeout ? `Timeout (${GeminiQuestionExtractorAdapter.PER_MODEL_TIMEOUT_MS / 1000}s)` : 'Network error'} calling "${modelName}": ${networkError?.message}. Falling back...`
        );
        return null;
      }
      throw new AppError(
        isTimeout
          ? `AI extraction timed out after ${GeminiQuestionExtractorAdapter.PER_MODEL_TIMEOUT_MS / 1000}s while calling ${modelName}. Please try again.`
          : `Failed to communicate with Gemini AI API: ${networkError?.message || networkError}`,
        isTimeout ? 504 : 502,
        ERROR_CODES.INTERNAL_SERVER_ERROR_500
      );
    } finally {
      clearTimeout(timeoutHandle);
    }

    if (!response.ok) {
      const errorText = await response.text();
      if (
        response.status === 400 &&
        includeThinkingLow &&
        /thinkinglevel|thinkingconfig/i.test(errorText)
      ) {
        return this.callGeminiModel(modelName, requestBody, allowFallback, apiKey, false);
      }

      let parsedError: any = null;
      try {
        parsedError = JSON.parse(errorText);
      } catch {
        // use raw errorText
      }

      if (
        allowFallback &&
        (response.status === 429 ||
          response.status === 404 ||
          response.status === 503 ||
          response.status === 500)
      ) {
        console.warn(
          `[GeminiQuestionExtractorAdapter] Model "${modelName}" returned HTTP ${response.status}. Cascading to fallback model...`
        );
        return null;
      }

      const message =
        parsedError?.error?.message ||
        `Gemini API returned HTTP ${response.status}: ${errorText.substring(0, 300)}`;

      const isAuthError =
        response.status === 401 ||
        response.status === 403 ||
        (response.status === 400 && /api[ _-]?key|permission_denied/i.test(message));

      const isQuotaError =
        response.status === 429 ||
        /quota|exhausted|rate limit/i.test(message);

      let statusCode = 400;
      let errorCode: ErrorCode = ERROR_CODES.BAD_REQUEST_400;

      if (isQuotaError) {
        statusCode = 429;
        errorCode = ERROR_CODES.TOO_MANY_REQUESTS_429;
      } else if (isAuthError) {
        statusCode = 401;
        errorCode = ERROR_CODES.UNAUTHORIZED_401;
      } else if (response.status >= 500) {
        statusCode = 502;
        errorCode = ERROR_CODES.INTERNAL_SERVER_ERROR_500;
      }

      throw new AppError(
        isQuotaError
          ? `Gemini quota exceeded on candidate models. Please provide a custom Gemini API key or try again later.`
          : `AI extraction service error (${modelName}): ${message}`,
        statusCode,
        errorCode
      );
    }

    const data: any = await response.json();
    const candidate = data?.candidates?.[0];
    if (!candidate?.content?.parts) {
      return null;
    }

    // Extract non-thought text parts (compatible with thinking and multimodal models)
    const textParts = candidate.content.parts.filter(
      (p: any) => !p.thought && typeof p.text === 'string'
    );
    if (textParts.length > 0) {
      return textParts.map((p: any) => p.text).join('\n');
    }

    return candidate.content.parts[0]?.text || null;
  }

  /**
   * Delegates to pure parser/sanitizer to preserve public API and test compatibility.
   */
  parseAndSanitizeGeminiOutput(rawText: string, mode?: string): IExtractedQuestionItem[] {
    return parseAndSanitizeGeminiQuestions(rawText, mode);
  }
}
