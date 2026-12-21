use sqlx::PgPool;
use sqlx::migrate::{MigrateError, Migrator};

/// Embedded `SQLx` migrator compiled from `apps/api/migrations/`.
pub static MIGRATOR: Migrator = sqlx::migrate!("./migrations");

/// Executes all pending embedded `PostgreSQL` migrations against `pool`.
pub async fn run_migrations(pool: &PgPool) -> Result<(), MigrateError> {
    MIGRATOR.run(pool).await
}
