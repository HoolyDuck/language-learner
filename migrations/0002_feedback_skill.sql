-- The skill the grader tagged an item with. NULL means it is derived from the exercise.
ALTER TABLE feedback ADD COLUMN skill TEXT
  CHECK (skill IN ('writing', 'vocabulary', 'grammar', 'reading', 'translation', 'spelling'));
