import { StandardizedResponse, EventData } from '../config/types';

function generateLogId(): string {
  return Math.random().toString(36).substring(2, 12).toUpperCase();
}

export function createErrorResponse(
  code: string,
  message: string,
  data?: EventData
): StandardizedResponse {
  return {
    code,
    message,
    data,
    logId: generateLogId(),
    timestamp: Date.now(),
  };
}

export function createWarnResponse(
  code: string,
  message: string,
  data?: EventData
): StandardizedResponse {
  return {
    code,
    message,
    data,
    logId: generateLogId(),
    timestamp: Date.now(),
  };
}

export function createInfoResponse(
  message: string
): StandardizedResponse {
  return {
    code: 'INFO',
    message,
    logId: generateLogId(),
    timestamp: Date.now(),
  };
}

export function createStatusResponse(
  code: string,
  message: string,
  data?: EventData
): StandardizedResponse {
  return {
    code,
    message,
    data,
    logId: generateLogId(),
    timestamp: Date.now(),
  };
}
