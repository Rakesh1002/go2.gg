-- Migration: 18+ bio pages
-- Created: 2026-10-20

ALTER TABLE `link_galleries` ADD COLUMN `is_sensitive` integer DEFAULT false NOT NULL;
