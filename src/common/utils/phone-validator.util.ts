const SUPPORTED_COUNTRIES = ['EG', 'SA', 'AE', 'KW', 'QA', 'OTHER'] as const;
export type SupportedCountry = (typeof SUPPORTED_COUNTRIES)[number];

export interface PhoneValidationResult {
  isValid: boolean;
  messageAr: string;
  messageEn: string;
}

/**
 * Validates a mobile phone number according to the selected country's telecom regulations.
 */
export function validatePhoneNumber(phone: string, country: string = 'EG'): PhoneValidationResult {
  if (!phone || typeof phone !== 'string') {
    return {
      isValid: false,
      messageAr: 'يرجى إدخال رقم الهاتف.',
      messageEn: 'Phone number is required.'
    };
  }

  const clean = phone.replace(/[\s\-\(\)\.]/g, '');

  switch (country.toUpperCase()) {
    case 'EG': {
      // Egypt: Vodafone (010), Etisalat (011), Orange (012), WE (015) - 11 digits
      // Accepts: 010..., 011..., 012..., 015..., +201..., 00201..., 201...
      const egRegex = /^(\+20|0020|20)?0?1[0125]\d{8}$/;
      if (!egRegex.test(clean)) {
        return {
          isValid: false,
          messageAr: 'رقم الهاتف غير صالح لجمهورية مصر العربية. يجب أن يتكون من 11 رقماً ويبدأ بـ (010 أو 011 أو 012 أو 015).',
          messageEn: 'Invalid Egyptian phone number. Must be 11 digits starting with (010, 011, 012, or 015).'
        };
      }
      return { isValid: true, messageAr: '', messageEn: '' };
    }

    case 'SA': {
      // Saudi Arabia: starts with 05 (10 digits) or +9665 (9 digits after country code)
      const saRegex = /^(\+966|00966|966)?0?5\d{8}$/;
      if (!saRegex.test(clean)) {
        return {
          isValid: false,
          messageAr: 'رقم الهاتف غير صالح للمملكة العربية السعودية. يجب أن يتكون من 10 أرقام ويبدأ بـ (05) أو (+9665).',
          messageEn: 'Invalid Saudi phone number. Must be 10 digits starting with (05) or (+9665).'
        };
      }
      return { isValid: true, messageAr: '', messageEn: '' };
    }

    case 'AE': {
      // UAE: starts with 050, 052, 054, 055, 056, 058 (10 digits) or +9715...
      const aeRegex = /^(\+971|00971|971)?0?5[024568]\d{7}$/;
      if (!aeRegex.test(clean)) {
        return {
          isValid: false,
          messageAr: 'رقم الهاتف غير صالح لدولة الإمارات. يجب أن يتكون من 10 أرقام ويبدأ بـ (050، 052، 054، 055، 056، 058).',
          messageEn: 'Invalid UAE phone number. Must be 10 digits starting with (050, 052, 054, 055, 056, 058).'
        };
      }
      return { isValid: true, messageAr: '', messageEn: '' };
    }

    case 'KW': {
      // Kuwait: 8 digits starting with 5, 6, or 9
      const kwRegex = /^(\+965|00965|965)?[569]\d{7}$/;
      if (!kwRegex.test(clean)) {
        return {
          isValid: false,
          messageAr: 'رقم الهاتف غير صالح لدولة الكويت. يجب أن يتكون من 8 أرقام ويبدأ بـ (5، 6، 9) أو (+965).',
          messageEn: 'Invalid Kuwaiti phone number. Must be 8 digits starting with (5, 6, 9) or (+965).'
        };
      }
      return { isValid: true, messageAr: '', messageEn: '' };
    }

    case 'QA': {
      // Qatar: 8 digits starting with 3, 5, 6, or 7
      const qaRegex = /^(\+974|00974|974)?[3567]\d{7}$/;
      if (!qaRegex.test(clean)) {
        return {
          isValid: false,
          messageAr: 'رقم الهاتف غير صالح لدولة قطر. يجب أن يتكون من 8 أرقام ويبدأ بـ (3، 5، 6، 7) أو (+974).',
          messageEn: 'Invalid Qatari phone number. Must be 8 digits starting with (3, 5, 6, 7) or (+974).'
        };
      }
      return { isValid: true, messageAr: '', messageEn: '' };
    }

    case 'OTHER':
    default: {
      // International E.164: + followed by 8 to 15 digits or 8-15 digits
      const intlRegex = /^(\+)?\d{8,15}$/;
      if (!intlRegex.test(clean)) {
        return {
          isValid: false,
          messageAr: 'يرجى إدخال رقم هاتف دولي صحيح يتراوح بين 8 و 15 رقماً مع رمز الدولة.',
          messageEn: 'Please enter a valid international phone number (8 to 15 digits with country code).'
        };
      }
      return { isValid: true, messageAr: '', messageEn: '' };
    }
  }
}

/**
 * Normalizes a phone number to bare local digits for strict identity comparison.
 */
