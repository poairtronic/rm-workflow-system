import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { normalizeDateOnly, formatDateOnly } from './date-only.js';
import { CreateDraftRmDto } from '../../rm/dto/draft-rm.dto.js';
import { CreatePoDto } from '../../po/dto/create-po.dto.js';

describe('date-only utilities', () => {
  it('normalizes YYYY-MM-DD, ISO timestamps, Date, empty strings, null, and undefined', () => {
    expect(normalizeDateOnly(undefined)).toBeUndefined();
    expect(normalizeDateOnly(null)).toBeNull();
    expect(normalizeDateOnly('')).toBeNull();
    expect(normalizeDateOnly('   ')).toBeNull();
    expect(normalizeDateOnly('2026-12-26')).toBe('2026-12-26');
    expect(normalizeDateOnly('2026-12-26T18:30:00.000Z')).toBe('2026-12-26');
    expect(normalizeDateOnly(new Date(2026, 11, 26))).toBe('2026-12-26');
    expect(formatDateOnly('2026-12-26')).toBe('2026-12-26');
    expect(formatDateOnly(null)).toBeUndefined();
    expect(formatDateOnly('')).toBeUndefined();
  });

  it('validates poReceivedDate in CreateDraftRmDto and CreatePoDto', async () => {
    const validPo = plainToInstance(CreatePoDto, {
      poNumber: 'PO-1',
      poReceivedDate: '2026-12-26',
    });
    expect(await validate(validPo)).toHaveLength(0);

    const nullPo = plainToInstance(CreatePoDto, {
      poNumber: 'PO-1',
      poReceivedDate: null,
    });
    expect(await validate(nullPo)).toHaveLength(0);

    const invalidPo = plainToInstance(CreatePoDto, {
      poNumber: 'PO-1',
      poReceivedDate: 'not-a-date',
    });
    expect((await validate(invalidPo)).length).toBeGreaterThan(0);

    const validDraft = plainToInstance(CreateDraftRmDto, {
      poNumber: 'PO-1',
      poReceivedDate: '2026-12-26',
      scs: [
        {
          scNumber: 'SC-1',
          productName: 'Valve',
          items: [
            {
              productId: '550e8400-e29b-41d4-a716-446655440000',
              quantity: 1,
            },
          ],
        },
      ],
    });
    expect(await validate(validDraft)).toHaveLength(0);

    const missingDateDraft = plainToInstance(CreateDraftRmDto, {
      poNumber: 'PO-1',
      scs: [
        {
          scNumber: 'SC-1',
          productName: 'Valve',
          items: [
            {
              productId: '550e8400-e29b-41d4-a716-446655440000',
              quantity: 1,
            },
          ],
        },
      ],
    });
    expect((await validate(missingDateDraft)).length).toBeGreaterThan(0);

    const nullDateDraft = plainToInstance(CreateDraftRmDto, {
      poNumber: 'PO-1',
      poReceivedDate: null,
      scs: [
        {
          scNumber: 'SC-1',
          productName: 'Valve',
          items: [
            {
              productId: '550e8400-e29b-41d4-a716-446655440000',
              quantity: 1,
            },
          ],
        },
      ],
    });
    expect((await validate(nullDateDraft)).length).toBeGreaterThan(0);
  });
});
