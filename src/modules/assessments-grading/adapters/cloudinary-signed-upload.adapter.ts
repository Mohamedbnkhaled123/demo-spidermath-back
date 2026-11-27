import crypto from 'crypto';
import https from 'https';
import { envConfig } from '../../../config/env.config';
import { AppError } from '../../../common/utils/app-error.util';
import { ERROR_CODES } from '../../../common/constants/error-codes.constant';
import { ROLES, UserRole } from '../../../common/constants/roles.constant';

export type UploadTargetType = 'question' | 'homework' | 'extraction_pdf' | 'extraction_image';
export type CloudinaryResourceType = 'image' | 'raw';

export interface ICloudinarySignaturePayload {
  signature: string;
  timestamp: number;
  folder: string;
  apiKey: string;
  cloudName: string;
  uploadUrl: string;
  resourceType?: CloudinaryResourceType;
}

/**
 * CloudinarySignedUploadAdapter (Multi-Folder Direct Client-to-CDN Upload Adapter)
 * Generates short-lived cryptographic upload signatures for:
 * 1. Permanent Teacher Question Prompt Images ('spider-math-questions/') - SUPER_ADMIN only
 * 2. Ephemeral Student Homework Photos ('spider-math-homework/') - STUDENT only
 * 3. Teacher AI Extraction Source PDFs & Images ('spider-math-extraction-sources/') - SUPER_ADMIN only
 * Zero Binary Routing Through Express: eliminates serverless execution timeouts and 4.5MB payload limits.
 */
export class CloudinarySignedUploadAdapter {
  static readonly QUESTION_FOLDER = 'spider-math-questions';
  static readonly HOMEWORK_FOLDER = 'spider-math-homework';
  static readonly EXTRACTION_SOURCE_FOLDER = 'spider-math-extraction-sources';

  /**
   * Generates a signed upload signature for direct CDN uploads.
   */
  static generateSignature(target: UploadTargetType, userRole: UserRole): ICloudinarySignaturePayload {
    let folder: string;
    let resourceType: CloudinaryResourceType = 'image';

    if (target === 'question') {
      if (userRole !== ROLES.SUPER_ADMIN) {
        throw new AppError(
          'Unauthorized: Only Super Admin can request upload signatures for question images',
          403,
          ERROR_CODES.ROLE_UNAUTHORIZED_403
        );
      }
      folder = this.QUESTION_FOLDER;
      resourceType = 'image';
    } else if (target === 'homework') {
      if (userRole !== ROLES.STUDENT) {
        throw new AppError(
          'Unauthorized: Only Students can request upload signatures for homework submissions',
          403,
          ERROR_CODES.ROLE_UNAUTHORIZED_403
        );
      }
      folder = this.HOMEWORK_FOLDER;
      resourceType = 'image';
    } else if (target === 'extraction_pdf') {
      if (userRole !== ROLES.SUPER_ADMIN) {
        throw new AppError(
          'Unauthorized: Only Super Admin can request upload signatures for extraction PDFs',
          403,
          ERROR_CODES.ROLE_UNAUTHORIZED_403
        );
      }
      folder = this.EXTRACTION_SOURCE_FOLDER;
      resourceType = 'raw';
    } else if (target === 'extraction_image') {
      if (userRole !== ROLES.SUPER_ADMIN) {
        throw new AppError(
          'Unauthorized: Only Super Admin can request upload signatures for extraction images',
          403,
          ERROR_CODES.ROLE_UNAUTHORIZED_403
        );
      }
      folder = this.EXTRACTION_SOURCE_FOLDER;
      resourceType = 'image';
    } else {
      throw new AppError(
        `Invalid upload target: ${target}. Must be 'question', 'homework', 'extraction_pdf', or 'extraction_image'`,
        400,
        ERROR_CODES.BAD_REQUEST_400
      );
    }

    return this.buildSignaturePayload(folder, resourceType);
  }

  /**
   * Generates an ephemeral upload signature scoped strictly to 'spider-math-homework/'
   * for anonymous placement-test ESSAY_PHOTO uploads.
   */
  static generatePlacementHomeworkSignature(): ICloudinarySignaturePayload {
    return this.buildSignaturePayload(this.HOMEWORK_FOLDER, 'image');
  }

