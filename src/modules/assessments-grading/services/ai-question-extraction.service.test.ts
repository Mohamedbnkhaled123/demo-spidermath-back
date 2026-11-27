import assert from 'node:assert/strict';
import { AiQuestionExtractionService } from './ai-question-extraction.service';
import {
  IAiQuestionExtractorProvider,
  IExtractionOptions,
  IExtractedQuestionItem
} from '../providers/ai-question-extractor.provider';
import { AppError } from '../../../common/utils/app-error.util';

class MockAiProvider implements IAiQuestionExtractorProvider {
  readonly providerId = 'mock-provider';
  async extractQuestions(_options: IExtractionOptions): Promise<IExtractedQuestionItem[]> {
    return [
      {
        question_text: 'أوجد مجموعة حل المعادلة $x^2 - 9 = 0$',
        options: ['$\\{-3, 3\\}$', '$\\{3\\}$', '$\\{-3\\}$', '$\\{9\\}$'],
        correct_option_index: 0,
        has_geometry_diagram: false,
        points: 1
      },
      {
        question_text: 'في المثلث $ABC$ القائم الزاوية في $B$، احسب طول $AC$',
        options: ['$5\\text{ cm}$', '$10\\text{ cm}$', '$12\\text{ cm}$', '$13\\text{ cm}$'],
        correct_option_index: 3,
        has_geometry_diagram: true,
        box_2d: [120, 45, 480, 520],
        points: 2
      },
      {
        question_text: '   ', // Blank question text should be filtered out
        options: [],
        correct_option_index: 0,
        has_geometry_diagram: false,
        points: 1
      }
    ];
  }
}

