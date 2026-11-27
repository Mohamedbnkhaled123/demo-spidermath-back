import mongoose, { Types } from 'mongoose';
import { LectureMaterialModel } from '../../../models/lecture-material.model';
import { UnitPackageModel } from '../../../models/unit-package.model';
import { AssessmentModel } from '../../../models/assessment.model';
import { AppError } from '../../../common/utils/app-error.util';
import { ERROR_CODES } from '../../../common/constants/error-codes.constant';
import { CryptoProxyService } from '../../../common/utils/crypto.util';
import { fetchYouTubeVideoDurationSec } from '../utils/youtube-duration.util';
import { publicCmsCache } from '../../../config/cache.config';
import { NotificationFactory } from '../../../common/factories/notification.factory';
import {
  notificationDispatchService,
  resolveContentNotificationRecipients
} from '../../gamification-alerts/services/notification-dispatch.service';
import { parseReorderPayload, buildOrderBulkOps } from '../../../common/utils/reorder.util';

export class AdminLecturesService {
  private normalizePdfMaterials(
    rawList: any[],
    fallbackTitle: string,
    defaultPrintAllowed: boolean
  ): any[] {
    return rawList
      .map((p: any) => {
        const rawId = (p.storage_file_id || p.storageFileId || p.fileId || '').trim();
        const explicitUrl = (p.google_drive_url || p.googleDriveUrl || '').trim();
        return {
          title: p.title || `ملخص ومذكرة: ${fallbackTitle}`,
          storage_file_id: rawId,
          google_drive_url: explicitUrl || (/^https?:\/\//i.test(rawId) ? rawId : ''),
          is_print_allowed:
            p.is_print_allowed !== undefined
              ? !!p.is_print_allowed
              : p.isPrintAllowed !== undefined
                ? !!p.isPrintAllowed
                : defaultPrintAllowed,
          pages_count: Number(p.pages_count || p.pagesCount || 1)
        };
      })
      .filter((p: any) => p.storage_file_id);
  }

  public async createLecture(body: Record<string, any>) {
    const {
      unitId,
      unitPackageId,
      titleAr,
      titleEn,
      youtubeUrl,
      googleDrivePdfFileId,
      isPrintAllowed,
      durationMinutes,
      isFreeTrial,
      xpReward
    } = body;

    const targetUnitId = unitId || unitPackageId;
    if (!targetUnitId || !Types.ObjectId.isValid(targetUnitId)) {
      throw new AppError(
        'يرجى تحديد وحدة دراسية صالحة ومحفوظة بقاعدة البيانات (Valid unitId is required)',
        400,
        ERROR_CODES.BAD_REQUEST_400
      );
    }

    if (!titleAr || !titleAr.trim()) {
      throw new AppError('Lecture title (titleAr) is required', 400, ERROR_CODES.BAD_REQUEST_400);
    }

    const unit = await UnitPackageModel.findById(targetUnitId);
    if (!unit) {
      throw new AppError('Unit package not found', 404, ERROR_CODES.RESOURCE_NOT_FOUND_404);
    }

    const existingCount = await LectureMaterialModel.countDocuments({ unit_package_id: unit._id });

    const trimmedTitleAr = titleAr.trim();
    const trimmedPdfInput = googleDrivePdfFileId ? googleDrivePdfFileId.trim() : '';
    const directPdfUrl = /^https?:\/\//i.test(trimmedPdfInput) ? trimmedPdfInput : '';
    let pdfMaterials: any[] = [];

    if (Array.isArray(body.pdfMaterials) && body.pdfMaterials.length > 0) {
      pdfMaterials = this.normalizePdfMaterials(body.pdfMaterials, trimmedTitleAr, !!isPrintAllowed);
    } else if (trimmedPdfInput) {
      pdfMaterials = [
        {
          title: `ملخص ومذكرة: ${trimmedTitleAr}`,
          storage_file_id: trimmedPdfInput,
          google_drive_url: directPdfUrl,
          is_print_allowed: !!isPrintAllowed,
          pages_count: 1
        }
      ];
    }

    const rawYoutube = youtubeUrl ? youtubeUrl.trim() : '';
    let cleanVideoId = '';
    let encryptedYoutube = '';
    let durationSec = 0;

    if (rawYoutube) {
      cleanVideoId = CryptoProxyService.extractYoutubeId(rawYoutube);
      if (!cleanVideoId) {
        throw new AppError(
          'يرجى إدخال رابط يوتيوب صالح للشرح (YouTube Video URL is invalid)',
          400,
          ERROR_CODES.BAD_REQUEST_400
        );
      }
      encryptedYoutube = CryptoProxyService.encrypt(cleanVideoId);
      durationSec = durationMinutes ? Math.max(0, Math.round(Number(durationMinutes) * 60)) : 300;
      try {
        const ytDuration = await fetchYouTubeVideoDurationSec(cleanVideoId);
        if (ytDuration && ytDuration > 0) {
          durationSec = ytDuration;
        }
      } catch {
        // Keep durationSec fallback
      }
    }

    const isFreeFlag =
      body.isFree !== undefined
        ? !!body.isFree
        : body.is_free !== undefined
          ? !!body.is_free
          : !!isFreeTrial;

    const lecture = await LectureMaterialModel.create({
      unit_package_id: unit._id,
      curriculum: unit.curriculum,
      grade_level: unit.grade_level,
      academic_term: unit.academic_term,
      lecture_title_ar: trimmedTitleAr,
      lecture_title_en: titleEn ? titleEn.trim() : trimmedTitleAr,
      description: '',
      order_index: existingCount + 1,
      youtube_encrypted_id: encryptedYoutube,
      youtube_video_id: cleanVideoId,
      youtube_url: rawYoutube,
      video_duration_sec: durationSec,
      completion_threshold_pct: 85,
      xp_reward_on_complete: xpReward !== undefined ? Number(xpReward) : 50,
      pdf_materials: pdfMaterials,
      google_drive_pdf_id: trimmedPdfInput,
      google_drive_pdf_url: directPdfUrl || pdfMaterials[0]?.google_drive_url || '',
      is_print_allowed: !!isPrintAllowed,
      is_free: isFreeFlag,
      is_free_trial: isFreeFlag,
      is_published: true
    });

    unit.lectures_count = existingCount + 1;
    await unit.save();

    if (mongoose.connection.readyState === 1) {
      try {
        const recipientIds = await resolveContentNotificationRecipients({
          unitPackageId: unit._id,
          isFree: lecture.is_free,
          curriculum: unit.curriculum,
          gradeLevel: unit.grade_level
        });

        if (recipientIds.length > 0) {
          await notificationDispatchService.dispatchMany(
            recipientIds.map((rid) =>
              NotificationFactory.createNewLectureAlert({
                recipientId: rid,
                unitId: unit._id,
                lectureTitleAr: lecture.lecture_title_ar,
                lectureTitleEn: lecture.lecture_title_en,
                unitTitleAr: unit.title_ar
              })
            )
          );
        }
      } catch (notifyErr) {
        console.warn('[AdminLecturesService] Failed to notify students on new lecture:', notifyErr);
      }
    }

    return lecture;
  }

  public async updateLecture(lectureId: string | undefined, body: Record<string, any>) {
    if (!lectureId || !Types.ObjectId.isValid(lectureId)) {
      throw new AppError('Invalid lectureId format', 400, ERROR_CODES.BAD_REQUEST_400);
    }

    const {
      titleAr,
      titleEn,
      youtubeUrl,
      googleDrivePdfFileId,
      isPrintAllowed,
      durationMinutes,
      isFreeTrial,
      isPublished,
      xpReward
    } = body;

    const lecture = await LectureMaterialModel.findById(lectureId);
    if (!lecture) {
      throw new AppError('Lecture not found', 404, ERROR_CODES.RESOURCE_NOT_FOUND_404);
    }

    if (titleAr) lecture.lecture_title_ar = titleAr.trim();
    if (titleEn) lecture.lecture_title_en = titleEn.trim();
    const updatedFree =
      body.isFree !== undefined
        ? !!body.isFree
        : body.is_free !== undefined
          ? !!body.is_free
          : isFreeTrial !== undefined
            ? !!isFreeTrial
            : undefined;
    if (updatedFree !== undefined) {
      lecture.is_free = updatedFree;
      lecture.is_free_trial = updatedFree;
    }
    if (isPublished !== undefined) lecture.is_published = isPublished;
    if (xpReward !== undefined) lecture.xp_reward_on_complete = Number(xpReward);
    if (body.order_index !== undefined || body.order !== undefined) {
      lecture.order_index = Number(body.order_index ?? body.order);
    }

    if (youtubeUrl !== undefined) {
      const rawYt = youtubeUrl ? youtubeUrl.trim() : '';
      if (rawYt) {
        const cleanVideoId = CryptoProxyService.extractYoutubeId(rawYt);
        if (!cleanVideoId) {
          throw new AppError(
            'يرجى إدخال رابط يوتيوب صالح للشرح (YouTube Video URL is invalid or ID could not be extracted)',
            400,
            ERROR_CODES.BAD_REQUEST_400
          );
        }
        lecture.youtube_encrypted_id = CryptoProxyService.encrypt(cleanVideoId);
        lecture.youtube_video_id = cleanVideoId;
        lecture.youtube_url = rawYt;
        try {
          const ytDuration = await fetchYouTubeVideoDurationSec(cleanVideoId);
          if (ytDuration && ytDuration > 0) {
            lecture.video_duration_sec = ytDuration;
          } else if (durationMinutes) {
            lecture.video_duration_sec = Math.round(Number(durationMinutes) * 60);
          }
        } catch {
          if (durationMinutes) {
            lecture.video_duration_sec = Math.round(Number(durationMinutes) * 60);
          }
        }
      } else {
        lecture.youtube_encrypted_id = '';
        lecture.youtube_video_id = '';
        lecture.youtube_url = '';
        lecture.video_duration_sec = 0;
      }
    } else if (durationMinutes && (lecture.youtube_video_id || lecture.youtube_url)) {
      lecture.video_duration_sec = Math.round(Number(durationMinutes) * 60);
    }

    if (body.pdfMaterials !== undefined && Array.isArray(body.pdfMaterials)) {
      lecture.pdf_materials = this.normalizePdfMaterials(
        body.pdfMaterials,
        lecture.lecture_title_ar,
        !!lecture.is_print_allowed
      );
      if (lecture.pdf_materials.length > 0 && lecture.pdf_materials[0]) {
        lecture.google_drive_pdf_id = lecture.pdf_materials[0].storage_file_id;
        lecture.google_drive_pdf_url = lecture.pdf_materials[0].google_drive_url || '';
      } else {
        lecture.google_drive_pdf_id = '';
        lecture.google_drive_pdf_url = '';
      }
    } else if (googleDrivePdfFileId !== undefined) {
      const trimmedUpdatePdf = googleDrivePdfFileId ? googleDrivePdfFileId.trim() : '';
      const directUpdatePdfUrl = /^https?:\/\//i.test(trimmedUpdatePdf) ? trimmedUpdatePdf : '';
      lecture.google_drive_pdf_id = trimmedUpdatePdf;
      lecture.google_drive_pdf_url = directUpdatePdfUrl;
      lecture.pdf_materials = trimmedUpdatePdf
        ? ([
            {
              title: `ملخص ومذكرة: ${lecture.lecture_title_ar}`,
              storage_file_id: trimmedUpdatePdf,
              google_drive_url: directUpdatePdfUrl,
              is_print_allowed:
                isPrintAllowed !== undefined ? !!isPrintAllowed : (lecture.is_print_allowed ?? true),
              pages_count: 1
            }
          ] as any)
        : [];
    }

    if (isPrintAllowed !== undefined) {
      lecture.is_print_allowed = !!isPrintAllowed;
      if (lecture.pdf_materials && lecture.pdf_materials.length > 0) {
        lecture.pdf_materials.forEach((p: any) => {
          p.is_print_allowed = !!isPrintAllowed;
        });
      }
    }

    await lecture.save();
    return lecture;
  }

  public async deleteLecture(lectureId: string | undefined) {
    if (!lectureId || !Types.ObjectId.isValid(lectureId)) {
      throw new AppError('Invalid lectureId format', 400, ERROR_CODES.BAD_REQUEST_400);
    }

    const lecture = await LectureMaterialModel.findById(lectureId);
    if (!lecture) {
      throw new AppError('Lecture not found', 404, ERROR_CODES.RESOURCE_NOT_FOUND_404);
    }

    const unitId = lecture.unit_package_id;
    await LectureMaterialModel.findByIdAndDelete(lectureId);
    await AssessmentModel.updateMany({ lecture_id: lecture._id }, { $set: { lecture_id: null } });
    await UnitPackageModel.findByIdAndUpdate(unitId, { $inc: { lectures_count: -1 } });

    return { deletedId: lectureId };
  }

  public async toggleLectureFree(lectureId: string | undefined) {
    if (!lectureId || !Types.ObjectId.isValid(lectureId)) {
      throw new AppError('Invalid lectureId format', 400, ERROR_CODES.BAD_REQUEST_400);
    }
    const lecture = await LectureMaterialModel.findById(lectureId);
    if (!lecture) {
      throw new AppError('Lecture not found', 404, ERROR_CODES.RESOURCE_NOT_FOUND_404);
    }

    const newStatus = !(lecture.is_free || lecture.is_free_trial);
    lecture.is_free = newStatus;
    lecture.is_free_trial = newStatus;
    await lecture.save();

    publicCmsCache.clear();

    return {
      lecture,
      message: newStatus
        ? 'تم تفعيل إتاحة المحاضرة مجاناً لجميع الطلاب'
        : 'تم قفل المحاضرة لتكون خاصة بالطلاب المشتركين فقط'
    };
  }

  public async reorderLectures(payload: any) {
    const validUpdates = parseReorderPayload(payload, 'lectureIds');
    if (validUpdates.length > 0) {
      await LectureMaterialModel.bulkWrite(buildOrderBulkOps(validUpdates));
      publicCmsCache.clear();
    }

    return { success: true, count: validUpdates.length };
  }
}

export const adminLecturesService = new AdminLecturesService();
