export const serviceDefaults = {
  angelOne: {
    baseUrl: 'https://apiconnect.angelone.in',
    wsUrl: 'wss://smartapisocket.angelone.in/smart-stream',
    scripMasterUrl: 'https://margincalculator.angelbroking.com/OpenAPI_File/files/OpenAPIScripMaster.json',
  },
  defaults: {
    maxTokensPerConnection: 1000,
    maxLoginRetries: 5,
    skipExcessTokens: true,
    connectionDelayMs: 2000,
    baseReconnectDelayMs: 5000,
    maxReconnectDelayMs: 60000,
    rateLimitBackoffMs: 30000,
    maxReconnectAttempts: 10,
  }
};
