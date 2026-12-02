import pino from 'pino';
import { config } from './config.js';

const pretty = !config.isProduction && !config.isTest && process.stdout.isTTY !== false;

export const logger = pino({
  level: config.logLevel,
  base: undefined,
  redact: {
    paths: ['password', '*.password', '*.newPassword', '*.currentPassword', 'req.headers.cookie', 'headers.cookie'],
    censor: '[hidden]',
  },
  ...(pretty && {
    transport: {
      target: 'pino-pretty',
      options: { translateTime: 'SYS:HH:MM:ss', ignore: 'pid,hostname', singleLine: true },
    },
  }),
});