  /**
   * Generates a time-limited signed Cloudinary API download URL for raw extraction source files.
   * Acts as a secure fallback if direct CDN delivery is restricted on a Cloudinary account.
   */
  static generateRawDownloadUrl(publicId: string, expiresInSeconds = 3600): string {
    const cleanId = (publicId || '').trim();
    const expectedPrefix = `${this.EXTRACTION_SOURCE_FOLDER}/`;
    if (!cleanId || !cleanId.startsWith(expectedPrefix) || cleanId.includes('..')) {
      throw new AppError(
        'Invalid extraction source publicId',
        400,
        ERROR_CODES.BAD_REQUEST_400
      );
    }

    const timestamp = Math.floor(Date.now() / 1000);
    const expiresAt = timestamp + Math.max(60, Math.min(86400, Math.floor(expiresInSeconds)));
    const toSign = `expires_at=${expiresAt}&public_id=${cleanId}&timestamp=${timestamp}&type=upload${envConfig.CLOUDINARY_API_SECRET}`;
    const signature = crypto.createHash('sha1').update(toSign).digest('hex');

    const query = new URLSearchParams({
      api_key: envConfig.CLOUDINARY_API_KEY,
      expires_at: String(expiresAt),
      public_id: cleanId,
      signature,
      timestamp: String(timestamp),
      type: 'upload'
    });

    return `https://api.cloudinary.com/v1_1/${envConfig.CLOUDINARY_CLOUD_NAME}/raw/download?${query.toString()}`;
  }

  /**
   * Server-side authenticated fetch for a signed raw extraction asset on Cloudinary.
   * Used only as a CORS-safe fallback when browser direct fetch to CDN/API is blocked.
   * Strictly scoped to 'spider-math-extraction-sources/' and Cloudinary hosts only.
   */
  static async fetchSignedRawAssetBuffer(
    publicId: string,
    maxBytes = 10 * 1024 * 1024
  ): Promise<Buffer> {
    const initialUrl = this.generateRawDownloadUrl(publicId, 300);

    const fetchWithRedirects = (targetUrl: string, redirectsRemaining: number): Promise<Buffer> =>
      new Promise<Buffer>((resolve, reject) => {
        let parsedUrl: URL;
        try {
          parsedUrl = new URL(targetUrl);
        } catch {
          reject(new AppError('Invalid upstream download URL', 502, ERROR_CODES.BAD_REQUEST_400));
          return;
        }

        const host = parsedUrl.hostname.toLowerCase();
        if (parsedUrl.protocol !== 'https:' || (!host.endsWith('.cloudinary.com') && host !== 'cloudinary.com')) {
          reject(new AppError('Blocked non-Cloudinary redirect host', 502, ERROR_CODES.BAD_REQUEST_400));
          return;
        }

        const req = https.get(targetUrl, (res) => {
          const status = res.statusCode || 0;
          if ((status === 301 || status === 302 || status === 303 || status === 307 || status === 308) && res.headers.location) {
            res.resume();
            if (redirectsRemaining <= 0) {
              reject(new AppError('Too many upstream redirects', 502, ERROR_CODES.BAD_REQUEST_400));
              return;
            }
            const nextUrl = new URL(res.headers.location, targetUrl).toString();
            fetchWithRedirects(nextUrl, redirectsRemaining - 1).then(resolve, reject);
            return;
          }

          if (status < 200 || status >= 300) {
            res.resume();
            reject(new AppError(`Upstream Cloudinary download failed (HTTP ${status})`, 502, ERROR_CODES.BAD_REQUEST_400));
            return;
          }

          const chunks: Buffer[] = [];
          let totalBytes = 0;

          res.on('data', (chunk: Buffer) => {
            totalBytes += chunk.length;
            if (totalBytes > maxBytes) {
              req.destroy();
              reject(new AppError('Extraction source exceeds maximum download size', 413, ERROR_CODES.BAD_REQUEST_400));
              return;
            }
            chunks.push(chunk);
          });

          res.on('end', () => resolve(Buffer.concat(chunks)));
          res.on('error', (err) => reject(err));
        });

        req.setTimeout(12000, () => {
          req.destroy();
          reject(new AppError('Timed out downloading extraction source from Cloudinary', 504, ERROR_CODES.BAD_REQUEST_400));
        });
        req.on('error', (err) => reject(err));
      });

    return fetchWithRedirects(initialUrl, 3);
  }

