export interface SubscriptionParams {
  exchangeType: number;
  tokens: string[];
}

export interface BaseTick {
  type: 'tick';
  mode: SubscriptionMode;
  exchange: number;
  token: string;
  sequenceNumber: bigint;
  exchangeTimestamp: number;
  ltp: number;
}

export interface LTPTick extends BaseTick {
  mode: SubscriptionMode.LTP;
}

export interface QuoteTick extends BaseTick {
  mode: SubscriptionMode.QUOTE;
  lastTradedQty: number;
  avgTradedPrice: number;
  volumeTraded: number;
  totalBuyQty: number;
  totalSellQty: number;
  openPrice: number;
  highPrice: number;
  lowPrice: number;
  closePrice: number;
}

export interface BestFiveEntry {
  flag: 'BUY' | 'SELL';
  quantity: number;
  price: number;
  orders: number;
}

export interface SnapQuoteTick extends Omit<QuoteTick, 'mode'> {
  mode: SubscriptionMode.SNAP_QUOTE;
  lastTradedTimestamp: number;
  openInterest: number;
  bestFiveBuy: BestFiveEntry[];
  bestFiveSell: BestFiveEntry[];
  upperCircuit: number;
  lowerCircuit: number;
  week52High: number;
  week52Low: number;
}

export type Tick = LTPTick | QuoteTick | SnapQuoteTick;

export enum SubscriptionMode {
  LTP = 1,
  QUOTE = 2,
  SNAP_QUOTE = 3,
}

export enum ExchangeType {
  NSE_CM = 1,
  NSE_FO = 2,
  BSE_CM = 3,
  BSE_FO = 4,
  MCX_FO = 5,
  NCX_FO = 7,
  CDE_FO = 13,
}

export interface Account {
  clientCode: string;
  password: string;
  totpSecret: string;
  apiKey: string;
}

export interface AngelOneConfig {
  accounts: Account[];
  subscriptionMode: SubscriptionMode;
  exchangeTypes?: ExchangeType[];
  maxTokensPerConnection?: number;
  maxLoginRetries?: number;
  skipExcessTokens?: boolean;
  connectionDelayMs?: number;
  baseReconnectDelayMs?: number;
  maxReconnectDelayMs?: number;
  rateLimitBackoffMs?: number;
  maxReconnectAttempts?: number;
  postLoginDelayMs?: number;
  gracefulShutdownTimeoutMs?: number;
  baseUrl?: string;
  wsUrl?: string;
  scripMasterUrl?: string;
}

export type AngelOneOptions = {
  subscriptionMode: SubscriptionMode;
  exchangeTypes?: ExchangeType[];
  maxTokensPerConnection?: number;
  maxLoginRetries?: number;
  skipExcessTokens?: boolean;
  connectionDelayMs?: number;
  baseReconnectDelayMs?: number;
  maxReconnectDelayMs?: number;
  rateLimitBackoffMs?: number;
  maxReconnectAttempts?: number;
  postLoginDelayMs?: number;
  gracefulShutdownTimeoutMs?: number;
  baseUrl?: string;
  wsUrl?: string;
  scripMasterUrl?: string;
} & (
    | { accounts: Account[]; accountsFilePath?: never }
    | { accounts?: never; accountsFilePath: string }
  );

export interface WebSocketErrorResponse {
  correlationID?: string;
  errorCode: string;
  errorMessage: string;
}

export enum FeedEventType {
  TICK = 'tick',
  INFO = 'info',
  WARN = 'warn',
  ERROR = 'error',
  STATUS = 'status',
}

export interface EventDataMap {
  'SCRIP_MASTER_FETCH': { error: string; url: string };
  'INSUFFICIENT_ACCOUNTS': { required: number; have: number };
  'LOGIN_FAILED': { clientCode: string; reason: string; maxRetries: number };
  'LOGIN_SUCCESS': { accounts: string[] };
  'CONNECTION_ESTABLISHED': { tokenCount: number; exchangeCount: number };
  'CONNECTION_FAILED': { error: string };
  'ORCHESTRATION_COMPLETE': { workerCount: number };
  'WORKER_STOP_PROGRESS': { workerCount: number };
  'WORKER_STOP_COMPLETE': { workerCount: number };
  'WORKER_CLOSE_FAILED': { issue: string };
  'RATE_LIMITED': { message: string } | Error;
  'WEBSOCKET_ERROR': { message: string } | Error;
  'WEBSOCKET_CLOSED': { reason: string };
  'WS_SERVER_ERROR': Partial<WebSocketErrorResponse>;
  'HEARTBEAT_TIMEOUT': { inactiveTime: number };
  'MAX_RECONNECT_REACHED': { attempts: number };
  'RECONNECTION_FAILED': { error: string };
  'WS_NOT_OPEN': null;
  'SUBSCRIPTION_LIMIT': null;
  'TICK_RECEIVED': Tick;
  'PENDING_SUBSCRIPTIONS': { total: number; subscribed: number; pending: number };
}

export type EventData = EventDataMap[keyof EventDataMap] | null;

export interface StandardizedResponse {
  code: string;
  message: string;
  data?: EventData;
  clientCode?: string;
  logId?: string;
  timestamp: number;
}

export interface FeedEvent {
  type: FeedEventType;
  message: StandardizedResponse | string | Tick;
  clientCode?: string;
}

export const CURRENCY_EXCHANGES = [ExchangeType.CDE_FO];

export interface FeedEvents {
  event: [FeedEvent];
  error: [FeedEvent];
  warn: [FeedEvent];
  info: [FeedEvent];
  status: [FeedEvent];
  tick: [Tick, string | undefined];
}
