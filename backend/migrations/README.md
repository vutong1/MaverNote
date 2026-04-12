# Database Migrations

## How to Run Migrations

### Production (Docker)

```bash
# Connect to PostgreSQL container
docker exec -it <postgres_container_name> psql -U <username> -d <database_name>

# Or if using docker-compose:
docker-compose exec postgres psql -U mavernote -d mavernote

# Run the migration
\i /path/to/001-security-hardening.sql
```

### Local Development

```bash
# Using psql
psql -U your_user -d your_database -f backend/migrations/001-security-hardening.sql

# Or using npm script (add to package.json):
npm run migrate
```

## Migration 001: Security Hardening

**Date**: 2026-04-12  
**Status**: Required for security fixes

### What it does:

1. **Foreign Key Constraints** (9 constraints)
   - Ensures data integrity across relationships
   - Prevents orphaned records
   - Adds CASCADE/SET NULL behaviors

2. **Performance Indexes** (16 indexes)
   - Speeds up common queries (comments, joins, sorting)
   - Reduces query time for large datasets
   - Improves dashboard and list performance

3. **Circular Reference Checks** (3 triggers)
   - Prevents infinite loops in hierarchies
   - Validates task/doc/category parent relationships
   - Protects against data corruption

### Impact:

- **Downtime**: ~10-30 seconds (depends on data size)
- **Performance**: Queries 2-10x faster after indexing
- **Safety**: Prevents several data integrity issues

### Rollback:

```sql
-- If needed, drop constraints/indexes manually
-- See migration file for constraint names
```

## Future Migrations

Add new migrations as `002-description.sql`, `003-description.sql`, etc.
