ALTER TABLE generation_jobs DROP CONSTRAINT IF EXISTS generation_jobs_style_id_check;
ALTER TABLE generation_jobs ADD CONSTRAINT generation_jobs_style_id_check CHECK(
  style_id IN (
    'watercolor', 'lineart', 'collage', 'doodle', 'blackboard', 'crayon', 'oilpaint', 'tag',
    'tile', 'newspaper', 'gentle-sign', 'comic-angel', 'red-masthead', 'sugar-rush', 'sketch-diary',
    'geometric-storybook'
  )
);
