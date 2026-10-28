#!/bin/bash
# ============================================================
# Plugin Migration Runner
# 
# Runs all SQL migrations for installed plugins.
# Usage: bash scripts/run-plugin-migrations.sh
# 
# Requirements:
# - DATABASE_URL environment variable must be set
# - psql command must be available
# ============================================================

set -e

echo "============================================"
echo "AgentLabs Plugin Migration Runner"
echo "============================================"
echo ""

if [ -z "$DATABASE_URL" ]; then
    echo "ERROR: DATABASE_URL environment variable is not set"
    echo "Please set DATABASE_URL before running this script"
    exit 1
fi

PLUGINS_DIR="./plugins"
MIGRATION_COUNT=0
ERROR_COUNT=0

if [ ! -d "$PLUGINS_DIR" ]; then
    echo "ERROR: Plugins directory not found at $PLUGINS_DIR"
    exit 1
fi

echo "Scanning plugins directory..."
echo ""

for plugin_dir in "$PLUGINS_DIR"/*/; do
    if [ -d "$plugin_dir" ]; then
        plugin_name=$(basename "$plugin_dir")
        migrations_dir="$plugin_dir/migrations"
        
        if [ -d "$migrations_dir" ]; then
            echo "----------------------------------------"
            echo "Plugin: $plugin_name"
            echo "----------------------------------------"
            
            for sql_file in "$migrations_dir"/*.sql; do
                if [ -f "$sql_file" ]; then
                    echo "  Running: $(basename "$sql_file")"
                    # Capture psql's actual output instead of discarding it, and stop each
                    # migration file at its first error (-v ON_ERROR_STOP=1 --single-transaction)
                    # instead of letting psql silently continue past a failed statement and
                    # leave the file half-applied. Only "already exists"-class errors (safe to
                    # skip -- the object is already there) are treated as non-fatal; every other
                    # error (bad DATABASE_URL, syntax error, permission denied, disk full, etc.)
                    # now increments ERROR_COUNT and is surfaced instead of being reported as
                    # a false "success".
                    migration_output=$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 --single-transaction -f "$sql_file" 2>&1)
                    migration_status=$?
                    if [ $migration_status -eq 0 ]; then
                        echo "  ✓ Success"
                        MIGRATION_COUNT=$((MIGRATION_COUNT + 1))
                    elif echo "$migration_output" | grep -qiE "already exists|duplicate (object|column|table|key)"; then
                        echo "  ✓ Already applied or skipped (tables may already exist)"
                        MIGRATION_COUNT=$((MIGRATION_COUNT + 1))
                    else
                        echo "  ✗ FAILED:"
                        echo "$migration_output" | sed 's/^/    /'
                        ERROR_COUNT=$((ERROR_COUNT + 1))
                    fi
                fi
            done
            echo ""
        else
            echo "Skipping $plugin_name (no migrations folder)"
        fi
    fi
done

echo "============================================"
echo "Migration Summary"
echo "============================================"
echo "Migrations processed: $MIGRATION_COUNT"
echo "Migrations failed: $ERROR_COUNT"
echo ""

if [ "$ERROR_COUNT" -gt 0 ]; then
    echo "One or more migrations failed -- see the ✗ FAILED output above. Fix the underlying"
    echo "issue and re-run before restarting the application."
    exit 1
fi

echo "Next steps:"
echo "1. Restart your application"
echo "2. Check /api/plugins/health endpoint to verify status"
echo "============================================"