async function runTests() {
  console.log('Running AiQuestionExtractionService Verification Tests...');
  const service = new AiQuestionExtractionService();

  // Test 1: Register and resolve default provider
  const defaultProvider = service.getProvider('gemini');
  assert.equal(defaultProvider.providerId, 'gemini', 'Default provider should be gemini');
  console.log('[PASS] Test 1 Passed: Default gemini provider resolved correctly.');

  // Test 2: Throws AppError on unsupported provider
  assert.throws(
    () => service.getProvider('non-existent-provider'),
    (err: any) => err instanceof AppError && err.statusCode === 400,
    'Should throw 400 AppError for unknown provider'
  );
  console.log('[PASS] Test 2 Passed: Unknown provider throws AppError(400).');

  // Test 3: Register custom provider and extract questions
  const mock = new MockAiProvider();
  service.registerProvider(mock);
  const questions = await service.extractQuestions(
    {
      imageBase64: 'data:image/webp;base64,UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAQAcJaQAA3AA/v39gAA=',
      mimeType: 'image/webp',
      mode: 'SMART_HYBRID'
    },
    'mock-provider'
  );

  assert.equal(questions.length, 2, 'Should filter out empty question and return 2 questions');
  const q0 = questions[0];
  const q1 = questions[1];
  assert.ok(q0, 'Question 0 should exist');
  assert.ok(q1, 'Question 1 should exist');

  assert.ok(q0.question_text.includes('$x^2 - 9 = 0$'), 'Question 1 should contain math formula');
  assert.equal(q0.options.length, 4, 'Question 1 should have 4 options');
  assert.equal(q0.correct_option_index, 0, 'Question 1 correct index is 0');
  assert.equal(q0.has_geometry_diagram, false, 'Question 1 diagram is false');

  assert.equal(q1.has_geometry_diagram, true, 'Question 2 diagram is true');
  assert.deepEqual(q1.box_2d, [120, 45, 480, 520], 'Question 2 box_2d should match');
  assert.equal(q1.points, 2, 'Question 2 points should match');
  console.log('[PASS] Test 3 Passed: Custom provider extraction and question sanitization successful.');

  // Test 4: Rejects empty imageBase64
  let rejected = false;
  try {
    await service.extractQuestions({
      imageBase64: '',
      mimeType: 'image/webp',
      mode: 'SMART_HYBRID'
    });
  } catch (err: any) {
    rejected = true;
  }
  assert.ok(rejected, 'Should fail validation on empty base64');
  console.log('[PASS] Test 4 Passed: Empty imageBase64 fails validation.');

  // Test 5: Rejects invalid mode
  rejected = false;
  try {
    await service.extractQuestions({
      imageBase64: 'valid_base64_string_length_exceeds_10',
      mimeType: 'image/webp',
      mode: 'INVALID_MODE' as any
    });
  } catch (err: any) {
    rejected = true;
  }
  assert.ok(rejected, 'Should fail validation on invalid mode');
  console.log('[PASS] Test 5 Passed: Invalid mode fails validation.');

  // Test 6: Preserves blank-text question in FULL_IMAGE_CROP mode with fallback text
  const cropQuestions = await service.extractQuestions({
    imageBase64: 'data:image/webp;base64,UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAQAcJaQAA3AA/v39gAA=',
    mimeType: 'image/webp',
    mode: 'FULL_IMAGE_CROP',
    providerId: 'mock-provider'
  });
  assert.equal(cropQuestions.length, 3, 'FULL_IMAGE_CROP mode should preserve all 3 questions with fallback');
  assert.equal(cropQuestions[2]?.question_text, 'سؤال مصور (قص كامل)', 'Blank text question should receive fallback text');
  console.log('[PASS] Test 6 Passed: FULL_IMAGE_CROP mode uses fallback text for blank questions.');

  // Test 6.2: TEXT_LATEX_ONLY mode strips box_2d and geometry diagram
  const textOnlyQuestions = await service.extractQuestions({
    imageBase64: 'data:image/webp;base64,UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAQAcJaQAA3AA/v39gAA=',
    mimeType: 'image/webp',
    mode: 'TEXT_LATEX_ONLY',
    providerId: 'mock-provider'
  });
  assert.equal(textOnlyQuestions.length, 2, 'TEXT_LATEX_ONLY should filter blank and return 2 questions');
  assert.equal(textOnlyQuestions[1]?.box_2d, undefined, 'TEXT_LATEX_ONLY must strip box_2d completely');
  assert.equal(textOnlyQuestions[1]?.has_geometry_diagram, false, 'TEXT_LATEX_ONLY must force has_geometry_diagram to false');
  console.log('[PASS] Test 6.2 Passed: TEXT_LATEX_ONLY strictly strips box_2d and geometry diagram.');

  // Test 7: Gemini adapter parser normalizes inverted coordinates and rejects zero-area box
  const geminiAdapter = service.getProvider('gemini') as any;
  const mockGeminiJson = JSON.stringify([
    {
      question_text: 'سؤال مع إحداثيات مقلوبة',
      options: ['$1$', '$2$', '$3$', '$4$'],
      correct_option_index: 1,
      has_geometry_diagram: true,
      box_2d: [500, 600, 200, 100] // Inverted: ymax < ymin, xmax < xmin
    },
    {
      question_text: 'سؤال مع مساحة صفرية',
      options: [],
      correct_option_index: 0,
      has_geometry_diagram: false,
      box_2d: [300, 300, 300, 300] // Zero area
    }
  ]);
  const parsedItems = geminiAdapter.parseAndSanitizeGeminiOutput(mockGeminiJson);
  assert.equal(parsedItems.length, 2);
  assert.deepEqual(parsedItems[0].box_2d, [200, 100, 500, 600], 'Inverted coordinates should be normalized');
  assert.equal(parsedItems[1].box_2d, undefined, 'Zero-area box should be safely discarded');
  console.log('[PASS] Test 7 Passed: Gemini adapter normalizes inverted coordinates and safely discards zero-area boxes.');

  // Test 8: Gemini adapter relies solely on process.env.GEMINI_API_KEY with zero hardcoded fallback key
  const adapterMod = require('../providers/gemini-question-extractor.adapter');
  assert.equal(adapterMod.BACKUP_GEMINI_API_KEY, undefined, 'Hardcoded BACKUP_GEMINI_API_KEY must be removed');

  const prevEnvKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const unconfiguredAdapter = new adapterMod.GeminiQuestionExtractorAdapter();
    assert.ok(
      unconfiguredAdapter.model === 'gemini-3.5-flash' || unconfiguredAdapter.model === 'gemini-3.5-flash-lite',
      'Default model should be gemini-3.5-flash or flash-lite'
    );
    assert.equal(unconfiguredAdapter.apiKey, '', 'Adapter must have empty apiKey when GEMINI_API_KEY is unset');

    await assert.rejects(
      async () => {
        await unconfiguredAdapter.extractQuestions({
          imageBase64: 'test_base64_data',
          mimeType: 'image/webp',
          mode: 'SMART_HYBRID'
        });
      },
      (err: any) => err instanceof AppError && err.statusCode === 400,
      'Missing GEMINI_API_KEY must throw AppError(400)'
    );

    process.env.GEMINI_API_KEY = 'AIzaSyTestEnvConfiguredKey1234567890';
    const envAdapter = new adapterMod.GeminiQuestionExtractorAdapter();
    assert.equal(
      envAdapter.apiKey,
      'AIzaSyTestEnvConfiguredKey1234567890',
      'Adapter must load valid GEMINI_API_KEY from process.env'
    );
  } finally {
    if (prevEnvKey !== undefined) {
      process.env.GEMINI_API_KEY = prevEnvKey;
    } else {
      delete process.env.GEMINI_API_KEY;
    }
  }
  console.log('[PASS] Test 8 Passed: Gemini adapter relies solely on GEMINI_API_KEY and rejects when unset.');

  console.log('\nAll AiQuestionExtractionService tests completed successfully!');
}

runTests().catch((err) => {
  console.error('Test execution failed:', err);
  process.exit(1);
});
