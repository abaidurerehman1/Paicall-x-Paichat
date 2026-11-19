/**
 * PM2 Ecosystem Configuration for Atlas AI (PRODUCTION)
 * 
 * This file configures PM2 process manager for production deployment:
 * - Auto-restart on crash or memory limits exceeded
 * - Dynamic memory limit (75% of system RAM)
 * - Graceful shutdown handling
 * - Log management
 * 
 * IMPORTANT: You must build before starting!
 * 
 * Production Deployment Steps:
 *   1. npm install
 *   2. node scripts/build-plugin-backend.js   (compile plugins)
 *   3. npm run build                          (build frontend + server)
 *   4. pm2 start ecosystem.config.cjs         (start with PM2)
 * 
 * If plugins have database migrations:
 *   psql $DATABASE_URL -f plugins/team-management/migrations/001_team_tables.sql
 * 
 * PM2 Commands (process name: PM2_APP_NAME, default "atlas-ai"):
 *   pm2 start ecosystem.config.cjs    - Start the application
 *   pm2 restart atlas-ai              - Restart the application
 *   pm2 stop atlas-ai                 - Stop the application
 *   pm2 logs atlas-ai                 - View logs
 *   pm2 monit                         - Monitor in terminal
 *   pm2 status                        - Check status
 */

const os = require('os');

const totalMemoryBytes = os.totalmem();
const totalMemoryGB = totalMemoryBytes / (1024 * 1024 * 1024);
// Cap at 2GB even on large/shared hosts — on a box running many other apps, letting
// this process grow to 75% of system RAM before restarting risks starving neighbors.
const memoryLimitGB = Math.min(2, Math.max(1, Math.floor(totalMemoryGB * 0.75)));
const memoryLimitString = `${memoryLimitGB}G`;

console.log(`[PM2 Config] System RAM: ${totalMemoryGB.toFixed(2)} GB`);
console.log(`[PM2 Config] Memory Limit: ${memoryLimitString}`);

module.exports = {
  apps: [{
    name: process.env.PM2_APP_NAME || 'atlas-ai',
    script: 'dist/index.js',
    
    // Do not set PORT here — PM2 env wins over dotenv; PORT must come from project `.env`
    env: {
      NODE_ENV: 'production',
    },
    env_production: {
      NODE_ENV: 'production',
    },
    
    autorestart: true,
    // High ceiling so a run of transient failures (e.g. DB restart) doesn't exhaust
    // this counter and leave PM2 permanently giving up on the process ("errored" state).
    max_restarts: 100,
    min_uptime: '10s',
    restart_delay: 1000,
    
    max_memory_restart: memoryLimitString,
    
    watch: false,
    ignore_watch: ['node_modules', 'logs', '.git', 'dist'],
    
    kill_timeout: 10000,
    wait_ready: true,
    listen_timeout: 10000,
    
    error_file: 'logs/pm2-error.log',
    out_file: 'logs/pm2-out.log',
    log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
    merge_logs: true,
    
    instances: 1,
    exec_mode: 'fork',
    
    exp_backoff_restart_delay: 100,
  }]
};
