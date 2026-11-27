import { Types } from 'mongoose';
import { UnitPackageModel, IUnitPackage } from '../../../models/unit-package.model';
import { LectureMaterialModel } from '../../../models/lecture-material.model';
import { AssessmentModel } from '../../../models/assessment.model';
import { UserModel } from '../../../models/user.model';
import { publicCmsCache } from '../../../config/cache.config';
import { AppError } from '../../../common/utils/app-error.util';
import { ERROR_CODES } from '../../../common/constants/error-codes.constant';
import { ROLES } from '../../../common/constants/roles.constant';
import { getCompatibleCurriculumsForQuery } from '../../../common/constants/curriculum-hierarchy.constant';
import { getActiveSubscribedUnitIds } from '../../../common/utils/academic-access.util';
import { parseReorderPayload, buildOrderBulkOps } from '../../../common/utils/reorder.util';
import { UnitsQueryDto } from '../dto/units-query.dto';
import { CreateUnitPackageDto, UpdateUnitPackageDto } from '../dto/unit-crud.dto';
import { unitContentsHydratorService } from './unit-contents-hydrator.service';

export class UnitsService {
  /**
   * Retrieves all unit packages in the platform for Super Admin management.
   */
  public async getAllUnitsAdmin() {
    return UnitPackageModel.find({})
      .sort({ curriculum: 1, grade_level: 1, order_index: 1, createdAt: 1 })
      .lean();
  }

  /**
   * Retrieves published educational units and revision packages.
   * Scoped by the 5-level compound index and optionally hydrated with isSubscribed flag.
   */
  public async getUnitsCatalog(
    query: UnitsQueryDto,
    studentId?: string,
    isSuperAdmin: boolean = false
  ) {
    const isAnonymousVisitor = (!studentId || !Types.ObjectId.isValid(studentId)) && !isSuperAdmin;
    const cacheKey = `units_catalog:${query.curriculum || 'ALL'}:${query.gradeLevel || 'ALL'}:${query.term || 'ALL'}:${query.type || 'ALL'}`;

    if (isAnonymousVisitor) {
      const cached = publicCmsCache.get(cacheKey) as any[] | undefined;
      if (cached) {
        return cached;
      }
    }

    let filter: Record<string, unknown> = isSuperAdmin ? {} : { is_published: true };
    let preloadedActiveSubs: any[] | null = null;

    if (!isSuperAdmin && studentId && Types.ObjectId.isValid(studentId)) {
      const [student, activeSubData] = await Promise.all([
        UserModel.findById(studentId).select('grade_level curriculum role').lean(),
        getActiveSubscribedUnitIds(studentId, { includeNoExpiry: true })
      ]);

      preloadedActiveSubs = activeSubData.activeSubs;
      const subscribedUnitIds = activeSubData.unitIds;

      if (student && student.role === ROLES.STUDENT && student.grade_level) {
        const gradeCatalogFilter: Record<string, unknown> = {
          is_published: true,
          grade_level: student.grade_level
        };
        if (student.curriculum) {
          const compatCurriculums = getCompatibleCurriculumsForQuery(
            student.curriculum,
            student.grade_level
          );
          gradeCatalogFilter.curriculum =
            compatCurriculums.length > 1
              ? { $in: compatCurriculums }
              : compatCurriculums[0] || student.curriculum;
        }
        if (query.term) {
          gradeCatalogFilter.academic_term = query.term;
        }
        if (query.type) {
          gradeCatalogFilter.package_type = query.type;
        }

        if (subscribedUnitIds.length > 0) {
          const subFilter: Record<string, unknown> = { _id: { $in: subscribedUnitIds } };
          if (query.type) {
            subFilter.package_type = query.type;
          }
          filter = { $or: [gradeCatalogFilter, subFilter] };
        } else {
          filter = gradeCatalogFilter;
        }
      } else {
        if (query.curriculum) filter.curriculum = query.curriculum;
        if (query.gradeLevel) filter.grade_level = query.gradeLevel;
        if (query.term) filter.academic_term = query.term;
        if (query.type) filter.package_type = query.type;
      }
    } else {
      if (query.curriculum) filter.curriculum = query.curriculum;
      if (query.gradeLevel) filter.grade_level = query.gradeLevel;
      if (query.term) filter.academic_term = query.term;
      if (query.type) filter.package_type = query.type;
    }

    const units = await UnitPackageModel.find(filter)
      .sort({ order_index: 1, createdAt: 1 })
      .lean();

    if (units.length === 0) {
      return [];
    }

    const unitIds = units.map((u) => u._id);

    const [lectureCounts, quizCounts] = await Promise.all([
      LectureMaterialModel.aggregate([
        { $match: { unit_package_id: { $in: unitIds }, is_published: true } },
        { $group: { _id: '$unit_package_id', count: { $sum: 1 } } }
      ]),
      AssessmentModel.aggregate([
        { $match: { unit_package_id: { $in: unitIds }, is_published: true } },
        { $group: { _id: '$unit_package_id', count: { $sum: 1 } } }
      ])
    ]);

    const lectureMap = new Map<string, number>(
      lectureCounts.map((l: any) => [l._id.toString(), l.count])
    );
    const quizMap = new Map<string, number>(
      quizCounts.map((q: any) => [q._id.toString(), q.count])
    );

    if (isAnonymousVisitor) {
      const mapped = units.map((u) => {
        const lecturesCount = lectureMap.get(u._id.toString()) || 0;
        const quizzesCount = quizMap.get(u._id.toString()) || 0;
        return {
          ...u,
          lectures_count: lecturesCount,
          quizzes_count: quizzesCount,
          total_lectures_count: lecturesCount,
          total_assessments_count: quizzesCount,
          isSubscribed: false
        };
      });
      publicCmsCache.set(cacheKey, mapped as any, 12 * 60 * 60 * 1000);
      return mapped;
    }

    const activeSubs =
      preloadedActiveSubs ??
      (studentId ? (await getActiveSubscribedUnitIds(studentId, { includeNoExpiry: true })).activeSubs : []);

    const subMap = new Map<string, { expiresAt: Date; accessScope: string }>();
    activeSubs.forEach((s: any) => {
      subMap.set(s.unit_package_id.toString(), {
        expiresAt: s.expires_at,
        accessScope: s.access_scope || 'FULL'
      });
    });

    return units.map((u) => {
      const subInfo = subMap.get(u._id.toString());
      const lecturesCount = lectureMap.get(u._id.toString()) || 0;
      const quizzesCount = quizMap.get(u._id.toString()) || 0;
      return {
        ...u,
        lectures_count: lecturesCount,
        quizzes_count: quizzesCount,
        total_lectures_count: lecturesCount,
        total_assessments_count: quizzesCount,
        isSubscribed: !!subInfo,
        accessScope: subInfo ? subInfo.accessScope : null,
        subscriptionExpiresAt: subInfo ? subInfo.expiresAt : null
      };
    });
  }

