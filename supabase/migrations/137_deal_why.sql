-- Why Hermes filed or moved a deal: the words in the chat it read, shown on "Check deal".
ALTER TABLE deals ADD COLUMN IF NOT EXISTS hermes_why text;
