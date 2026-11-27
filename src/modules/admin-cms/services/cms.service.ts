import { CmsConfigModel, ICmsConfig } from '../../../models/cms-config.model';
import { UnitPackageModel } from '../../../models/unit-package.model';
import { AssessmentModel } from '../../../models/assessment.model';
import { DEFAULT_CURRICULA_TRACKS } from '../../../common/constants/curriculum-hierarchy.constant';
import { curriculumTreeService } from '../../public-discovery/services/curriculum-tree.service';
import { publicCmsCache } from '../../../config/cache.config';
import { UpdateCmsDto } from '../dto/update-cms.dto';
import {
  buildCmsUpdatePayload,
  buildDefaultCmsSeed,
  normalizePublicLandingPayload
} from './cms-payload.mapper';

const CMS_CACHE_KEY = 'MAIN_SITE_CONFIG';
const CMS_CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

export class CmsService {
  /**
   * Default fallback curricula tracks
   */
  public static readonly DEFAULT_TRACKS = DEFAULT_CURRICULA_TRACKS;

  /**
   * Retrieves Landing Page public configuration.
   * Utilizes RAM-first LRUCache with 12-hour TTL to shield MongoDB from anonymous visitor spikes.
   */
  public async getPublicLandingData(): Promise<ICmsConfig> {
    const cached = publicCmsCache.get(CMS_CACHE_KEY) as ICmsConfig | undefined;
    if (cached) {
      return cached;
    }

    let config: any = await CmsConfigModel.findOne({ singleton_key: 'MAIN_SITE_CONFIG' }).lean();

    if (!config) {
      const created = await CmsConfigModel.create(buildDefaultCmsSeed());
      config = created.toObject();
    }

    const normalized = normalizePublicLandingPayload(config);

    publicCmsCache.set(CMS_CACHE_KEY, normalized as any, CMS_CACHE_TTL_MS);

    return normalized as unknown as ICmsConfig;
  }

  /**
   * Updates Landing Page CMS configuration by Super Admin.
   * Atomically invalidates publicCmsCache entry so updates reflect instantly.
   */
  public async updateCmsConfig(dto: UpdateCmsDto): Promise<ICmsConfig> {
    const updatePayload = buildCmsUpdatePayload(dto);

    const updated = await CmsConfigModel.findOneAndUpdate(
      { singleton_key: 'MAIN_SITE_CONFIG' },
      { $set: updatePayload },
      { new: true, upsert: true }
    ).lean();

    // Invalidate cache immediately (both cache keys)
    publicCmsCache.delete(CMS_CACHE_KEY);
    publicCmsCache.delete('CMS_MAIN_SITE_CONFIG');

    return updated as unknown as ICmsConfig;
  }

  /**
   * Retrieves array of active grade codes and the configured curricula tracks.
   */
  public async getActiveGrades(): Promise<{ activeGrades: string[]; curriculaTracks: any[] }> {
    const config = await this.getPublicLandingData();
    const activeGrades = (config as any).activeGrades || (config as any).active_grades || ['SEC_3'];
    let curriculaTracks = (config as any).curricula_tracks || (config as any).curriculaTracks;
    if (!curriculaTracks || !Array.isArray(curriculaTracks) || curriculaTracks.length === 0) {
      curriculaTracks = CmsService.DEFAULT_TRACKS;
    } else {
      curriculaTracks = curriculaTracks.map((t: any) => {
        if (t.code === 'INTERNATIONAL') {
          const defaultIntl = DEFAULT_CURRICULA_TRACKS.find((d) => d.code === 'INTERNATIONAL');
          const isLegacyName = !t.nameAr || t.nameAr.includes('البريطانية');
          const hasIncompleteGrades = !t.grades || t.grades.length <= 4;
          return {
            ...t,
            nameAr: isLegacyName ? 'المناهج الدولية' : t.nameAr,
            nameEn: isLegacyName ? 'International Curriculum' : (t.nameEn || 'International Curriculum'),
            divisions: (!t.divisions || t.divisions.length === 0) ? defaultIntl?.divisions : t.divisions,
            grades: hasIncompleteGrades ? defaultIntl?.grades : t.grades
          };
        }
        return t;
      });
    }
    return { activeGrades, curriculaTracks };
  }

  /**
   * Updates active grade codes and optional curricula tracks in CMS config.
   */
  public async updateActiveGrades(
    grades: string[],
    curriculaTracks?: any[]
  ): Promise<{ activeGrades: string[]; curriculaTracks: any[] }> {
    const payload: any = { active_grades: grades };
    let normalizedTracks = curriculaTracks;
    if (curriculaTracks && Array.isArray(curriculaTracks)) {
      normalizedTracks = curriculaTracks.map((track: any) => ({
        ...track,
        grades: Array.isArray(track.grades)
          ? track.grades.map((g: any, idx: number) => ({
              ...g,
              order: typeof g?.order === 'number' && Number.isFinite(g.order) ? g.order : idx + 1
            }))
          : []
      }));
      payload.curricula_tracks = normalizedTracks;
    }

    // Detect any deleted grades and safely unpublish their units and assessments
    if (curriculaTracks && Array.isArray(curriculaTracks)) {
      const currentConfig: any = await CmsConfigModel.findOne({ singleton_key: 'MAIN_SITE_CONFIG' }).lean();
      const oldTracks = currentConfig?.curricula_tracks || DEFAULT_CURRICULA_TRACKS;

      const newGradeCodesPerCurriculum = new Map<string, Set<string>>();
      for (const track of curriculaTracks) {
        newGradeCodesPerCurriculum.set(
          track.code,
          new Set((track.grades || []).map((g: any) => g.code))
        );
      }

      for (const oldTrack of oldTracks) {
        const newGradesSet = newGradeCodesPerCurriculum.get(oldTrack.code);
        for (const oldGrade of oldTrack.grades || []) {
          if (!newGradesSet || !newGradesSet.has(oldGrade.code)) {
            await Promise.all([
              UnitPackageModel.updateMany(
                { curriculum: oldTrack.code, grade_level: oldGrade.code },
                { $set: { is_published: false } }
              ),
              AssessmentModel.updateMany(
                { curriculum: oldTrack.code, grade_level: oldGrade.code },
                { $set: { is_published: false } }
              )
            ]);
          }
        }
      }
    }

    await this.updateCmsConfig(payload);

    // Invalidate CMS_MAIN_SITE_CONFIG, PUBLIC_CURRICULUM_TREE, and units_catalog:*
    publicCmsCache.delete('MAIN_SITE_CONFIG');
    publicCmsCache.delete('CMS_MAIN_SITE_CONFIG');
    curriculumTreeService.invalidateCache();
    publicCmsCache.deleteByPattern(/^units_catalog:/);
    return {
      activeGrades: grades,
      curriculaTracks: normalizedTracks || CmsService.DEFAULT_TRACKS
    };
  }
}

export const cmsService = new CmsService();