  /**
   * Retrieves the curriculum contents (ordered lectures & sanitized assessments) inside a UnitPackage.
   */
  public async getUnitCurriculumContents(
    unitId: string,
    studentId?: string,
    isSuperAdmin?: boolean
  ) {
    return unitContentsHydratorService.getUnitCurriculumContents(unitId, studentId, isSuperAdmin);
  }

  /**
   * Super Admin: Creates new educational UnitPackage.
   */
  public async createUnitPackage(dto: CreateUnitPackageDto): Promise<IUnitPackage> {
    let slug = (dto.slug || '').toLowerCase().trim();
    if (!slug) {
      slug = `unit-${Date.now().toString(36)}`;
    }

    const existingSlug = await UnitPackageModel.findOne({ slug });
    if (existingSlug) {
      slug = `${slug}-${Date.now().toString(36)}`;
    }

    let orderIndex = dto.order_index;
    if (!dto.order && (!dto.order_index || dto.order_index === 1)) {
      const count = await UnitPackageModel.countDocuments({
        curriculum: dto.curriculum,
        grade_level: dto.grade_level,
        academic_term: dto.academic_term
      });
      orderIndex = count + 1;
    }

    const unit = await UnitPackageModel.create({
      ...dto,
      order_index: orderIndex,
      slug
    });

    publicCmsCache.clear();

    return unit;
  }

  /**
   * Super Admin: Updates an existing UnitPackage.
   */
  public async updateUnitPackage(unitId: string, dto: UpdateUnitPackageDto) {
    if (!Types.ObjectId.isValid(unitId)) {
      throw new AppError('Invalid unitId format', 400, ERROR_CODES.BAD_REQUEST_400);
    }

    if (dto.slug) {
      dto.slug = dto.slug.toLowerCase().trim();
      const existingSlug = await UnitPackageModel.findOne({
        slug: dto.slug,
        _id: { $ne: unitId }
      });
      if (existingSlug) {
        throw new AppError(
          `Slug '${dto.slug}' is already in use by another package`,
          409,
          ERROR_CODES.CONFLICT_409
        );
      }
    }

    const updated = await UnitPackageModel.findByIdAndUpdate(
      unitId,
      { $set: dto },
      { new: true, runValidators: true }
    );

    if (!updated) {
      throw new AppError('Unit package not found', 404, ERROR_CODES.RESOURCE_NOT_FOUND_404);
    }

    publicCmsCache.clear();

    return updated;
  }

  /**
   * Super Admin: Deletes an existing UnitPackage.
   */
  public async deleteUnitPackage(unitId: string) {
    if (!Types.ObjectId.isValid(unitId)) {
      throw new AppError('Invalid unitId format', 400, ERROR_CODES.BAD_REQUEST_400);
    }

    const deleted = await UnitPackageModel.findByIdAndDelete(unitId);
    if (!deleted) {
      throw new AppError('Unit package not found', 404, ERROR_CODES.RESOURCE_NOT_FOUND_404);
    }

    publicCmsCache.clear();

    return { success: true, deletedUnitId: unitId };
  }

  /**
   * Super Admin: Batch reorder units.
   */
  public async reorderUnits(payload: any) {
    const validUpdates = parseReorderPayload(payload, 'unitIds');
    if (validUpdates.length > 0) {
      await UnitPackageModel.bulkWrite(buildOrderBulkOps(validUpdates));
      publicCmsCache.clear();
    }

    return { success: true, count: validUpdates.length };
  }
}

export const unitsService = new UnitsService();
