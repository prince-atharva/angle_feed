import dotenv from 'dotenv';
import winston from 'winston';
import { Tick } from '../AngelOneService/config/types';

dotenv.config();

export const globalConfig = {
  logLevel: process.env.LOG_LEVEL || 'info',
};

const customLevels = {
  levels: {
    error: 0,
    warn: 1,
    tick: 2,
    info: 3,
    debug: 4,
  },
  colors: {
    error: 'red',
    warn: 'yellow',
    info: 'green',
    tick: 'cyan',
    debug: 'blue',
  },
};

winston.addColors(customLevels.colors);

interface CustomLogger extends winston.Logger {
  tick: (tick: Tick, clientCode?: string) => winston.Logger;
}

export const logger = winston.createLogger({
  levels: customLevels.levels,
  level: globalConfig.logLevel,
  format: winston.format.combine(
    winston.format.timestamp({ format: () => new Date().toISOString() }),
    winston.format.colorize(),
    winston.format.printf(({ timestamp, level, message, clientCode }) => {
      const output = typeof message === 'object'
        ? JSON.stringify(message, (key, value) => typeof value === 'bigint' ? value.toString() : value, 2)
        : message;
      return `[${timestamp}] ${level}: ${output}${clientCode ? ` [Account: ${clientCode}]` : ''}`;
    })
  ),
  transports: [
    new winston.transports.Console(),
  ],
}) as CustomLogger;
