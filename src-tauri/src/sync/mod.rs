//! Multi-cloud BYOS sync engine and E2EE layer (implemented in Milestone 4).
//!
//! Milestone 1 defines the `_sync_oplog` table and records every mutation in the
//! same SQLite transaction as the domain write, with `entity_type`, `entity_id`,
//! `operation`, `changed_fields`, `timestamp_us`, `device_id`, and `synced`.
