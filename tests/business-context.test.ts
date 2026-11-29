import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  businessContextFormSchema,
  toBusinessContext,
} from '../src/features/onboarding/businessContext.ts';

const validForm = {
  industry: '  Healthcare  ',
  targetLocations: ' India, Bengaluru ',
  productsServices: ' Dental care, Orthodontics ',
  targetAudience: ' Families ',
  competitorUrls: '',
};

test('requires industry, locations, products or services, and audience', () => {
  const result = businessContextFormSchema.safeParse({
    industry: ' ',
    targetLocations: ', ,',
    productsServices: '',
    targetAudience: ' ',
    competitorUrls: '',
  });

  assert.equal(result.success, false);
  if (!result.success) {
    const invalidFields = result.error.issues.map((issue) => issue.path[0]);
    assert.ok(invalidFields.includes('industry'));
    assert.ok(invalidFields.includes('targetLocations'));
    assert.ok(invalidFields.includes('productsServices'));
    assert.ok(invalidFields.includes('targetAudience'));
  }
});

test('trims and deduplicates comma-separated locations and services', () => {
  const result = businessContextFormSchema.parse({
    ...validForm,
    targetLocations: 'India, Bengaluru, India ',
    productsServices: 'Dental care, Orthodontics, Dental care',
  });

  assert.deepEqual(toBusinessContext(result), {
    industry: 'Healthcare',
    targetLocations: ['India', 'Bengaluru'],
    productsServices: ['Dental care', 'Orthodontics'],
    targetAudience: 'Families',
    competitorUrls: [],
  });
});

test('accepts and deduplicates competitor URLs on separate lines or comma-separated', () => {
  const result = businessContextFormSchema.parse({
    ...validForm,
    competitorUrls: 'https://one.example\nhttps://two.example, https://one.example/',
  });

  assert.deepEqual(toBusinessContext(result).competitorUrls, [
    'https://one.example/',
    'https://two.example/',
  ]);
});

test('allows zero through five competitors', () => {
  assert.equal(businessContextFormSchema.safeParse(validForm).success, true);
  assert.equal(
    businessContextFormSchema.safeParse({
      ...validForm,
      competitorUrls: [
        'one.example',
        'two.example',
        'three.example',
        'four.example',
        'five.example',
      ].join('\n'),
    }).success,
    true,
  );
});

test('rejects invalid URLs and more than five competitors', () => {
  const invalidUrl = businessContextFormSchema.safeParse({
    ...validForm,
    competitorUrls: 'javascript:alert(1)',
  });
  const tooManyCompetitors = businessContextFormSchema.safeParse({
    ...validForm,
    competitorUrls: [
      'one.example',
      'two.example',
      'three.example',
      'four.example',
      'five.example',
      'six.example',
    ].join('\n'),
  });

  assert.equal(invalidUrl.success, false);
  assert.equal(tooManyCompetitors.success, false);
});
