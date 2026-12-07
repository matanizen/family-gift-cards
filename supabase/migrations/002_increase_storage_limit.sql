-- ============================================================================
-- Family Vault PWA — Migration 002: Increase Private Storage Limit to 50 MB
-- ============================================================================
-- Run this once in Supabase Dashboard -> SQL Editor so large insurance policies
-- and scanned multi-page PDF documents (up to 50 MB on Supabase Free Tier) can
-- be uploaded directly from the browser to the private `vault-files` bucket.
-- ============================================================================

update storage.buckets
set file_size_limit = 52428800 -- 50 MB per file
where id = 'vault-files';
