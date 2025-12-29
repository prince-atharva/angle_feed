module.exports = {
  apps: [{
    name: "angel-feed",
    script: "./src/index.ts",
    interpreter: "node",
    node_args: "--import tsx",

    instances: 1,
    exec_mode: "fork",
    autorestart: true,
    watch: false,
    max_memory_restart: '1G',

    env: {
      NODE_ENV: "production",
      ACCOUNTS_FILE_PATH: "/app/accounts.json"
    },

    log_date_format: "YYYY-MM-DD HH:mm:ss",
    error_file: "./logs/err.log",
    out_file: "./logs/out.log",
    merge_logs: true
  }]
}