export function normalizePhoneForComparison(phone: string, country: string = 'EG'): string {
  if (!phone || typeof phone !== 'string') return '';
  let clean = phone.replace(/[\s\-\(\)\.]/g, '');

  switch (country.toUpperCase()) {
    case 'EG':
      clean = clean.replace(/^(\+20|0020|20)/, '');
      clean = clean.replace(/^0+/, '');
      break;
    case 'SA':
      clean = clean.replace(/^(\+966|00966|966)/, '');
      clean = clean.replace(/^0+/, '');
      break;
    case 'AE':
      clean = clean.replace(/^(\+971|00971|971)/, '');
      clean = clean.replace(/^0+/, '');
      break;
    case 'KW':
      clean = clean.replace(/^(\+965|00965|965)/, '');
      clean = clean.replace(/^0+/, '');
      break;
    case 'QA':
      clean = clean.replace(/^(\+974|00974|974)/, '');
      clean = clean.replace(/^0+/, '');
      break;
    default:
      clean = clean.replace(/^\+/, '');
      clean = clean.replace(/^0+/, '');
      break;
  }

  return clean;
}

/**
 * Returns true if student phone and parent phone are identical after normalization.
 */
export function arePhoneNumbersIdentical(studentPhone: string, parentPhone: string, country: string = 'EG'): boolean {
  const normStudent = normalizePhoneForComparison(studentPhone, country);
  const normParent = normalizePhoneForComparison(parentPhone, country);
  return Boolean(normStudent && normParent && normStudent === normParent);
}

/**
 * Strips formatting separators while keeping a leading '+' if present.
 */
export function compactPhoneNumber(rawPhone?: string | null): string {
  return typeof rawPhone === 'string' ? rawPhone.replace(/[\s\-\(\)\.]/g, '').trim() : '';
}

/**
 * Generates normalized lookup variants for matching phone numbers stored in varying formats
 * (e.g. 010..., 2010..., +2010... for Egyptian or Gulf mobile numbers).
 */
export function buildPhoneLookupVariants(rawPhone?: string | null, country?: string): string[] {
  const trimmed = typeof rawPhone === 'string' ? rawPhone.trim() : '';
  if (!trimmed) return [];

  const compact = compactPhoneNumber(trimmed);
  const digitsOnly = compact.replace(/[^\d]/g, '');
  const variants = new Set<string>([trimmed]);
  if (compact) variants.add(compact);
  if (digitsOnly) {
    variants.add(digitsOnly);
    variants.add(`+${digitsOnly}`);
  }

  // Egyptian mobile normalization across local (01...), country digits (201...), and E.164 (+201...)
  const egMatch = compact.match(/^(?:\+20|0020|20)?0?(1[0125]\d{8})$/);
  if (egMatch && egMatch[1]) {
    const core = egMatch[1];
    variants.add(`0${core}`);
    variants.add(`20${core}`);
    variants.add(`+20${core}`);
    variants.add(`0020${core}`);
  }

  const normalizedCountry = (country || '').toUpperCase();

  // Saudi / UAE 9-digit mobile core (starts with 5)
  const saMatch = compact.match(/^(?:\+966|00966|966)?0?(5\d{8})$/);
  if (saMatch && saMatch[1] && (!normalizedCountry || normalizedCountry === 'SA' || normalizedCountry === 'OTHER')) {
    const core = saMatch[1];
    variants.add(`0${core}`);
    variants.add(`966${core}`);
    variants.add(`+966${core}`);
    variants.add(`00966${core}`);
  }

  const aeMatch = compact.match(/^(?:\+971|00971|971)?0?(5[024568]\d{7})$/);
  if (aeMatch && aeMatch[1] && (!normalizedCountry || normalizedCountry === 'AE' || normalizedCountry === 'OTHER')) {
    const core = aeMatch[1];
    variants.add(`0${core}`);
    variants.add(`971${core}`);
    variants.add(`+971${core}`);
    variants.add(`00971${core}`);
  }

  const kwMatch = compact.match(/^(?:\+965|00965|965)?([569]\d{7})$/);
  if (kwMatch && kwMatch[1] && (!normalizedCountry || normalizedCountry === 'KW' || normalizedCountry === 'OTHER')) {
    const core = kwMatch[1];
    variants.add(core);
    variants.add(`965${core}`);
    variants.add(`+965${core}`);
    variants.add(`00965${core}`);
  }

  const qaMatch = compact.match(/^(?:\+974|00974|974)?([3567]\d{7})$/);
  if (qaMatch && qaMatch[1] && (!normalizedCountry || normalizedCountry === 'QA' || normalizedCountry === 'OTHER')) {
    const core = qaMatch[1];
    variants.add(core);
    variants.add(`974${core}`);
    variants.add(`+974${core}`);
    variants.add(`00974${core}`);
  }

  return Array.from(variants);
}

/**
 * Checks whether an existing student phone matches a target phone without cross-country 8-digit false collisions.
 */
export function isSameStudentPhoneNumber(
  existingPhone: string,
  existingCountry: string | undefined,
  targetPhone: string,
  targetCountry: string = 'EG'
): boolean {
  const c1 = (existingCountry || 'EG').toUpperCase();
  const c2 = (targetCountry || 'EG').toUpperCase();
  if (c1 === c2) {
    return arePhoneNumbersIdentical(existingPhone, targetPhone, c2);
  }
  const hasIntlPrefix1 = /^(\+|00)/.test(compactPhoneNumber(existingPhone));
  const hasIntlPrefix2 = /^(\+|00)/.test(compactPhoneNumber(targetPhone));
  if (c1 === 'OTHER' || c2 === 'OTHER' || hasIntlPrefix1 || hasIntlPrefix2) {
    return compactPhoneNumber(existingPhone).replace(/^(\+|00)/, '') ===
      compactPhoneNumber(targetPhone).replace(/^(\+|00)/, '') ||
      arePhoneNumbersIdentical(existingPhone, targetPhone, c1 !== 'OTHER' ? c1 : c2);
  }
  return false;
}
