-- One comment per studied language, as JSON: {"en": "...", "pl": "..."}. NULL for lessons graded with a single comment.
ALTER TABLE lessons ADD COLUMN language_comments TEXT;