  /**
   * Best-effort cleanup of replaced or deleted extraction source assets on Cloudinary.
   * Strictly scoped to 'spider-math-extraction-sources/' so question/homework folders are never touched.
   */
  static async deleteExtractionAssets(
    publicIds: string[],
    resourceType: CloudinaryResourceType
  ): Promise<void> {
    if (envConfig.NODE_ENV === 'test') return;
    const expectedPrefix = `${this.EXTRACTION_SOURCE_FOLDER}/`;
    const scopedIds = Array.from(
      new Set(
        (publicIds || [])
          .map((id) => (id || '').trim())
          .filter((id) => id.startsWith(expectedPrefix) && !id.includes('..'))
      )
    );
    if (scopedIds.length === 0) return;

    const cloudName = envConfig.CLOUDINARY_CLOUD_NAME;
    const apiKey = envConfig.CLOUDINARY_API_KEY;
    const apiSecret = envConfig.CLOUDINARY_API_SECRET;
    if (!cloudName || !apiKey || !apiSecret) return;

    for (const publicId of scopedIds) {
      try {
        const timestamp = Math.floor(Date.now() / 1000);
        const toSign = `public_id=${publicId}&timestamp=${timestamp}${apiSecret}`;
        const signature = crypto.createHash('sha1').update(toSign).digest('hex');
        const body = new URLSearchParams({
          public_id: publicId,
          timestamp: String(timestamp),
          api_key: apiKey,
          signature
        }).toString();

        await new Promise<void>((resolve) => {
          const req = https.request(
            {
              hostname: 'api.cloudinary.com',
              path: `/v1_1/${cloudName}/${resourceType}/destroy`,
              method: 'POST',
              headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'Content-Length': Buffer.byteLength(body)
              }
            },
            (res) => {
              res.on('data', () => {});
              res.on('end', () => resolve());
            }
          );
          req.on('error', () => resolve());
          req.setTimeout(4000, () => {
            req.destroy();
            resolve();
          });
          req.write(body);
          req.end();
        });
      } catch {
        // Non-fatal cleanup
      }
    }
  }

  /**
   * Triggers Cloudinary Admin API deletion of all uploaded image resources matching a folder prefix.
   * Resilient to network/mock environments so maintenance endpoints never crash offline.
   */
  static async purgeFolderPrefix(prefix: string): Promise<void> {
    const cloudName = envConfig.CLOUDINARY_CLOUD_NAME;
    const apiKey = envConfig.CLOUDINARY_API_KEY;
    const apiSecret = envConfig.CLOUDINARY_API_SECRET;
    if (!cloudName || !apiKey || !apiSecret) return;

    const cleanPrefix = (prefix || '').trim();
    if (!cleanPrefix || cleanPrefix.includes('..')) return;

    try {
      const authHeader = 'Basic ' + Buffer.from(`${apiKey}:${apiSecret}`).toString('base64');
      const requestOptions = {
        hostname: 'api.cloudinary.com',
        path: `/v1_1/${cloudName}/resources/image/upload?prefix=${encodeURIComponent(cleanPrefix)}`,
        method: 'DELETE',
        headers: {
          Authorization: authHeader
        }
      };

      await new Promise<void>((resolve) => {
        const req = https.request(requestOptions, (res) => {
          res.on('data', () => {});
          res.on('end', () => resolve());
        });
        req.on('error', () => resolve());
        req.end();
      });
    } catch {
      // Graceful fallback for offline / mock testing
    }
  }

  private static buildSignaturePayload(
    folder: string,
    resourceType: CloudinaryResourceType = 'image'
  ): ICloudinarySignaturePayload {
    const timestamp = Math.floor(Date.now() / 1000);

    // Cloudinary signature calculation: sorted params "folder=...&timestamp=..." + api_secret
    const toSign = `folder=${folder}&timestamp=${timestamp}${envConfig.CLOUDINARY_API_SECRET}`;
    const signature = crypto.createHash('sha1').update(toSign).digest('hex');

    return {
      signature,
      timestamp,
      folder,
      apiKey: envConfig.CLOUDINARY_API_KEY,
      cloudName: envConfig.CLOUDINARY_CLOUD_NAME,
      uploadUrl: `https://api.cloudinary.com/v1_1/${envConfig.CLOUDINARY_CLOUD_NAME}/${resourceType}/upload`,
      resourceType
    };
  }
}
