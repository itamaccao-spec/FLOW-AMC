-- Migration 005: cho phép nguồn hoá đơn 'pdf'
ALTER TABLE payables DROP CONSTRAINT IF EXISTS payables_source_check;
ALTER TABLE payables ADD CONSTRAINT payables_source_check CHECK (source IN ('manual','xml','gmail','pdf'));
