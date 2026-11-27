import assert from 'assert';
import { Types } from 'mongoose';
import { AssessmentModel } from '../../../models/assessment.model';
import { SubmissionModel } from '../../../models/submission.model';
import { CloudinarySignedUploadAdapter } from '../adapters/cloudinary-signed-upload.adapter';
import {
  createAssessmentDtoSchema,
  extractionSourceDtoSchema,
  updateExtractionSourcePayloadSchema
} from '../dto/assessment-create.dto';
import { updateAssessmentDtoSchema } from '../dto/assessment-update.dto';
import { AssessmentsService } from './assessments.service';
import { unitContentsHydratorService } from '../../units-subscriptions/services/unit-contents-hydrator.service';
import { UnitPackageModel } from '../../../models/unit-package.model';
import { LectureMaterialModel } from '../../../models/lecture-material.model';
import { ROLES } from '../../../common/constants/roles.constant';

async function runTests() {
  console.log('Running Extraction Source Cross-Device Sync & Security Tests...');

  // =========================================================================
  // 1. CloudinarySignedUploadAdapter — Signatures, Roles & Raw Download URL
  // =========================================================================
  {
    const pdfSig = CloudinarySignedUploadAdapter.generateSignature('extraction_pdf', ROLES.SUPER_ADMIN);
    assert.strictEqual(pdfSig.folder, 'spider-math-extraction-sources');
    assert.strictEqual(pdfSig.resourceType, 'raw');
    assert.ok(pdfSig.uploadUrl.endsWith('/raw/upload'), 'PDF upload signature must target /raw/upload');
    assert.ok(pdfSig.signature && pdfSig.signature.length === 40, 'SHA-1 signature expected');

    const imgSig = CloudinarySignedUploadAdapter.generateSignature('extraction_image', ROLES.SUPER_ADMIN);
    assert.strictEqual(imgSig.folder, 'spider-math-extraction-sources');
    assert.strictEqual(imgSig.resourceType, 'image');
    assert.ok(imgSig.uploadUrl.endsWith('/image/upload'), 'Image upload signature must target /image/upload');

    // Students MUST be blocked from extraction upload signatures
    let studentBlockedPdf = false;
    try {
      CloudinarySignedUploadAdapter.generateSignature('extraction_pdf', ROLES.STUDENT);
    } catch (err: any) {
      studentBlockedPdf = err?.statusCode === 403;
    }
    assert.strictEqual(studentBlockedPdf, true, 'Students must receive 403 for extraction_pdf signature');

    let parentBlockedImg = false;
    try {
      CloudinarySignedUploadAdapter.generateSignature('extraction_image', ROLES.PARENT);
    } catch (err: any) {
      parentBlockedImg = err?.statusCode === 403;
    }
    assert.strictEqual(parentBlockedImg, true, 'Parents must receive 403 for extraction_image signature');

    // Signed raw download URL generation & folder scoping
    const dlUrl = CloudinarySignedUploadAdapter.generateRawDownloadUrl(
      'spider-math-extraction-sources/source_12345.bin'
    );
    assert.ok(dlUrl.includes('/raw/download?'), 'Download URL must target Cloudinary /raw/download');
    assert.ok(dlUrl.includes('signature='), 'Download URL must include cryptographic signature');
    assert.ok(dlUrl.includes('expires_at='), 'Download URL must include expires_at');

    let blockedOutsideFolder = false;
    try {
      CloudinarySignedUploadAdapter.generateRawDownloadUrl('spider-math-questions/secret.png');
    } catch (err: any) {
      blockedOutsideFolder = err?.statusCode === 400;
    }
    assert.strictEqual(blockedOutsideFolder, true, 'Must reject publicId outside extraction folder');

    let blockedTraversal = false;
    try {
      CloudinarySignedUploadAdapter.generateRawDownloadUrl('spider-math-extraction-sources/../other/file.bin');
    } catch (err: any) {
      blockedTraversal = err?.statusCode === 400;
    }
    assert.strictEqual(blockedTraversal, true, 'Must reject path traversal in publicId');

    console.log('[PASS] Test 1 Passed: Cloudinary raw/image signatures, RBAC, and signed raw download URLs verified.');
  }

  // =========================================================================
  // 2. DTO Validation — Lightweight URLs Only, Zero Base64 Bloat in MongoDB
  // =========================================================================
  {
    const parsedPdf = extractionSourceDtoSchema.parse({
      fileUrl: 'https://res.cloudinary.com/demo/raw/upload/v1/spider-math-extraction-sources/source_1.bin',
      publicId: 'spider-math-extraction-sources/source_1.bin',
      fileName: 'algebra_exam.pdf',
      fileType: 'pdf',
      pageNumber: 99,
      totalPages: 12
    });
    assert.strictEqual(parsedPdf.file_type, 'pdf');
    assert.strictEqual(parsedPdf.resource_type, 'raw');
    assert.strictEqual(parsedPdf.page_number, 12, 'page_number must clamp to total_pages');
    assert.strictEqual(parsedPdf.total_pages, 12);

    const parsedImages = extractionSourceDtoSchema.parse({
      file_url: 'https://res.cloudinary.com/demo/image/upload/v1/spider-math-extraction-sources/p1.webp',
      file_urls: [
        'https://res.cloudinary.com/demo/image/upload/v1/spider-math-extraction-sources/p1.webp',
        'https://res.cloudinary.com/demo/image/upload/v1/spider-math-extraction-sources/p2.webp'
      ],
      file_names: ['page1.jpg', 'page2.jpg'],
      public_ids: [
        'spider-math-extraction-sources/p1',
        'spider-math-extraction-sources/p2'
      ],
      file_name: 'page1.jpg (+1 images)',
      file_type: 'image',
      page_number: 2,
      total_pages: 2
    });
    assert.strictEqual(parsedImages.file_type, 'image');
    assert.strictEqual(parsedImages.resource_type, 'image');
    assert.strictEqual(parsedImages.file_urls?.length, 2);
    assert.strictEqual(parsedImages.page_number, 2);

    // Base64 data URIs MUST be rejected to protect MongoDB Atlas M0 free tier
    const base64PdfCheck = extractionSourceDtoSchema.safeParse({
      file_url: 'data:application/pdf;base64,JVBERi0xLjQ=',
      file_name: 'inline.pdf',
      file_type: 'pdf',
      page_number: 1,
      total_pages: 5
    });
    assert.strictEqual(base64PdfCheck.success, false, 'Base64 PDF data URI must be rejected');

    const base64ImageArrayCheck = extractionSourceDtoSchema.safeParse({
      file_url: 'https://res.cloudinary.com/demo/image/upload/v1/spider-math-extraction-sources/p1.webp',
      file_urls: [
        'https://res.cloudinary.com/demo/image/upload/v1/spider-math-extraction-sources/p1.webp',
        'data:image/webp;base64,UklGRh4='
      ],
      file_name: 'pages',
      file_type: 'image',
      page_number: 1,
      total_pages: 2
    });
    assert.strictEqual(base64ImageArrayCheck.success, false, 'Base64 URI in file_urls must be rejected');

    // Explicit null clears extraction_source cleanly
    const cleared = updateExtractionSourcePayloadSchema.parse({ extraction_source: null });
    assert.strictEqual(cleared, null);

    // Empty or malformed PATCH body MUST be rejected (must NEVER silently wipe extraction_source)
    const emptyBodyCheck = updateExtractionSourcePayloadSchema.safeParse({});
    assert.strictEqual(emptyBodyCheck.success, false, 'Empty PATCH body must be rejected');

    const unknownBodyCheck = updateExtractionSourcePayloadSchema.safeParse({ wrong_key: 'abc' });
    assert.strictEqual(unknownBodyCheck.success, false, 'Unrecognized PATCH body must be rejected');

    const oversizedUrlCheck = extractionSourceDtoSchema.safeParse({
      file_url: `https://res.cloudinary.com/demo/raw/upload/${'a'.repeat(2100)}.bin`,
      file_name: 'huge_url.pdf',
      file_type: 'pdf'
    });
    assert.strictEqual(oversizedUrlCheck.success, false, 'Oversized URL must be rejected');

    // Create & Update DTOs accept extraction_source
    const createdDto = createAssessmentDtoSchema.parse({
      curriculum: 'EGYPTIAN',
      grade_level: 'SEC_3',
      academic_term: 'TERM_1',
      title_ar: 'اختبار تفاضل',
      extraction_source: {
        file_url: 'https://res.cloudinary.com/demo/raw/upload/v1/spider-math-extraction-sources/calc.bin',
        file_name: 'calc.pdf',
        file_type: 'pdf',
        page_number: 4,
        total_pages: 20
      }
    });
    assert.strictEqual(createdDto.extraction_source?.page_number, 4);

    const updatedDto = updateAssessmentDtoSchema.parse({
      extractionSource: {
        fileUrl: 'https://res.cloudinary.com/demo/raw/upload/v1/spider-math-extraction-sources/calc.bin',
        fileName: 'calc.pdf',
        fileType: 'pdf',
        pageNumber: 7,
        totalPages: 20
      }
    });
    assert.strictEqual(updatedDto.extraction_source?.page_number, 7);

    console.log('[PASS] Test 2 Passed: DTO parsing, page clamping, and Base64 MongoDB bloat rejection verified.');
  }

  // =========================================================================
  // 3. Service Sync, Cleanup & Student Privacy Isolation
  // =========================================================================
  const origFindById = AssessmentModel.findById;
  const origFind = AssessmentModel.find;
  const origFindByIdAndDelete = AssessmentModel.findByIdAndDelete;
  const origSubAggregate = SubmissionModel.aggregate;
  const origSubDeleteMany = SubmissionModel.deleteMany;
  const origDeleteAssets = CloudinarySignedUploadAdapter.deleteExtractionAssets;

  try {
    const service = new AssessmentsService();
    const asmId = new Types.ObjectId();
    // Use a REAL Mongoose AssessmentModel document so subdocument unwrapping (toObject) is verified
    const savedDoc: any = new AssessmentModel({
      _id: asmId,
      title_ar: 'اختبار جبر',
      title_en: 'Algebra Quiz',
      curriculum: 'EGYPTIAN',
      grade_level: 'SEC_3',
      academic_term: 'TERM_1',
      assessment_type: 'QUIZ',
      extraction_source: {
        file_url: 'https://res.cloudinary.com/demo/raw/upload/v1/spider-math-extraction-sources/old_file.bin',
        public_id: 'spider-math-extraction-sources/old_file.bin',
        public_ids: ['spider-math-extraction-sources/old_file.bin'],
        resource_type: 'raw',
        file_name: 'old.pdf',
        file_type: 'pdf',
        page_number: 2,
        total_pages: 10
      }
    });
    savedDoc.save = async function () {
      return this;
    };

    const deletedAssetsCalls: Array<{ ids: string[]; resourceType: string }> = [];
    (CloudinarySignedUploadAdapter as any).deleteExtractionAssets = async (
      ids: string[],
      resourceType: string
    ) => {
      deletedAssetsCalls.push({ ids, resourceType });
    };

    (AssessmentModel as any).findById = (id: string) => {
      let selectedFields = '';
      const chain: any = {
        select(fields: string) {
          selectedFields = fields;
          return chain;
        },
        lean: async () => (id === asmId.toString() ? { ...savedDoc, __selected: selectedFields } : null),
        then(resolve: any, reject: any) {
          Promise.resolve(id === asmId.toString() ? savedDoc : null).then(resolve, reject);
        }
      };
      return chain;
    };

    // Updating page number on same file must NOT delete Cloudinary asset
    const sameFileRes = await service.updateExtractionSource(asmId.toString(), {
      file_url: 'https://res.cloudinary.com/demo/raw/upload/v1/spider-math-extraction-sources/old_file.bin',
      public_id: 'spider-math-extraction-sources/old_file.bin',
      resource_type: 'raw',
      file_name: 'old.pdf',
      file_type: 'pdf',
      page_number: 6,
      total_pages: 10
    });
    assert.strictEqual(sameFileRes.extraction_source?.page_number, 6);
    assert.strictEqual(deletedAssetsCalls.length, 0, 'Same-file page update must not delete asset');

    // Replacing with a new file MUST schedule cleanup of old Cloudinary asset
    const replacedRes = await service.updateExtractionSource(asmId.toString(), {
      file_url: 'https://res.cloudinary.com/demo/raw/upload/v1/spider-math-extraction-sources/new_file.bin',
      public_id: 'spider-math-extraction-sources/new_file.bin',
      resource_type: 'raw',
      file_name: 'new.pdf',
      file_type: 'pdf',
      page_number: 1,
      total_pages: 25
    });
    assert.strictEqual(replacedRes.extraction_source?.file_name, 'new.pdf');
    assert.strictEqual(deletedAssetsCalls.length, 1);
    assert.deepStrictEqual(deletedAssetsCalls[0]?.ids, ['spider-math-extraction-sources/old_file.bin']);
    assert.strictEqual(deletedAssetsCalls[0]?.resourceType, 'raw');

    // Invalid ID check
    let invalidIdRejected = false;
    try {
      await service.updateExtractionSource('not-an-object-id', null);
    } catch (err: any) {
      invalidIdRejected = err?.statusCode === 400;
    }
    assert.strictEqual(invalidIdRejected, true, 'Invalid assessment ID must return 400');

    // Student vs Super Admin select isolation in getAssessmentById
    const studentView = await service.getAssessmentById(asmId.toString(), false);
    assert.ok(
      String(studentView.__selected).includes('-extraction_source'),
      'Student getAssessmentById must explicitly exclude extraction_source'
    );

    const adminView = await service.getAssessmentById(asmId.toString(), true);
    assert.ok(
      String(adminView.__selected).includes('+extraction_source'),
      'Super Admin getAssessmentById must include +extraction_source'
    );

    // Student vs Super Admin select isolation in getAssessments
    const recordedSelects: string[] = [];
    (AssessmentModel as any).find = () => {
      const chain: any = {
        populate() { return chain; },
        sort() { return chain; },
        select(fields: string) {
          recordedSelects.push(fields);
          return chain;
        },
        lean: async () => [{ _id: asmId, title_ar: 'Test' }]
      };
      return chain;
    };
    (SubmissionModel as any).aggregate = async () => [];

    await service.getAssessments({ curriculum: 'EGYPTIAN' }, false);
    await service.getAssessments({ curriculum: 'EGYPTIAN' }, true);
    assert.ok((recordedSelects[0] || '').includes('-extraction_source'), 'Student list query must exclude extraction_source');
    assert.ok((recordedSelects[1] || '').includes('+extraction_source'), 'Admin list query must include +extraction_source');

    // deleteAssessment cleans up extraction_source Cloudinary assets
    (AssessmentModel as any).findByIdAndDelete = () => ({
      select: async () => savedDoc
    });
    (SubmissionModel as any).deleteMany = async () => ({ deletedCount: 0 });
    await service.deleteAssessment(asmId.toString());
    assert.strictEqual(deletedAssetsCalls.length, 2, 'deleteAssessment must schedule Cloudinary cleanup');
    assert.deepStrictEqual(deletedAssetsCalls[1]?.ids, ['spider-math-extraction-sources/new_file.bin']);

    // UnitContentsHydratorService: Super Admin gets full projection (+youtube_solution_url +extraction_source), Student gets sanitized projection
    const origUnitFindById = (UnitPackageModel as any).findById;
    const origLecFind = (LectureMaterialModel as any).find;
    try {
      const unitId = new Types.ObjectId();
      (UnitPackageModel as any).findById = () => ({
        lean: async () => ({
          _id: unitId,
          curriculum: 'EGYPTIAN',
          grade_level: 'SEC_3',
          academic_term: 'TERM_1',
          is_published: true
        })
      });
      (LectureMaterialModel as any).find = () => ({
        sort() { return this; },
        select() { return this; },
        lean: async () => []
      });

      const hydratorSelects: string[] = [];
      (AssessmentModel as any).find = () => {
        const chain: any = {
          sort() { return chain; },
          select(fields: string) {
            hydratorSelects.push(fields);
            return chain;
          },
          lean: async () => []
        };
        return chain;
      };

      await unitContentsHydratorService.getUnitCurriculumContents(unitId.toString(), undefined, true);
      await unitContentsHydratorService.getUnitCurriculumContents(unitId.toString(), undefined, false);

      assert.ok(
        (hydratorSelects[0] || '').includes('+questions.youtube_solution_url') &&
          (hydratorSelects[0] || '').includes('+extraction_source'),
        'Super Admin unit curriculum-contents must include +questions.youtube_solution_url and +extraction_source'
      );
      assert.ok(
        (hydratorSelects[1] || '').includes('-questions.correct_option_index') &&
          (hydratorSelects[1] || '').includes('-questions.youtube_solution_url') &&
          (hydratorSelects[1] || '').includes('-extraction_source'),
        'Student/guest unit curriculum-contents must strictly strip answer keys, solution URLs, and extraction_source'
      );
    } finally {
      (UnitPackageModel as any).findById = origUnitFindById;
      (LectureMaterialModel as any).find = origLecFind;
    }

    console.log('[PASS] Test 3 Passed: Service extraction source sync, orphan cleanup, and student privacy isolation verified.');
  } finally {
    AssessmentModel.findById = origFindById;
    AssessmentModel.find = origFind;
    AssessmentModel.findByIdAndDelete = origFindByIdAndDelete;
    SubmissionModel.aggregate = origSubAggregate;
    SubmissionModel.deleteMany = origSubDeleteMany;
    CloudinarySignedUploadAdapter.deleteExtractionAssets = origDeleteAssets;
  }

  console.log('\n================================================================');
  console.log('[PASS] ALL EXTRACTION SOURCE SYNC & SECURITY TESTS PASSED! [PASS]');
  console.log('================================================================');
}

runTests().catch((err) => {
  console.error('Extraction source sync test failed:', err);
  process.exit(1);
});
